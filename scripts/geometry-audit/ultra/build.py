"""Build two research-only vector tile sets for four bounded views."""

from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile
import json
import math
import subprocess
import sys
import numpy as np
import shapely as s
from pyproj import Transformer

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent))
from prepare import cache, source  # noqa: E402

out = cache / "ultra"
out.mkdir(exist_ok=True)
views = json.loads((here / "views.json").read_text())
pins = {
    "41": "97a4774d747096abe44e7140347ac3d3c6855b404f879db5c09b3218fd1d74fa",
    "42": "721c727812c07ae352fc481f0a23e22f5447e908095d1ef32e741652532529cf",
}
WORLD = 2**36
WIDTH = 2 * math.pi * 6378137
project = Transformer.from_crs(6668, 3857, always_xy=True, allow_ballpark=False)
merc = Transformer.from_crs(4326, 3857, always_xy=True)
back = Transformer.from_crs(3857, 4326, always_xy=True)


def write(name, doc):
    (out / name).write_text(json.dumps(doc, separators=(",", ":"), allow_nan=False))


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def official(code):
    file = cache / f"jp-{code}.zip"
    stem = f"N03-20260101_{code}"
    url = f"https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2026/{stem}_GML.zip"
    if not file.is_file():
        subprocess.run(
            ["curl", "-fsSL", "--retry", "2", url, "-o", str(file)], check=True
        )
    require(
        sha256(file.read_bytes()).hexdigest() == pins[code], f"MLIT source drift {code}"
    )
    with ZipFile(file) as archive:
        raw = archive.read(stem + ".geojson").decode("utf-8-sig")
    require("EPSG::6668" in raw[:400], "Unexpected CRS")
    shapes = s.get_parts(s.from_geojson(raw))
    require(s.is_valid(shapes).all(), "Invalid municipal shape")
    return s.union_all(shapes)


def attributes(g):
    return {
        "parts": int(s.get_num_geometries(g)),
        "positions": int(s.get_num_coordinates(g)),
        "holes": int(s.get_num_interior_rings(s.get_parts(g)).sum()),
    }


def polygons(g):
    if g.geom_type == "Polygon" and not g.is_empty:
        yield g
    elif hasattr(g, "geoms"):
        for part in g.geoms:
            yield from polygons(part)


def projected(g, crs=merc):
    return s.transform(g, crs.transform, interleaved=False)


def to_grid(g):
    return s.transform(g, lambda pts: WORLD * (0.5 + pts * np.array([1, -1]) / WIDTH))


def to_meters(g):
    return s.transform(g, lambda pts: (pts / WORLD - 0.5) * WIDTH * np.array([1, -1]))


def box_for(v, w, h):
    x, y = merc.transform(v["lng"], v["lat"])
    u = WIDTH / (256 * 2 ** v["z"])
    return s.box(x - w * u / 2, y - h * u / 2, x + w * u / 2, y + h * u / 2)


def stats(g):
    return {k: attributes(x) for k, x in zip(pins, g)}


def validate(g, expected):
    require(s.is_valid(g).all(), str(s.is_valid_reason(g)))
    require(s.coverage_is_valid(g), "Inconsistent shared edges")
    require(s.get_num_geometries(g).tolist() == expected, "Island count changed")
    require(
        s.get_num_interior_rings(s.get_parts(g)).sum() == 0, "Unexpected interior ring"
    )


def tile_paths(v):
    # Cover the fixed desktop/mobile cameras, a 256px pan and one overscan tile.
    a, b, c, d = to_grid(box_for(v, 2000, 1200)).bounds
    side = WORLD // (2 ** (v["z"] - 1))
    for x in range(int(a // side) - 1, int(c // side) + 2):
        for y in range(int(b // side) - 1, int(d // side) + 2):
            yield v["z"], x, y


def encode(g, x, y):
    rings = []
    for poly in polygons(g):
        for ring in [poly.exterior, *poly.interiors]:
            coords = s.get_coordinates(ring)[:-1].astype(np.int64)
            deltas = np.diff(coords, axis=0, prepend=[[x, y]])
            require(len(deltas) >= 3, "Ring collapsed")
            rings.append(deltas.ravel().tolist())
    return rings


def make_tiles(g, zoom, method):
    side = WORLD // (2 ** (zoom - 1))
    grid = s.set_precision(to_grid(g), 1)
    validate(grid, s.get_num_geometries(g).tolist())
    pieces = [s.get_parts(x) for x in grid]
    trees = [s.STRtree(a) for a in pieces]
    tiles = set(key for v in views if v["z"] == zoom for key in tile_paths(v))
    count = 0
    for z, x, y in sorted(tiles):
        left, top = x * side, y * side
        box = s.box(left, top, left + side, top + side)
        tile = {}
        decoded = []
        for code, parts, tree in zip(pins, pieces, trees):
            candidates = parts[tree.query(box)]
            clipped = s.intersection(candidates, box, grid_size=1)
            paths = [p for chunk in clipped for p in polygons(chunk)]
            if not paths:
                continue
            shape = s.multipolygons(paths)
            require(s.is_valid(shape), str(s.is_valid_reason(shape)))
            rings = encode(shape, left, top)
            # Both normalized layers have only exterior rings. Round-trip every path.
            restored = s.multipolygons(
                [
                    s.Polygon(np.cumsum(np.reshape(r, (-1, 2)), axis=0) + [left, top])
                    for r in rings
                ]
            )
            require(
                s.equals_exact(shape, restored, 0), "Tile codec changed coordinates"
            )
            tile[code] = rings
            decoded.append(restored)
        if len(decoded) > 1:
            require(s.coverage_is_valid(decoded), f"Coverage failed in {z}-{x}-{y}")
        name = f"{method}-{z}-{x}-{y}.json"
        write(name, tile)
        count += 1
    return count


def witness(g):
    if g.is_empty:
        return None
    p = max(polygons(g), key=lambda part: part.area, default=None)
    if p is None:
        return None
    point = p.representative_point()
    return [round(x, 6) for x in back.transform(point.x, point.y)]


def screens(prev, osm, gov):
    rows = {}
    for i, code in enumerate(pins):
        a = prev[i]
        b = gov[i]
        gained = b.difference(a)
        lost = a.difference(b)
        other = b.intersection(prev[1 - i])
        rows[code] = {
            "prior": attributes(a),
            "osm": attributes(osm[i]),
            "mlit": attributes(b),
            "footprintDiffPct": round(
                100 * (gained.area + lost.area) / a.union(b).area, 4
            ),
            "largestGainProbe": witness(gained),
            "largestLossProbe": witness(lost),
            "previousOtherIdProbe": witness(other),
            "previousOtherIdPct": round(100 * other.area / b.area, 5),
        }
    return rows


def distances(reference, candidates, v):
    # Vertex-weighted one-way distance to actual boundaries, excluding clip edges.
    u = WIDTH / (256 * 2 ** v["z"])
    box = box_for(v, 524, 332)
    pts = s.get_coordinates(reference.boundary.intersection(box))

    def one(g):
        # A coarse coastline can be hundreds of pixels outside the camera.
        # Search all segments so the viewport edge cannot bias the distance.
        lines = s.get_parts(g.boundary)
        coords, idx = s.get_coordinates(lines, return_index=True)
        segs = np.stack((coords[:-1], coords[1:]), axis=1)[idx[1:] == idx[:-1]]
        tree = s.STRtree(s.linestrings(segs))
        _, dist = tree.query_nearest(
            s.points(pts), all_matches=False, return_distance=True
        )
        return [round(t, 4) for t in np.percentile(dist / u, [50, 95, 100]).tolist()]

    return {"samples": len(pts), **{name: one(g) for name, g in candidates.items()}}


def main():
    doc = {
        "geos": s.geos_version_string,
        "transform": project.description,
        "accuracyMeters": project.accuracy,
    }
    original = np.array([official(k) for k in pins])
    require(s.is_valid(original).all(), "Invalid source dissolve")
    expected = s.get_num_geometries(original).tolist()
    doc["original"] = stats(original)
    holes = [s.Polygon(ring) for p in s.get_parts(original) for ring in p.interiors]
    doc["sourceHolesProjectedM2"] = sum(projected(p, project).area for p in holes)
    doc["originalCoverage"] = bool(s.coverage_is_valid(original))
    gov = projected(original, project)
    # Sub-centimeter-scale seam artifacts are explicitly recorded in the report.
    normalized = projected(s.set_precision(s.set_precision(original, 1e-7), 0), project)
    validate(normalized, expected)
    prev = json.loads((cache / "japan-optimized-roundtrip.json").read_text())[
        "features"
    ]
    osm = source("gb")

    def lookup(features, prop, prefix):
        return [
            projected(
                s.geometry.shape(
                    next(
                        f["geometry"]
                        for f in features
                        if f["properties"][prop] == prefix + k
                    )
                )
            )
            for k in pins
        ]

    prior = lookup(prev, "id", "")
    alt = lookup(osm, "shapeISO", "JP-")
    doc["review"] = screens(prior, alt, gov)
    doc["views"] = {}
    doc["tiles"] = {}
    for zoom in sorted({v["z"] for v in views}):
        print("Building zoom", zoom, flush=True)
        u = WIDTH / (256 * 2**zoom)
        lean = s.coverage_simplify(normalized, tolerance=0.12 * u)
        validate(lean, expected)
        for name, geoms in [("full", normalized), ("lean", lean)]:
            n = make_tiles(geoms, zoom, name)
            doc["tiles"][f"{name}-{zoom}"] = {"files": n, "features": stats(geoms)}
        for v in views:
            if v["z"] != zoom:
                continue
            doc["views"][v["id"]] = distances(
                gov[1],
                {
                    "firstPilot": prior[1],
                    "osm": alt[1],
                    "full": to_meters(s.set_precision(to_grid(normalized[1]), 1)),
                    "lean": to_meters(s.set_precision(to_grid(lean[1]), 1)),
                },
                v,
            )
    write("geometry.json", doc)
    print(json.dumps(doc, indent=2))


if __name__ == "__main__":
    main()
