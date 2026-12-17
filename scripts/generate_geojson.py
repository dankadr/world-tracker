#!/usr/bin/env python3
"""
Download and process Japan prefectures, Australia states & Argentina
provinces GeoJSON data from Natural Earth admin-1 boundaries, then
simplify and output.
"""
import json
import urllib.request
import ssl
import sys

# Natural Earth Admin-1 States Provinces (simplified, 10m)
NE_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson"

def download_natural_earth():
    """Download Natural Earth admin-1 data."""
    print("Downloading Natural Earth admin-1 data (~30MB)...", file=sys.stderr)
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(NE_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120, context=ctx) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    print(f"Downloaded {len(data['features'])} features", file=sys.stderr)
    return data

def simplify_coords(coords, tolerance=0.01):
    """Simple Douglas-Peucker-like coordinate reduction."""
    if not coords:
        return coords
    if isinstance(coords[0], (int, float)):
        # Single coordinate pair - round to 3 decimal places
        return [round(c, 3) for c in coords]
    if isinstance(coords[0], list) and isinstance(coords[0][0], (int, float)):
        # List of coordinate pairs - simplify
        if len(coords) <= 4:
            return [[round(c, 3) for c in pt] for pt in coords]
        # Keep every Nth point for simplification
        n = max(1, len(coords) // max(50, len(coords) // 3))
        simplified = []
        for i, pt in enumerate(coords):
            if i == 0 or i == len(coords) - 1 or i % n == 0:
                simplified.append([round(c, 3) for c in pt])
        return simplified
    # Nested arrays (MultiPolygon rings)
    return [simplify_coords(ring, tolerance) for ring in coords]

def extract_country(ne_data, adm0_a3, valid_ids=None, name_map=None):
    """Extract and simplify features for a given country using adm0_a3 code."""
    features = []
    for f in ne_data["features"]:
        props = f.get("properties", {})
        if props.get("adm0_a3") != adm0_a3:
            continue
        
        region_name = props.get("name", "Unknown")
        region_id = props.get("iso_3166_2", props.get("code_local", region_name))
        # Clean up ID (remove country prefix like "JP-" or "AU-")
        if "-" in region_id:
            region_id = region_id.split("-")[-1]
        
        # Skip features not in the valid set (if specified)
        if valid_ids and region_id not in valid_ids:
            continue
        
        if name_map and region_name in name_map:
            region_name = name_map[region_name]
        
        geom = f.get("geometry", {})
        simplified_geom = {
            "type": geom["type"],
            "coordinates": simplify_coords(geom["coordinates"])
        }
        
        features.append({
            "type": "Feature",
            "properties": {
                "id": region_id,
                "name": region_name
            },
            "geometry": simplified_geom
        })
    
    return {"type": "FeatureCollection", "features": features}

def dedupe_features(geojson):
    """Keep only first feature per id."""
    seen = set()
    deduped = []
    for f in geojson["features"]:
        fid = f["properties"]["id"]
        if fid not in seen:
            seen.add(fid)
            deduped.append(f)
    return {"type": "FeatureCollection", "features": deduped}

def _orient(a, b, c):
    v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if abs(v) < 1e-12:
        return 0
    return 1 if v > 0 else -1

def _segments_cross(p1, p2, p3, p4):
    return (_orient(p1, p2, p3) != _orient(p1, p2, p4)
            and _orient(p3, p4, p1) != _orient(p3, p4, p2))

def ring_self_intersections(ring):
    """Return (i, j) segment index pairs that cross inside a closed ring."""
    n = len(ring) - 1
    crossings = []
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if _segments_cross(ring[i], ring[i + 1], ring[j], ring[j + 1]):
                crossings.append((i, j))
    return crossings

def repair_ring(ring):
    """Drop spike vertices until the ring no longer self-intersects.

    Naive every-Nth simplification can fold a narrow inlet back across
    itself (e.g. Santa Cruz). Removing the spike tip is a minimal,
    topology-restoring correction at this simplification level.
    """
    ring = [list(pt) for pt in ring]
    for _ in range(100):
        crossings = ring_self_intersections(ring)
        if not crossings:
            return ring
        i, j = crossings[0]
        # Try removing each vertex around the crossing; keep the removal
        # that leaves the fewest crossings.
        best = None
        for idx in {i, i + 1, j, j + 1}:
            if idx == 0 or idx >= len(ring) - 1:
                continue
            candidate = ring[:idx] + ring[idx + 1:]
            score = len(ring_self_intersections(candidate))
            if best is None or score < best[0]:
                best = (score, candidate)
        if best is None:
            break
        ring = best[1]
    return ring

def repair_and_validate(geojson):
    """Repair self-intersecting rings; fail if any remain."""
    for feature in geojson["features"]:
        geom = feature["geometry"]
        polys = (geom["coordinates"] if geom["type"] == "MultiPolygon"
                 else [geom["coordinates"]])
        for poly in polys:
            for r, ring in enumerate(poly):
                poly[r] = repair_ring(ring)
                if ring_self_intersections(poly[r]):
                    raise ValueError(
                        f"Self-intersecting ring remains in "
                        f"{feature['properties'].get('name')}")
    return geojson

def exclude_tierra_del_fuego_claims(feature):
    """Drop Falklands/Antarctica polygons from Tierra del Fuego (AR-V).

    A polygon is kept only if EVERY vertex is west of -63 lon and north
    of -56 lat (the invariant the frontend test pins), for both Polygon
    and MultiPolygon geometries. Fails rather than emitting empty
    geometry if nothing survives.
    """
    geom = feature["geometry"]
    polys = (geom["coordinates"] if geom["type"] == "MultiPolygon"
             else [geom["coordinates"]])
    kept = []
    for poly in polys:
        pts = [pt for ring in poly for pt in ring]
        if all(pt[0] < -63 and pt[1] > -56 for pt in pts):
            kept.append(poly)
    if not kept:
        raise ValueError(
            "Tierra del Fuego exclusion removed all geometry; "
            "refusing to emit an empty feature")
    if geom["type"] == "MultiPolygon":
        geom["coordinates"] = kept
    else:
        if len(kept) != 1:
            raise ValueError("Polygon geometry unexpectedly split")
        geom["coordinates"] = kept[0]
    return feature


def main():
    ne_data = download_natural_earth()
    
    # --- Japan ---
    print("Extracting Japan prefectures...", file=sys.stderr)
    japan = extract_country(ne_data, "JPN")
    print(f"  Found {len(japan['features'])} prefectures", file=sys.stderr)
    
    with open("src/data/japan.json", "w") as f:
        json.dump(japan, f, separators=(",", ":"))
    japan_size = len(json.dumps(japan, separators=(",", ":")))
    print(f"  Wrote src/data/japan.json ({japan_size/1024:.0f}KB)", file=sys.stderr)
    
    # --- Australia (only the 8 main states/territories) ---
    AUSTRALIA_IDS = {"NSW", "VIC", "QLD", "WA", "SA", "TAS", "NT", "ACT"}
    print("Extracting Australia states...", file=sys.stderr)
    australia = extract_country(ne_data, "AUS", valid_ids=AUSTRALIA_IDS)
    australia = dedupe_features(australia)
    print(f"  Found {len(australia['features'])} states/territories", file=sys.stderr)
    
    with open("src/data/australia.json", "w") as f:
        json.dump(australia, f, separators=(",", ":"))
    aus_size = len(json.dumps(australia, separators=(",", ":")))
    print(f"  Wrote src/data/australia.json ({aus_size/1024:.0f}KB)", file=sys.stderr)
    
    # --- Argentina (24 provinces) ---
    # Tierra del Fuego province officially also claims the Falkland
    # Islands and Argentine Antarctica; both are excluded by product
    # decision. Natural Earth admin-1 already keeps them as separate
    # FLK/ATA features, and the guard below drops any polygon with a
    # vertex east of -63 lon (Falklands) or south of -56 lat
    # (Antarctica) if a future Natural Earth release merges them
    # into AR-V, failing rather than emitting empty geometry.
    print("Extracting Argentina provinces...", file=sys.stderr)
    argentina = extract_country(ne_data, "ARG")
    argentina = dedupe_features(argentina)
    for feature in argentina["features"]:
        if feature["properties"]["id"] == "V":
            exclude_tierra_del_fuego_claims(feature)
    argentina = repair_and_validate(argentina)
    argentina["features"].sort(key=lambda f: f["properties"]["name"])
    print(f"  Found {len(argentina['features'])} provinces", file=sys.stderr)

    with open("src/data/argentina.json", "w", encoding="utf-8") as f:
        json.dump(argentina, f, separators=(",", ":"), ensure_ascii=False)
    ar_size = len(json.dumps(argentina, separators=(",", ":"), ensure_ascii=False))
    print(f"  Wrote src/data/argentina.json ({ar_size/1024:.0f}KB)", file=sys.stderr)

    print("Done!", file=sys.stderr)

if __name__ == "__main__":
    main()
