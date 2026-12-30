"""Generate Poland from Natural Earth v5.1.2 admin-1.
Source: https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson
Public domain: https://www.naturalearthdata.com/about/terms-of-use/
Usage: python scripts/generate-poland.py PATH_TO_SOURCE
"""
import json, sys
from pathlib import Path
from generate_geojson import repair_and_validate
EXPECTED = ['DS', 'KP', 'LB', 'LD', 'LU', 'MA', 'MZ', 'OP', 'PD', 'PK', 'PM', 'SK', 'SL', 'WN', 'WP', 'ZP']
def rounded(value):
    if isinstance(value[0], (int, float)):
        return [round(x, 5) for x in value]
    return [rounded(x) for x in value]
raw = json.load(open(sys.argv[1], encoding="utf-8"))
features = []
for f in raw["features"]:
    p = f["properties"]
    if p["adm0_a3"] != "POL":
        continue
    rid = p["iso_3166_2"].split("-", 1)[1]
    name = p["name_en"] or p["name"]
    name = name.removesuffix(" Voivodeship")
    features.append({"type":"Feature","properties":{"id":rid,"name":name},"geometry":{"type":f["geometry"]["type"],"coordinates":rounded(f["geometry"]["coordinates"])}})
if sorted(f["properties"]["id"] for f in features) != EXPECTED:
    raise ValueError("Source regions do not match expected administrative IDs")
features.sort(key=lambda f:f["properties"]["id"])
result = repair_and_validate({"type":"FeatureCollection","features":features})
for f in result["features"]:
    g = f["geometry"]
    for poly in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
        for ring in poly:
            if len(ring) < 4 or ring[0] != ring[-1] or len({tuple(x) for x in ring[:-1]}) < 3:
                raise ValueError("Invalid ring: "+f["properties"]["id"])
Path("src/data/poland.json").write_text(json.dumps(result,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
