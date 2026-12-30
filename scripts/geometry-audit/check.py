"""GEOS diagnostics only. Repairs for measurement never leave this process."""

import json
from itertools import combinations
import numpy as np
import shapely as s
from shapely.geometry import shape
from prepare import cache, existing, parts
from pathlib import Path


def load(name):
    return json.loads((cache / (name + ".json")).read_text())


def invalid(features):
    result = {}
    for f in features:
        fid, g = f["properties"]["id"], f["geometry"]
        problem = next(
            (
                "Unclosed or short ring"
                for p in parts(g)
                for r in p
                if len(r) < 4 or r[0] != r[-1]
            ),
            None,
        )
        if not problem:
            geom = shape(g)
            if geom.is_empty or not geom.is_valid:
                problem = s.is_valid_reason(geom)
        if problem:
            result[fid] = problem
    return result


def clean(g):
    geom = shape(g)
    if geom.is_valid:
        return geom

    def polygons(x):
        if x.geom_type == "Polygon":
            yield x
        elif hasattr(x, "geoms"):
            for part in x.geoms:
                yield from polygons(part)

    return s.union_all(list(polygons(s.make_valid(geom))))


def overlap(features):
    areas = {f["properties"]["id"]: clean(f["geometry"]) for f in features}
    pairs = []
    for (i, a), (j, b) in combinations(areas.items(), 2):
        if a.intersects(b) and a.intersection(b).area > 1e-12:
            pairs.append([i, j])
    # Interior voids can be lakes or intentionally excluded territories.
    merged = s.union_all(list(areas.values()))
    voids = sum(
        len(p.interiors) for p in s.get_parts(merged) if p.geom_type == "Polygon"
    )
    return pairs, voids


def check(key, current, sample):
    assert [f["properties"] for f in current] == [f["properties"] for f in sample]
    flagged = []
    for f, other in zip(current, sample):
        fid = f["properties"]["id"]
        a, b = f["geometry"], other["geometry"]
        if key == "argentina" and fid == "V":
            assert all(
                x < -63 and y > -56 for p in parts(b) for ring in p for x, y in ring
            )
        if key == "world" and fid == "il":
            assert shape(a).hausdorff_distance(shape(b)) < 0.00001
        left, right = clean(a), clean(b)
        # Compare all components, including islands, in both directions.
        before, after = [
            list(map(lambda p: shape(dict(type="Polygon", coordinates=p)), parts(g)))
            for g in (a, b)
        ]

        def displaced(polys, region):
            s.prepare(region)
            return [
                [round(point.x, 6), round(point.y, 6)]
                for p in polys
                for point in [p.representative_point()]
                if not region.covers(point)
            ]

        delta = round(
            100 * left.symmetric_difference(right).area / left.union(right).area, 5
        )
        flagged.append(
            dict(
                id=fid,
                areaDiffPct=delta,
                partsDelta=len(after) - len(before),
                holesDelta=sum(map(len, parts(b)))
                - len(after)
                - sum(map(len, parts(a)))
                + len(before),
                missingWitnesses=displaced(before, right),
                extraWitnesses=displaced(after, left),
            )
        )
    pairs, voids = overlap(sample)
    return dict(
        invalid=invalid(sample), overlap=pairs, voids=voids, differences=flagged
    )


def px(points, z):
    n = 256 * 2**z
    return n * np.column_stack(
        (
            points[:, 0] / 360,
            -np.arcsinh(np.tan(np.radians(points[:, 1]))) / (2 * np.pi),
        )
    )


def errors():
    result = {}
    views = json.loads(Path("scripts/geometry-audit/views.json").read_text())
    for slug, _, key, fid, lat, lng, z in views:

        def projected(v):
            raw = next(
                f
                for f in load(key + "-" + v)["features"]
                if f["properties"]["id"] == fid
            )
            return s.transform(shape(raw["geometry"]), lambda pts: px(pts, z)).boundary

        ref = projected("maximum")
        center = px(np.array([[lng, lat]]), z)[0]
        points = s.get_coordinates(ref)
        points = points[np.all(abs(points - center) < [262, 166], axis=1)]
        assert len(points)
        row = result[slug] = {"samples": len(points)}
        for name in [
            "current",
            "optimized-roundtrip",
            "overview-roundtrip",
            "vw-roundtrip",
        ]:
            dist = s.distance(s.points(points), projected(name))
            row[name] = [round(float(v), 3) for v in np.percentile(dist, [50, 95, 100])]
        if slug == "nagasaki":
            # Independent proxy for the source ceiling, with dense samples near the coast.
            osm = next(
                f
                for f in load("gb")["features"]
                if f["properties"]["shapeISO"] == "JP-42"
            )
            osm_points = px(s.get_coordinates(shape(osm["geometry"])), z)
            osm_points = osm_points[
                np.all(abs(osm_points - center) < [262, 166], axis=1)
            ]
            comparison = {"samples": len(osm_points)}
            for name in ["current", "optimized-roundtrip", "maximum"]:
                dist = s.distance(s.points(osm_points), projected(name))
                comparison[name] = [
                    round(float(v), 3) for v in np.percentile(dist, [50, 95, 100])
                ]
            result["nagasaki-OSM-reference"] = comparison
    return result


def main():
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled")
    result = {"baseline": {}, "pilot": {}, "views": errors()}
    candidate = load("nag-osm-dp")["features"][0]
    result["osmDPValidity"] = s.is_valid_reason(shape(candidate["geometry"]))
    for key, info in load("inventory").items():
        features = existing(info["geoFile"][:-5])
        assert len(features) == len(set(f["properties"]["id"] for f in features))
        result["baseline"][key] = invalid(features)
    for key in load("sizes"):
        current = load(key + "-current")["features"]
        assert current == [
            f
            for f in existing(key)
            if f["properties"]["id"] in {x["properties"]["id"] for x in current}
        ]
        result["pilot"][key] = {}
        for v in [
            "current",
            "maximum",
            "optimized-roundtrip",
            "vw-roundtrip",
            "overview-roundtrip",
        ]:
            row = check(key, current, load(key + "-" + v)["features"])
            result["pilot"][key][v] = row
            print(
                key,
                v,
                len(row["invalid"]),
                len(row["overlap"]),
                [
                    x["id"]
                    for x in row["differences"]
                    if any(
                        x[k]
                        for k in [
                            "partsDelta",
                            "holesDelta",
                            "missingWitnesses",
                            "extraWitnesses",
                        ]
                    )
                ],
            )
    (cache / "checks.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
