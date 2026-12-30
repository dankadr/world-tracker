"""Read-only input screening. The pilot never writes the app's map data."""

import hashlib
import json
import subprocess
from pathlib import Path

from shapely.geometry import shape
from shapely import get_num_coordinates, make_valid

cache = Path(".cache/341")
cache.mkdir(parents=True, exist_ok=True)
ne = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_"
sources = {
    "0_countries": (
        ne + "0_countries.geojson",
        "239eec57ac17f100a11e2536cffc56752c318b50ae765b0918ff7aab4ce8f255",
    ),
    "1_states_provinces": (
        ne + "1_states_provinces.geojson",
        "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5",
    ),
    "nta": (
        "https://data.cityofnewyork.us/resource/9nt8-h7nd.geojson?$where=ntaname%20like%20%27Financial%25%27",
        "8c642bac472bbdba0df21f091f1ce47a72a12d9c2105abe046b092d3f796abf0",
    ),
    "gb": (
        "https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/JPN/ADM1/geoBoundaries-JPN-ADM1.geojson",
        "31947ee852d9346b19c952c1c3cfb6e4d90192290e85e18e850aa876a1c0df29",
    ),
}


def source(key):
    url, digest = sources[key]
    path = cache / (key + ".json")
    if not path.exists():
        subprocess.run(
            ["curl", "-fsSL", "--retry", "2", url, "-o", str(path)], check=True
        )
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Input drift: review {key} before comparing")
    return json.loads(data)["features"]


def existing(key):
    return json.loads(Path(f"src/data/{key}.json").read_text())["features"]


def parts(geom):
    return (
        geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    )


def eligible(key, fid, geom):
    if key == "argentina" and fid == "V":
        kept = [
            poly
            for poly in parts(geom)
            if all(x < -63 and y > -56 for ring in poly for x, y in ring)
        ]
        if not kept:
            raise ValueError("AR-V exclusion would empty the feature")
        return dict(type="MultiPolygon", coordinates=kept)
    return geom


def save(key, features):
    doc = dict(type="FeatureCollection", features=features)
    (cache / f"{key}.json").write_text(json.dumps(doc, separators=(",", ":")))


def prepare():
    # Explicit sample allowlist. No source merge for either special world dissolve.
    countries = source("0_countries")
    regions = source("1_states_provinces")
    for key, code in [
        ("world", None),
        ("japan", "JPN"),
        ("argentina", "ARG"),
        ("nyc", None),
    ]:
        if key == "world":
            # Keep the baseline geometry for Israel, including the existing dissolve.
            pairs = [
                (p["ISO_A2_EH"].lower(), p["ADMIN"], f["geometry"])
                for f in countries
                for p in [f["properties"]]
                if p["ISO_A2_EH"] in ["NO", "JP", "AR", "US", "PH"]
            ]
        elif key == "nyc":
            pairs = [
                ("97", f["properties"]["ntaname"], f["geometry"])
                for f in source("nta")
                if f["properties"]["nta2020"] == "MN0101"
            ]
        else:
            pairs = [
                (p["iso_3166_2"].split("-")[-1], p["name"], f["geometry"])
                for f in regions
                for p in [f["properties"]]
                if p["adm0_a3"] == code
            ]
        current = existing(key)
        if key in ("world", "nyc"):
            ids = ["no", "jp", "ar", "us", "ph", "il"] if key == "world" else ["97"]
            current = [f for f in current if f["properties"]["id"] in ids]
        fresh = {(fid, name): eligible(key, fid, g) for fid, name, g in pairs}
        expected = {(f["properties"]["id"], f["properties"]["name"]) for f in current}
        if key == "world":
            expected.remove(("il", "Israel"))
        if set(fresh) != expected or len(fresh) != len(pairs):
            raise ValueError(f"{key} source mapping changed")
        detail = [
            dict(
                f,
                geometry=fresh.get(
                    (f["properties"]["id"], f["properties"]["name"]), f["geometry"]
                ),
            )
            for f in current
        ]
        save(key + "-current", current)
        save(key + "-maximum", detail)
    # Independent OSM-derived comparison, never merged into candidate data.
    osm = source("gb")
    detail = json.loads((cache / "japan-maximum.json").read_text())["features"]
    ids = [f["properties"]["shapeISO"] for f in osm]
    report = {
        "sourceCount": len(osm),
        "duplicateISO": len(ids) - len(set(ids)),
        "rows": [],
    }
    for feature in detail:
        fid = feature["properties"]["id"]
        matches = [f for f in osm if f["properties"]["shapeISO"] == "JP-" + fid]
        row = {"id": fid, "matches": len(matches)}
        if len(matches) == 1:
            a, b = (make_valid(shape(f["geometry"])) for f in [feature, matches[0]])
            row.update(
                nePoints=int(get_num_coordinates(a)),
                osmPoints=int(get_num_coordinates(b)),
                disagreementPct=round(
                    100 * a.symmetric_difference(b).area / a.union(b).area, 3
                ),
            )
        report["rows"].append(row)
    (cache / "sources.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    prepare()
