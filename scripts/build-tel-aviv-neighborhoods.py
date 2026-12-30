#!/usr/bin/env python3
"""Rebuild src/data/tel-aviv.json with shared-edge (topological) simplification.

Source: Tel Aviv-Yafo Municipality GIS / Open Data, neighborhoods layer
(שכונות, layer 511) served from gisn.tel-aviv.gov.il, fetched as GeoJSON in
EPSG:4326. Terms: the municipal Open Data FAQ
(https://opendatasource.tel-aviv.gov.il/en/Pages/faq.aspx) allows sharing and
adapting the data for any purpose provided appropriate credit is given; the
data is provided "AS IS". Credit is shown in the app (map attribution via
`dataAttribution` in src/config/countries.json) and in README.md.

Adaptations made here: English transliterated names added alongside the
official Hebrew names, each neighborhood grouped by municipality quarter
(רובע), coordinates rounded to 5 decimal places, and geometry simplified.

Simplification is topological, NOT per-polygon: the boundary network is cut
into arcs at junction vertices (degree != 2 in the shared-edge graph), each
arc is Douglas-Peucker simplified exactly once, and rings are reassembled
from the simplified arcs. A border shared by two neighborhoods therefore
stays byte-identical (reversed) in both features, so simplification cannot
introduce crossings or positive-area overlaps between neighbors -- unlike
simplifying each polygon independently, which did exactly that.

Usage:
    python3 scripts/build-tel-aviv-neighborhoods.py <raw-shchunot.geojson>

The raw file is the unmodified municipal layer export (features keyed by
`ms_shchuna`, the municipal neighborhood code). Feature ids, names and
quarter assignments are taken from the existing src/data/tel-aviv.json so
ownership/ids never change when geometry is rebuilt.
"""
import json
import math
import os
import sys
from collections import defaultdict

TOL = 2e-5  # degrees (~2 m), same tolerance as the other city trackers
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "src/data/tel-aviv.json")


def dp(points, tol):
    """Douglas-Peucker; endpoints always kept."""
    if len(points) <= 2:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        worst, wi = -1.0, -1
        for i in range(a + 1, b):
            px, py = points[i]
            if norm == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                d = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            if d > worst:
                worst, wi = d, i
        if worst > tol and wi > 0:
            keep[wi] = True
            stack.append((a, wi))
            stack.append((wi, b))
    return [p for p, k in zip(points, keep) if k]


def ring_points(geom):
    """Single exterior ring per feature in the municipal layer."""
    assert geom["type"] == "Polygon" and len(geom["coordinates"]) == 1, geom["type"]
    pts = [tuple(p[:2]) for p in geom["coordinates"][0]]
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    ded = [pts[0]]
    for p in pts[1:]:
        if p != ded[-1]:
            ded.append(p)
    return ded


def drop_degenerate_spikes(pts):
    """Remove zero-area spike excursions from a rounded ring.

    The municipal layer contains hairline spikes (a ring runs out along a
    border and back along a near-identical line, e.g. Park Darom). After
    rounding, the spike's base vertex repeats in the ring, which makes the
    polygon self-touching/invalid. Split the ring at any repeated vertex
    and keep the larger-area loop; the dropped loop is the spike.
    """
    pts = list(pts)
    while True:
        seen = {}
        for i, p in enumerate(pts):
            if p in seen:
                j = seen[p]
                loops = [pts[j:i], pts[i:] + pts[:j]]

                def area(loop):
                    s = 0.0
                    for (x1, y1), (x2, y2) in zip(loop, loop[1:] + loop[:1]):
                        s += x1 * y2 - x2 * y1
                    return abs(s) / 2

                pts = max(loops, key=area)
                break
            seen[p] = i
        else:
            return pts


def build(raw_path):
    raw = json.load(open(raw_path, encoding="utf-8"))["features"]
    current = json.load(open(OUT, encoding="utf-8"))["features"]
    props_by_id = {f["properties"]["id"]: f["properties"] for f in current}
    order = [f["properties"]["id"] for f in current]

    rings = {}  # id -> [points] (open ring, no repeated closing point)
    for f in raw:
        code = str(f["properties"]["ms_shchuna"])
        assert code in props_by_id, f"unknown neighborhood code {code}"
        rings[code] = ring_points(f["geometry"])
    assert set(rings) == set(order), "raw/current neighborhood id mismatch"

    # Shared-edge graph over unique undirected edges.
    neighbours = defaultdict(set)
    for pts in rings.values():
        for a, b in zip(pts, pts[1:] + pts[:1]):
            neighbours[a].add(b)
            neighbours[b].add(a)
    junctions = {p for p, ns in neighbours.items() if len(ns) != 2}

    # Cut every ring into arcs between junction vertices. The same arc is
    # reached from both neighboring features (in opposite directions), so it
    # is simplified once and cached by its canonical (direction-free) key.
    arc_cache = {}

    def simplified_arc(arc):
        key = tuple(arc) if arc[0] <= arc[-1] else tuple(reversed(arc))
        if key not in arc_cache:
            arc_cache[key] = dp(list(key), TOL)
        simp = arc_cache[key]
        return simp if arc[0] <= arc[-1] else list(reversed(simp))

    def simplify_ring(pts):
        n = len(pts)
        junction_idx = [i for i, p in enumerate(pts) if p in junctions]
        if not junction_idx:
            # Closed loop with no junctions (island/enclave): simplify the
            # whole ring as one arc anchored at its first point.
            return simplified_arc(pts + [pts[0]])[:-1]
        out = []
        for k, start in enumerate(junction_idx):
            end = junction_idx[(k + 1) % len(junction_idx)]
            arc = []
            i = start
            while True:
                arc.append(pts[i])
                if i == end:
                    break
                i = (i + 1) % n
            # Drop the arc's last point: it is the next arc's first point.
            out.extend(simplified_arc(arc)[:-1])
        return out

    features = []
    total_points = 0
    for code in order:
        simp = simplify_ring(rings[code])
        rounded = []
        for x, y in simp:
            q = [round(x, 5), round(y, 5)]
            if not rounded or q != rounded[-1]:
                rounded.append(q)
        if rounded[0] == rounded[-1]:
            rounded = rounded[:-1]
        rounded = drop_degenerate_spikes([tuple(p) for p in rounded])
        rounded = [list(p) for p in rounded]
        assert len(rounded) >= 3, f"ring collapsed for {code}"
        rounded.append(list(rounded[0]))
        total_points += len(rounded)
        features.append(
            {
                "type": "Feature",
                "properties": props_by_id[code],
                "geometry": {"type": "Polygon", "coordinates": [rounded]},
            }
        )

    fc = {"type": "FeatureCollection", "features": features}
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(fc, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    print(
        f"tel-aviv.json: {len(features)} features, {total_points} points, "
        f"{len(arc_cache)} arcs, {os.path.getsize(OUT)} bytes"
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build(sys.argv[1])
