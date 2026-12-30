#!/usr/bin/env python3
"""Generate src/data/south-korea.json deterministically.

Source (pinned): Natural Earth 1:10m Admin 1 - States, Provinces,
version 5.1.2, as published in the nvkelso/natural-earth-vector
repository at tag v5.1.2. The downloaded file must match
SOURCE_SHA256 below or generation aborts, so a moved tag or a
different release cannot silently change the artifact.

Natural Earth data is public domain:
https://www.naturalearthdata.com/about/terms-of-use/
The source worldview is preserved as-is: features are selected by
adm0_a3 == "KOR" only, feature ids/names come from the source
iso_3166_2 / name_en fields, and no jurisdiction is reassigned.
In particular the offshore island polygons Natural Earth assigns
to KR-41 (Gyeonggi) -- including the two polygons west of 125E --
are kept under KR-41 exactly as the source maps them.

Why shared-arc simplification: simplifying each feature ring
independently (the previous approach) drops different vertices on
the two sides of a shared border, so adjacent regions end up with
different boundary lines that cross each other (124 proper
boundary crossings in the first version of this dataset). Instead
this generator builds the planar graph of all 17 features, splits
it into arcs at junction vertices, and runs Douglas-Peucker once
per arc. A shared border is a single arc, so both neighbours keep
exactly the same simplified vertices and cannot cross. Rings are
reassembled by keeping, in original order, the vertices that
survived simplification of their arc.

Usage:
    python3 scripts/generate_south_korea.py [--source PATH] [--check]

--source PATH  read the pinned Natural Earth GeoJSON from a local
               file instead of downloading it (hash still verified)
--check        do not write; exit non-zero if the checked-in
               src/data/south-korea.json differs from a fresh
               generation (generated-artifact parity check)
"""

import argparse
import hashlib
import json
import math
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

SOURCE_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
    "v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson"
)
SOURCE_SHA256 = "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5"

# Douglas-Peucker tolerance in degrees (~330 m) and output precision.
TOLERANCE = 0.003
DECIMALS = 4

EXPECTED_IDS = {
    "11", "26", "27", "28", "29", "30", "31", "41", "42",
    "43", "44", "45", "46", "47", "48", "49", "50",
}

OUTPUT_PATH = Path(__file__).resolve().parent.parent / "src" / "data" / "south-korea.json"


def load_source(source_path):
    if source_path:
        raw = Path(source_path).read_bytes()
    else:
        print(f"Downloading {SOURCE_URL} ...", file=sys.stderr)
        req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw = resp.read()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != SOURCE_SHA256:
        raise SystemExit(
            f"source SHA-256 mismatch: got {digest}, expected {SOURCE_SHA256} "
            "(pinned Natural Earth v5.1.2); refusing to generate"
        )
    return json.loads(raw.decode("utf-8"))


def polygons_of(feature):
    geom = feature["geometry"]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    raise ValueError(f"unexpected geometry type {geom['type']!r}")


def build_arcs(features):
    """Split the combined boundary graph into arcs between junctions.

    A junction is a vertex whose incident edges do not form a single
    chain with a constant set of owning features: degree != 2, or
    the two incident edges belong to different feature sets (e.g. a
    shared border meeting the coast). Every undirected edge belongs
    to exactly one arc; a shared border is one arc owned by both
    neighbours, and an enclave boundary is one closed-loop arc.
    """
    edge_owners = defaultdict(set)
    neighbours = defaultdict(set)
    for feature in features:
        fid = feature["properties"]["iso_3166_2"]
        for polygon in polygons_of(feature):
            for ring in polygon:
                for a, b in zip(ring, ring[1:]):
                    a, b = tuple(a), tuple(b)
                    if a == b:
                        continue
                    edge_owners[tuple(sorted((a, b)))].add(fid)
                    neighbours[a].add(b)
                    neighbours[b].add(a)

    junctions = set()
    for vertex, nbrs in neighbours.items():
        if len(nbrs) != 2:
            junctions.add(vertex)
            continue
        owner_sets = {
            frozenset(edge_owners[tuple(sorted((vertex, n)))]) for n in nbrs
        }
        if len(owner_sets) != 1:
            junctions.add(vertex)

    visited = set()
    arcs = []

    def walk(start, nxt):
        points = [start, nxt]
        visited.add(tuple(sorted((start, nxt))))
        prev, cur = start, nxt
        while cur not in junctions:
            following = [n for n in neighbours[cur] if n != prev]
            if len(following) != 1:
                break
            visited.add(tuple(sorted((cur, following[0]))))
            points.append(following[0])
            prev, cur = cur, following[0]
            if cur == start:
                break
        return points

    for vertex in sorted(junctions):
        for nbr in sorted(neighbours[vertex]):
            if tuple(sorted((vertex, nbr))) not in visited:
                arcs.append(walk(vertex, nbr))
    # Remaining edges form closed loops with no junction
    # (islands and enclave boundaries).
    for edge in sorted(edge_owners):
        if edge not in visited:
            arcs.append(walk(edge[0], edge[1]))
    if len(visited) != len(edge_owners):
        raise SystemExit("internal error: not every source edge is in an arc")
    return arcs


def douglas_peucker(points, tolerance):
    if len(points) <= 2:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        ax, ay = points[i]
        bx, by = points[j]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        best, best_dist = -1, tolerance
        for k in range(i + 1, j):
            px, py = points[k]
            if norm:
                dist = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            else:
                dist = math.hypot(px - ax, py - ay)
            if dist > best_dist:
                best, best_dist = k, dist
        if best != -1:
            keep[best] = True
            stack.append((i, best))
            stack.append((best, j))
    return [p for p, kept in zip(points, keep) if kept]


def simplify_arc(points, tolerance):
    if points[0] == points[-1] and len(points) > 3:
        # Closed loop: split at the vertex farthest from the start
        # so both chains have fixed anchors, simplify each chain.
        ring = points[:-1]
        anchor = max(
            range(len(ring)),
            key=lambda i: (ring[i][0] - ring[0][0]) ** 2
            + (ring[i][1] - ring[0][1]) ** 2,
        )
        simplified = douglas_peucker(ring[: anchor + 1], tolerance)[:-1]
        simplified += douglas_peucker(ring[anchor:] + [ring[0]], tolerance)
        if len(set(simplified)) < 3:
            return list(points)
        return simplified
    return douglas_peucker(points, tolerance)


def generate(source):
    features = [
        f for f in source["features"] if f["properties"].get("adm0_a3") == "KOR"
    ]
    ids = {f["properties"]["iso_3166_2"].replace("KR-", "") for f in features}
    if len(features) != 17 or ids != EXPECTED_IDS:
        raise SystemExit(f"unexpected KOR feature set: {sorted(ids)}")

    # Simplify each arc once; a vertex survives in every ring that
    # uses it, so shared borders stay identical on both sides.
    surviving = set()
    for arc in build_arcs(features):
        surviving.update(simplify_arc(arc, TOLERANCE))

    output_features = []
    for feature in sorted(
        features, key=lambda f: f["properties"].get("name_en") or f["properties"]["name"]
    ):
        polygons = []
        for polygon in polygons_of(feature):
            new_polygon = []
            for ring in polygon:
                kept = [tuple(p) for p in ring if tuple(p) in surviving]
                if kept[0] != kept[-1]:
                    kept.append(kept[0])
                rounded = []
                for x, y in kept:
                    point = (round(x, DECIMALS), round(y, DECIMALS))
                    if not rounded or rounded[-1] != point:
                        rounded.append(point)
                if rounded[0] != rounded[-1]:
                    rounded.append(rounded[0])
                if len(rounded) < 4:
                    raise SystemExit(
                        f"ring of {feature['properties']['iso_3166_2']} "
                        "collapsed during simplification"
                    )
                new_polygon.append([list(p) for p in rounded])
            polygons.append(new_polygon)
        geometry = (
            {"type": "MultiPolygon", "coordinates": polygons}
            if feature["geometry"]["type"] == "MultiPolygon"
            else {"type": "Polygon", "coordinates": polygons[0]}
        )
        output_features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": feature["properties"]["iso_3166_2"].replace("KR-", ""),
                    "name": feature["properties"].get("name_en")
                    or feature["properties"]["name"],
                },
                "geometry": geometry,
            }
        )
    return {"type": "FeatureCollection", "features": output_features}


# --- validation -----------------------------------------------------------

def _orient(a, b, c):
    value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if abs(value) < 1e-12:
        return 0
    return 1 if value > 0 else -1


def _properly_cross(p1, p2, p3, p4):
    signs = (
        _orient(p1, p2, p3),
        _orient(p1, p2, p4),
        _orient(p3, p4, p1),
        _orient(p3, p4, p2),
    )
    return 0 not in signs and signs[0] != signs[1] and signs[2] != signs[3]


def _segments(feature):
    segments = []
    for polygon in polygons_of(feature):
        for ring in polygon:
            segments.extend(
                (tuple(a), tuple(b)) for a, b in zip(ring, ring[1:])
            )
    return segments


def _bbox(segments):
    xs = [p[0] for seg in segments for p in seg]
    ys = [p[1] for seg in segments for p in seg]
    return min(xs), min(ys), max(xs), max(ys)


def _on_segment(point, a, b):
    return (
        _orient(a, b, point) == 0
        and min(a[0], b[0]) <= point[0] <= max(a[0], b[0])
        and min(a[1], b[1]) <= point[1] <= max(a[1], b[1])
    )


def _strictly_inside(point, feature):
    """True if point is inside the feature (holes excluded) and not
    on its boundary. A vertex of one region strictly inside another
    means the two regions overlap with positive area."""
    for polygon in polygons_of(feature):
        inside = False
        for ring in polygon:
            for a, b in zip(ring, ring[1:]):
                a, b = tuple(a), tuple(b)
                if _on_segment(point, a, b):
                    return False
                if (a[1] > point[1]) != (b[1] > point[1]):
                    x_at_y = a[0] + (point[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
                    if point[0] < x_at_y:
                        inside = not inside
        if inside:
            return True
    return False


def validate(collection):
    features = collection["features"]
    problems = []
    segments = [_segments(f) for f in features]
    boxes = [_bbox(s) for s in segments]

    for feature in features:
        for polygon in polygons_of(feature):
            for ring in polygon:
                if ring[0] != ring[-1] or len(ring) < 4:
                    problems.append(f"{feature['properties']['id']}: unclosed ring")
                n = len(ring) - 1
                for i in range(n):
                    for j in range(i + 2, n):
                        if i == 0 and j == n - 1:
                            continue
                        if _properly_cross(ring[i], ring[i + 1], ring[j], ring[j + 1]):
                            problems.append(
                                f"{feature['properties']['id']}: self-intersection"
                            )

    for i, feature in enumerate(features):
        for j in range(i + 1, len(features)):
            other = features[j]
            if (
                boxes[i][2] < boxes[j][0]
                or boxes[j][2] < boxes[i][0]
                or boxes[i][3] < boxes[j][1]
                or boxes[j][3] < boxes[i][1]
            ):
                continue
            for a, b in segments[i]:
                for c, d in segments[j]:
                    if (
                        max(a[0], b[0]) < min(c[0], d[0])
                        or max(c[0], d[0]) < min(a[0], b[0])
                        or max(a[1], b[1]) < min(c[1], d[1])
                        or max(c[1], d[1]) < min(a[1], b[1])
                    ):
                        continue
                    if _properly_cross(a, b, c, d):
                        problems.append(
                            f"{feature['properties']['id']} x "
                            f"{other['properties']['id']}: boundary crossing"
                        )
            for vertex in {p for seg in segments[i] for p in seg}:
                if _strictly_inside(vertex, other):
                    problems.append(
                        f"{feature['properties']['id']} vertex inside "
                        f"{other['properties']['id']}: positive-area overlap"
                    )
            for vertex in {p for seg in segments[j] for p in seg}:
                if _strictly_inside(vertex, feature):
                    problems.append(
                        f"{other['properties']['id']} vertex inside "
                        f"{feature['properties']['id']}: positive-area overlap"
                    )

    # Offshore source mapping preserved, not reassigned: Natural
    # Earth maps 10 polygons to KR-41 (Gyeonggi), two of them west
    # of 125E. Generation must keep all of them under KR-41.
    gyeonggi = next(f for f in features if f["properties"]["id"] == "41")
    gyeonggi_polygons = polygons_of(gyeonggi)
    west = [
        p
        for p in gyeonggi_polygons
        if max(point[0] for ring in p for point in ring) < 125.0
    ]
    if len(gyeonggi_polygons) != 10 or len(west) != 2:
        problems.append(
            f"KR-41 offshore polygons not preserved: "
            f"{len(gyeonggi_polygons)} polygons, {len(west)} west of 125E"
        )

    if problems:
        raise SystemExit("validation failed:\n" + "\n".join(sorted(set(problems))))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", help="local pinned Natural Earth GeoJSON")
    parser.add_argument("--check", action="store_true", help="parity check only")
    args = parser.parse_args()

    collection = generate(load_source(args.source))
    validate(collection)
    payload = (
        json.dumps(collection, separators=(",", ":"), ensure_ascii=False) + "\n"
    ).encode("utf-8")
    digest = hashlib.sha256(payload).hexdigest()

    if args.check:
        current = OUTPUT_PATH.read_bytes()
        if current != payload:
            raise SystemExit(
                f"{OUTPUT_PATH} differs from a fresh generation "
                f"(generated sha256 {digest}); regenerate it"
            )
        print(f"parity OK: {OUTPUT_PATH.name} sha256 {digest}")
        return

    OUTPUT_PATH.write_bytes(payload)
    print(
        f"wrote {OUTPUT_PATH} ({len(payload)} bytes, "
        f"{len(collection['features'])} features, sha256 {digest})"
    )


if __name__ == "__main__":
    main()
