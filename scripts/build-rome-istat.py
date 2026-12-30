#!/usr/bin/env python3
"""Rebuild src/data/rome.json from Istat Basi territoriali 2021.

Source: Istat geoportal MapServer btviewer/webcensus2021, layer 22
"Aree subcomunali (ASC) II liv 2021", Comune di Roma (PRO_COM=58091).
Licence: CC BY 4.0 (Istat legal notes). The layer query endpoint does not
return geometry, so each unit's polygon is taken from the official
MapServer SVG export (layerDefs filtered to one OBJECTID, tight bbox),
converted back to lon/lat, then topology-preserving coverage
simplification (tol 1e-4 deg) snapped to a 1e-6 grid and planarized so
borders touch but never overlap. 115 units: toponymic zone 443
(Maccarese Nord) is not present in the Istat 2021 ASC layer.

Requires: shapely. Run from the repo root.
"""
import concurrent.futures
import json
import pathlib
import re
import time
import urllib.parse
import urllib.request

from shapely import coverage_simplify, make_valid, set_precision
from shapely.geometry import Polygon, mapping, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

BASE = "https://geoportale.istat.it/server/rest/services/btviewer/webcensus2021/MapServer"
PROPS = {
    "101": {
        "id": "R01",
        "name": "Monti",
        "borough": "Rione"
    },
    "102": {
        "id": "R02",
        "name": "Trevi",
        "borough": "Rione"
    },
    "103": {
        "id": "R03",
        "name": "Colonna",
        "borough": "Rione"
    },
    "104": {
        "id": "R04",
        "name": "Campo Marzio",
        "borough": "Rione"
    },
    "105": {
        "id": "R05",
        "name": "Ponte",
        "borough": "Rione"
    },
    "106": {
        "id": "R06",
        "name": "Parione",
        "borough": "Rione"
    },
    "107": {
        "id": "R07",
        "name": "Regola",
        "borough": "Rione"
    },
    "108": {
        "id": "R08",
        "name": "S. Eustachio",
        "borough": "Rione"
    },
    "109": {
        "id": "R09",
        "name": "Pigna",
        "borough": "Rione"
    },
    "110": {
        "id": "R10",
        "name": "Campitelli",
        "borough": "Rione"
    },
    "111": {
        "id": "R11",
        "name": "S. Angelo",
        "borough": "Rione"
    },
    "112": {
        "id": "R12",
        "name": "Ripa",
        "borough": "Rione"
    },
    "113": {
        "id": "R13",
        "name": "Trastevere",
        "borough": "Rione"
    },
    "114": {
        "id": "R14",
        "name": "Borgo",
        "borough": "Rione"
    },
    "115": {
        "id": "R15",
        "name": "Esquilino",
        "borough": "Rione"
    },
    "116": {
        "id": "R16",
        "name": "Ludovisi",
        "borough": "Rione"
    },
    "117": {
        "id": "R17",
        "name": "Sallustiano",
        "borough": "Rione"
    },
    "118": {
        "id": "R18",
        "name": "Castro Pretorio",
        "borough": "Rione"
    },
    "119": {
        "id": "R19",
        "name": "Celio",
        "borough": "Rione"
    },
    "120": {
        "id": "R20",
        "name": "Testaccio",
        "borough": "Rione"
    },
    "121": {
        "id": "R21",
        "name": "S. Saba",
        "borough": "Rione"
    },
    "122": {
        "id": "R22",
        "name": "Prati",
        "borough": "Rione"
    },
    "201": {
        "id": "Q01",
        "name": "Flaminio",
        "borough": "Quartiere"
    },
    "202": {
        "id": "Q02",
        "name": "Parioli",
        "borough": "Quartiere"
    },
    "203": {
        "id": "Q03",
        "name": "Pinciano",
        "borough": "Quartiere"
    },
    "204": {
        "id": "Q04",
        "name": "Salario",
        "borough": "Quartiere"
    },
    "205": {
        "id": "Q05",
        "name": "Nomentano",
        "borough": "Quartiere"
    },
    "206": {
        "id": "Q06",
        "name": "Tiburtino",
        "borough": "Quartiere"
    },
    "207": {
        "id": "Q07",
        "name": "Prenestino-Labicano",
        "borough": "Quartiere"
    },
    "208": {
        "id": "Q08",
        "name": "Tuscolano",
        "borough": "Quartiere"
    },
    "209": {
        "id": "Q09",
        "name": "Appio-Latino",
        "borough": "Quartiere"
    },
    "210": {
        "id": "Q10",
        "name": "Ostiense",
        "borough": "Quartiere"
    },
    "211": {
        "id": "Q11",
        "name": "Portuense (Quartiere)",
        "borough": "Quartiere"
    },
    "212": {
        "id": "Q12",
        "name": "Gianicolense (Quartiere)",
        "borough": "Quartiere"
    },
    "213": {
        "id": "Q13",
        "name": "Aurelio (Quartiere)",
        "borough": "Quartiere"
    },
    "214": {
        "id": "Q14",
        "name": "Trionfale (Quartiere)",
        "borough": "Quartiere"
    },
    "215": {
        "id": "Q15",
        "name": "Della Vittoria (Quartiere)",
        "borough": "Quartiere"
    },
    "216": {
        "id": "Q16",
        "name": "Monte Sacro",
        "borough": "Quartiere"
    },
    "217": {
        "id": "Q17",
        "name": "Trieste",
        "borough": "Quartiere"
    },
    "218": {
        "id": "Q18",
        "name": "Tor di Quinto (Quartiere)",
        "borough": "Quartiere"
    },
    "219": {
        "id": "Q19",
        "name": "Prenestino-Centocelle",
        "borough": "Quartiere"
    },
    "220": {
        "id": "Q20",
        "name": "Ardeatino",
        "borough": "Quartiere"
    },
    "221": {
        "id": "Q21",
        "name": "Pietralata",
        "borough": "Quartiere"
    },
    "222": {
        "id": "Q22",
        "name": "Collatino",
        "borough": "Quartiere"
    },
    "223": {
        "id": "Q23",
        "name": "Alessandrino",
        "borough": "Quartiere"
    },
    "224": {
        "id": "Q24",
        "name": "Don Bosco",
        "borough": "Quartiere"
    },
    "225": {
        "id": "Q25",
        "name": "Appio Claudio",
        "borough": "Quartiere"
    },
    "226": {
        "id": "Q26",
        "name": "Appio Pignatelli",
        "borough": "Quartiere"
    },
    "227": {
        "id": "Q27",
        "name": "Primavalle",
        "borough": "Quartiere"
    },
    "228": {
        "id": "Q28",
        "name": "Monte Sacro Alto",
        "borough": "Quartiere"
    },
    "229": {
        "id": "Q29",
        "name": "Ponte Mammolo",
        "borough": "Quartiere"
    },
    "230": {
        "id": "Q30",
        "name": "S. Basilio",
        "borough": "Quartiere"
    },
    "231": {
        "id": "Q31",
        "name": "Giuliano Dalmata",
        "borough": "Quartiere"
    },
    "232": {
        "id": "Q32",
        "name": "Europa",
        "borough": "Quartiere"
    },
    "233": {
        "id": "Q33",
        "name": "Lido di Ostia Ponente",
        "borough": "Quartiere"
    },
    "234": {
        "id": "Q34",
        "name": "Lido di Ostia Levante",
        "borough": "Quartiere"
    },
    "235": {
        "id": "Q35",
        "name": "Lido di Castel Fusano",
        "borough": "Quartiere"
    },
    "301": {
        "id": "S01",
        "name": "Tor di Quinto (Suburbio)",
        "borough": "Suburbio"
    },
    "307": {
        "id": "S07",
        "name": "Portuense (Suburbio)",
        "borough": "Suburbio"
    },
    "308": {
        "id": "S08",
        "name": "Gianicolense (Suburbio)",
        "borough": "Suburbio"
    },
    "309": {
        "id": "S09",
        "name": "Aurelio (Suburbio)",
        "borough": "Suburbio"
    },
    "310": {
        "id": "S10",
        "name": "Trionfale (Suburbio)",
        "borough": "Suburbio"
    },
    "311": {
        "id": "S11",
        "name": "Della Vittoria (Suburbio)",
        "borough": "Suburbio"
    },
    "401": {
        "id": "ZAR01",
        "name": "Val Melaina",
        "borough": "Zona"
    },
    "402": {
        "id": "ZAR02",
        "name": "Castel Giubileo",
        "borough": "Zona"
    },
    "403": {
        "id": "ZAR03",
        "name": "Marcigliana",
        "borough": "Zona"
    },
    "404": {
        "id": "ZAR04",
        "name": "Casal Boccone",
        "borough": "Zona"
    },
    "405": {
        "id": "ZAR05",
        "name": "Tor S. Giovanni",
        "borough": "Zona"
    },
    "406": {
        "id": "ZAR06",
        "name": "Settecamini",
        "borough": "Zona"
    },
    "407": {
        "id": "ZAR07",
        "name": "Tor Cervara",
        "borough": "Zona"
    },
    "408": {
        "id": "ZAR08",
        "name": "Tor Sapienza",
        "borough": "Zona"
    },
    "409": {
        "id": "ZAR09",
        "name": "Acqua Vergine",
        "borough": "Zona"
    },
    "410": {
        "id": "ZAR10",
        "name": "Lunghezza",
        "borough": "Zona"
    },
    "411": {
        "id": "ZAR11",
        "name": "S. Vittorino",
        "borough": "Zona"
    },
    "412": {
        "id": "ZAR12",
        "name": "Torre Spaccata",
        "borough": "Zona"
    },
    "413": {
        "id": "ZAR13",
        "name": "Torre Angela",
        "borough": "Zona"
    },
    "414": {
        "id": "ZAR14",
        "name": "Borghesiana",
        "borough": "Zona"
    },
    "415": {
        "id": "ZAR15",
        "name": "Torre Maura",
        "borough": "Zona"
    },
    "416": {
        "id": "ZAR16",
        "name": "Torrenova",
        "borough": "Zona"
    },
    "417": {
        "id": "ZAR17",
        "name": "Torre Gaia",
        "borough": "Zona"
    },
    "418": {
        "id": "ZAR18",
        "name": "Capannelle",
        "borough": "Zona"
    },
    "419": {
        "id": "ZAR19",
        "name": "Casal Morena",
        "borough": "Zona"
    },
    "420": {
        "id": "ZAR20",
        "name": "Aeroporto di Ciampino",
        "borough": "Zona"
    },
    "421": {
        "id": "ZAR21",
        "name": "Torricola",
        "borough": "Zona"
    },
    "422": {
        "id": "ZAR22",
        "name": "Cecchignola",
        "borough": "Zona"
    },
    "423": {
        "id": "ZAR23",
        "name": "Castel di Leva",
        "borough": "Zona"
    },
    "424": {
        "id": "ZAR24",
        "name": "Fonte Ostiense",
        "borough": "Zona"
    },
    "425": {
        "id": "ZAR25",
        "name": "Vallerano",
        "borough": "Zona"
    },
    "426": {
        "id": "ZAR26",
        "name": "Castel di Decima",
        "borough": "Zona"
    },
    "427": {
        "id": "ZAR27",
        "name": "Torrino",
        "borough": "Zona"
    },
    "428": {
        "id": "ZAR28",
        "name": "Tor de' Cenci",
        "borough": "Zona"
    },
    "429": {
        "id": "ZAR29",
        "name": "Castel Porziano",
        "borough": "Zona"
    },
    "430": {
        "id": "ZAR30",
        "name": "Castel Fusano",
        "borough": "Zona"
    },
    "431": {
        "id": "ZAR31",
        "name": "Mezzocammino",
        "borough": "Zona"
    },
    "432": {
        "id": "ZAR32",
        "name": "Acilia Nord",
        "borough": "Zona"
    },
    "433": {
        "id": "ZAR33",
        "name": "Acilia Sud",
        "borough": "Zona"
    },
    "434": {
        "id": "ZAR34",
        "name": "Casal Palocco",
        "borough": "Zona"
    },
    "435": {
        "id": "ZAR35",
        "name": "Ostia Antica",
        "borough": "Zona"
    },
    "439": {
        "id": "ZAR39",
        "name": "Tor di Valle",
        "borough": "Zona"
    },
    "440": {
        "id": "ZAR40",
        "name": "Magliana Vecchia",
        "borough": "Zona"
    },
    "441": {
        "id": "ZAR41",
        "name": "Ponte Galeria",
        "borough": "Zona"
    },
    "444": {
        "id": "ZAR44",
        "name": "La Pisana",
        "borough": "Zona"
    },
    "445": {
        "id": "ZAR45",
        "name": "Castel di Guido",
        "borough": "Zona"
    },
    "448": {
        "id": "ZAR48",
        "name": "Casalotti",
        "borough": "Zona"
    },
    "449": {
        "id": "ZAR49",
        "name": "S. Maria di Galeria",
        "borough": "Zona"
    },
    "450": {
        "id": "ZAR50",
        "name": "Ottavia",
        "borough": "Zona"
    },
    "451": {
        "id": "ZAR51",
        "name": "La Storta",
        "borough": "Zona"
    },
    "452": {
        "id": "ZAR52",
        "name": "Cesano",
        "borough": "Zona"
    },
    "453": {
        "id": "ZAR53",
        "name": "Tomba di Nerone",
        "borough": "Zona"
    },
    "454": {
        "id": "ZAR54",
        "name": "La Giustiniana",
        "borough": "Zona"
    },
    "455": {
        "id": "ZAR55",
        "name": "Isola Farnese",
        "borough": "Zona"
    },
    "456": {
        "id": "ZAR56",
        "name": "Grottarossa",
        "borough": "Zona"
    },
    "457": {
        "id": "ZAR57",
        "name": "Labaro",
        "borough": "Zona"
    },
    "458": {
        "id": "ZAR58",
        "name": "Prima Porta",
        "borough": "Zona"
    },
    "459": {
        "id": "ZAR59",
        "name": "Polline Martignano",
        "borough": "Zona"
    }
}


def get_json(url):
    return json.load(urllib.request.urlopen(url, timeout=90))


def fetch_attributes():
    q = urllib.parse.urlencode({
        "where": "PRO_COM=58091", "outFields": "*", "returnGeometry": "false",
        "f": "geojson", "resultRecordCount": "2000",
    })
    return get_json(f"{BASE}/22/query?{q}")["features"]


def export_svg(oid, bbox, size):
    p = {
        "bbox": bbox, "bboxSR": "4326", "imageSR": "4326", "size": size,
        "format": "svg", "layers": "show:22",
        "layerDefs": json.dumps({"22": f"OBJECTID={oid}"}),
        "transparent": "true", "f": "json",
    }
    for attempt in range(4):
        try:
            r = get_json(f"{BASE}/export?{urllib.parse.urlencode(p)}")
            svg = urllib.request.urlopen(r["href"], timeout=90).read().decode()
            return r, re.findall(r'<path d="([^"]+)"', svg)
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2)


def path_points(meta, paths):
    pts = []
    for p in paths:
        nums = [float(x) for x in re.findall(r"-?\d+\.?\d*(?:e-?\d+)?", p)]
        for x, y in zip(nums[::2], nums[1::2]):
            X = x + 0.375 * meta["width"]
            Y = -y + 0.375 * meta["height"]
            e = meta["extent"]
            lon = e["xmin"] + X / (0.75 * meta["width"]) * (e["xmax"] - e["xmin"])
            lat = e["ymax"] - Y / (0.75 * meta["height"]) * (e["ymax"] - e["ymin"])
            pts.append((lon, lat))
    return pts


def fetch_geometry(feature):
    oid = feature["properties"]["OBJECTID"]
    # Pass 1: whole-Rome frame to locate the unit; pass 2: tight frame.
    meta, paths = export_svg(oid, "12.2,41.6,12.9,42.2", "4000,3429")
    pts = path_points(meta, paths)
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    padx, pady = max((x1 - x0) * 0.15, 0.002), max((y1 - y0) * 0.15, 0.002)
    w = 4000
    h = max(400, min(4000, int(4000 * (y1 - y0 + 2 * pady) / (x1 - x0 + 2 * padx))))
    if h == 4000:
        w = max(400, int(4000 * (x1 - x0 + 2 * padx) / (y1 - y0 + 2 * pady)))
    meta, paths = export_svg(
        oid, f"{x0-padx},{y0-pady},{x1+padx},{y1+pady}", f"{w},{h}")
    rings = []
    for p in paths:
        for sub in re.split(r"(?=[MZ])", p):
            nums = [float(x) for x in re.findall(r"-?\d+\.?\d*(?:e-?\d+)?", sub)]
            ring = []
            for x, y in zip(nums[::2], nums[1::2]):
                X = x + 0.375 * meta["width"]
                Y = -y + 0.375 * meta["height"]
                e = meta["extent"]
                ring.append((
                    e["xmin"] + X / (0.75 * meta["width"]) * (e["xmax"] - e["xmin"]),
                    e["ymax"] - Y / (0.75 * meta["height"]) * (e["ymax"] - e["ymin"]),
                ))
            if len(ring) >= 3:
                rings.append(ring)
    geom = None
    for ring in rings:  # even-odd: holes subtract, parts add
        pg = Polygon(ring)
        if not pg.is_valid:
            pg = make_valid(pg)
        geom = pg if geom is None else geom.symmetric_difference(pg)
    code = int(feature["properties"]["AREA_SUBCOM2"].split()[-1])
    return code, set_precision(geom, grid_size=1e-6, mode="valid_output")


def poly_only(g):
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return g
    parts = [x for x in getattr(g, "geoms", [])
             if x.geom_type in ("Polygon", "MultiPolygon")]
    return unary_union(parts) if parts else Polygon()


def planarize(geoms, props):
    for _ in range(8):
        tree = STRtree(geoms)
        pairs = []
        for i, g in enumerate(geoms):
            for j in tree.query(g):
                if j > i and g.intersection(geoms[j]).area > 0:
                    pairs.append((g.intersection(geoms[j]).area, i, j))
        if not pairs:
            return geoms
        for _, i, j in sorted(pairs, reverse=True):
            inter = geoms[i].intersection(geoms[j])
            if inter.area == 0:
                continue
            v = i if geoms[i].area > geoms[j].area else j
            geoms[v] = poly_only(set_precision(
                make_valid(geoms[v].difference(inter)),
                grid_size=1e-6, mode="valid_output"))
    raise RuntimeError("overlaps remain")


def main():
    attrs = fetch_attributes()
    with concurrent.futures.ThreadPoolExecutor(8) as ex:
        fetched = dict(ex.map(fetch_geometry, attrs))
    codes = sorted(PROPS, key=lambda c: list(PROPS).index(c))
    props = [PROPS[c] for c in codes]
    geoms = planarize([poly_only(fetched[int(c)]) for c in codes], props)
    simp = [poly_only(set_precision(g, grid_size=1e-6, mode="valid_output"))
            for g in coverage_simplify(geoms, tolerance=1e-4)]
    simp = planarize([shape(mapping(g)) for g in simp], props)
    features = []
    for p, g in zip(props, simp):
        m = mapping(g)
        geom = {"type": m["type"], "coordinates": m["coordinates"]}
        if geom["type"] == "MultiPolygon" and len(geom["coordinates"]) == 1:
            geom = {"type": "Polygon", "coordinates": geom["coordinates"][0]}
        features.append({"type": "Feature", "properties": p, "geometry": geom})
    out = pathlib.Path("src/data/rome.json")
    out.write_text(json.dumps(
        {"type": "FeatureCollection", "features": features},
        ensure_ascii=False, separators=(",", ":")))
    print("features", len(features), "bytes", out.stat().st_size)


if __name__ == "__main__":
    main()
