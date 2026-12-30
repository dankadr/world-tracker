"""Compile audited coastline replacements. Never modify the canonical GeoJSON."""

from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
import json
import subprocess
import numpy as np
import shapely as s
from shapely.geometry import shape, LineString, Polygon
from pyproj import Transformer

cache = Path(".cache/341")
cache.mkdir(parents=True, exist_ok=True)
output = Path("public/assets/coastlines")
output.mkdir(parents=True, exist_ok=True)
index = {}
SCALE = 1_000_000


def require(test, message):
    if not test:
        raise ValueError(message)


def pinned(path, digest, url=None):
    if url and not path.exists():
        subprocess.run(
            ["curl", "-fsSL", "--retry", "2", url, "-o", str(path)], check=True
        )
    data = path.read_bytes()
    require(
        sha256(data).hexdigest() == digest,
        f"Input changed: {path}. Recheck assignments before rebuilding.",
    )
    return data


def baseline(name, digest):
    data = json.loads(pinned(Path("src/data") / (name + ".json"), digest))
    return {f["properties"]["id"]: f for f in data["features"]}


def varint(out, n):
    while n > 127:
        out.append(128 | (n & 127))
        n >>= 7
    out.append(n)


def pack(tracker, key, group, indices, parts, original, zoom):
    # One independently usable set of complete outer rings. Retain all base holes
    # by rejecting source groups with holes in this version of the codec.
    data = bytearray(b"WT1")
    varint(data, len(parts))
    for p in parts:
        require(p.is_valid and not p.interiors, "Invalid or unsupported ring")
        coords = np.rint(s.get_coordinates(p)[:-1] * SCALE).astype(np.int64)
        require(
            s.equals_exact(p, Polygon(coords / SCALE), 0),
            "Rounding changed verified ring",
        )
        varint(data, len(coords))
        for value in np.diff(coords, axis=0, prepend=[[0, 0]]).flatten().tolist():
            varint(data, 2 * value if value >= 0 else -2 * value - 1)
    name = f"{tracker}-{key}-{group}-{sha256(data).hexdigest()[:12]}.bin"
    (output / name).write_bytes(data)
    bounds = s.total_bounds([*parts, *[original[i] for i in indices]]).tolist()
    entry = dict(
        id=key,
        indices=indices if len(indices) != len(original) else None,
        bounds=bounds,
        zoom=zoom,
        file=name,
    )
    # Avoid treating almost the entire Southern Hemisphere as New Zealand.
    if bounds[2] - bounds[0] > 180:
        entry["areas"] = [
            s.total_bounds(
                [p for p in [*parts, *original] if (p.centroid.x < 0) == west]
            ).tolist()
            for west in [True, False]
        ]
    index.setdefault(tracker, []).append(entry)
    print(
        name,
        len(parts),
        "parts",
        sum(s.get_num_coordinates(parts)),
        "positions",
        len(data),
        "bytes",
    )


def coastline(old, official):
    # These arc indices refer exclusively to the pinned Japan/Nagasaki exterior.
    # Keep the entire inland chain and join only at actual coastal intersections.
    base = list(old.exterior.coords)
    sea = LineString(base[:86])
    hits = sorted(s.get_parts(sea.intersection(official.exterior)), key=sea.project)
    start, end = hits[0], hits[-1]
    require(
        sea.project(start, normalized=True) < 0.001
        and sea.project(end, normalized=True) > 0.995,
        "Coastal anchors changed",
    )
    ring = official.exterior
    require(not ring.is_ccw, "Source orientation changed")
    coords = list(ring.coords)

    def segment(point):
        return int(
            s.STRtree(
                s.linestrings(np.stack((coords[:-1], coords[1:]), axis=1))
            ).nearest(point)
        )

    i, j = segment(start), segment(end)
    arc = coords[i + 1 : j + 1] if i < j else coords[i + 1 :] + coords[1 : j + 1]
    require(len(arc) > len(coords) * 0.8, "Wrong side of prefecture")
    return LineString([start.coords[0], *arc, end.coords[0]]), base[85:]


def japan():
    features = baseline(
        "japan", "ab00873b06e5d5d6c9e1b7bd7cf3694841dbd420bed0de5540d7ed1adb5729b8"
    )
    current = shape(features["42"]["geometry"])
    old = list(current.geoms)
    others = [shape(v["geometry"]) for k, v in features.items() if k != "42"]
    stem = "N03-20260101_42"
    pinned(
        cache / "jp-42.zip",
        "721c727812c07ae352fc481f0a23e22f5447e908095d1ef32e741652532529cf",
        f"https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2026/{stem}_GML.zip",
    )
    with ZipFile(cache / "jp-42.zip") as archive:
        raw = archive.read(stem + ".geojson").decode("utf-8-sig")
    require("EPSG::6668" in raw[:400], "Unexpected CRS")
    source = s.union_all(s.get_parts(s.from_geojson(raw)))
    transformer = Transformer.from_crs(6668, 4326, always_xy=True, allow_ballpark=False)
    parts = s.get_parts(s.transform(source, transformer.transform, interleaved=False))
    tree = s.STRtree(parts)
    primary = []
    for p in old:
        nearby = tree.query(p, predicate="intersects")
        areas = s.area(s.intersection(p, parts[nearby]))
        chosen = int(nearby[areas.argmax()])
        require(
            areas.max() > 0.6 * max(p.area, parts[chosen].area),
            "Ambiguous island match",
        )
        primary.append(chosen)
    require(len(set(primary)) == len(old), "Duplicate island match")
    arc, inland = coastline(old[0], parts[primary[0]])
    replacements = []
    for idx, match in enumerate(primary):
        # Never simplify the inland border, including old overlap with Saga.
        if idx == 0:
            p = Polygon([*arc.simplify(0.000018).coords, *inland])
        else:
            p = parts[match].simplify(0.000018)
        replacements.append(s.set_precision(p, 1 / SCALE))
    candidate = s.multipolygons(replacements)
    require(candidate.is_valid, s.is_valid_reason(candidate))
    require(candidate.boundary.covers(LineString(inland)), "Inland chain moved")
    delta = candidate.symmetric_difference(current)
    for neighbor in others:
        if delta.envelope.intersects(neighbor.envelope):
            require(
                delta.disjoint(s.make_valid(neighbor)),
                "Change intersects another tracker region",
            )
    # Never introduce a previously unassigned island. Restore fragments wholly
    # inside the old land under this same ID only when separated by water.
    eligible = {}
    for i, p in enumerate(old):
        eligible[i] = set(tree.query(p, predicate="contains_properly").tolist()) - set(
            primary
        )
    s.prepare(candidate)
    groups = [[0], [1, 2, 7, 8, 9, 10], [3, 11], [4], [5, 6]]
    all_parts = []
    require(sorted(sum(groups, [])) == list(range(len(old))), "Incomplete partition")
    for group, indices in enumerate(groups):
        group_parts = [replacements[i] for i in indices]
        for i in indices:
            for j in sorted(eligible[i]):
                fragment = s.set_precision(parts[j].simplify(0.000018), 1 / SCALE)
                if (
                    fragment.geom_type == "Polygon"
                    and not fragment.is_empty
                    and old[i].contains(fragment)
                    and candidate.disjoint(fragment)
                ):
                    group_parts.append(fragment)
        all_parts.extend(group_parts)
        require(s.multipolygons(group_parts).is_valid, "Overlapping fragments")
        # Together with disjoint full-detail and base sets, this pairwise
        # check covers every mix of loaded and unloaded groups.
        unchanged = [p for j, p in enumerate(old) if j not in indices]
        require(
            s.multipolygons(group_parts).disjoint(s.multipolygons(unchanged)),
            "Group crosses base island",
        )
        pack("jp", "42", group, indices, group_parts, old, 10)
    require(s.multipolygons(all_parts).is_valid, "Overlapping groups")
    print("Official parts held back:", len(parts) - len(all_parts))


def world():
    # Restore original vertices only on audited island countries with no land
    # border. Leave other features and the special dissolves completely alone.
    features = baseline(
        "world", "d115b015ef84b5844ffca0a025cdf996bb4d00c32e3ff22a8ffe3fc47f380b6d"
    )
    raw = pinned(
        cache / "0_countries.json",
        "239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255",
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_0_countries.geojson",
    )
    source = json.loads(raw)["features"]
    all_shapes = {k: shape(f["geometry"]) for k, f in features.items()}
    for key in "is jp ph mg cu lk bs tt cv au nz mt".split():
        base = all_shapes[key]
        matches = [
            f
            for f in source
            if f["properties"]["ADMIN"] == features[key]["properties"]["name"]
            and f["properties"]["ISO_A2_EH"].lower() == key
        ]
        require(len(matches) == 1, f"Unexpected source for {key}")
        detailed = shape(matches[0]["geometry"])
        require(
            detailed.is_valid and len(base.geoms) == len(detailed.geoms),
            f"Part drift: {key}",
        )
        for before, after in zip(base.geoms, detailed.geoms):
            require(not before.interiors and not after.interiors, "Unexpected holes")
            # Every old vertex must occur in the same order on the same ring.
            points = iter(after.exterior.coords)
            require(
                all(p in points for p in before.exterior.coords),
                f"Ring mismatch: {key}",
            )
        for other, neighbor in all_shapes.items():
            if other == key or detailed.envelope.disjoint(neighbor.envelope):
                continue
            valid_neighbor = s.make_valid(neighbor)
            require(
                base.disjoint(valid_neighbor) and detailed.disjoint(valid_neighbor),
                f"Neighbor overlap {key}/{other}",
            )
        all_shapes[key] = detailed
        pack(
            "world",
            key,
            0,
            list(range(len(base.geoms))),
            list(detailed.geoms),
            list(base.geoms),
            6,
        )


if __name__ == "__main__":
    world()
    japan()
    Path("src/data/coastlines.json").write_text(json.dumps(index, indent=2) + "\n")
