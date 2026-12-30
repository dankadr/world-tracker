#!/usr/bin/env python3
"""Rebuild src/data/rome.json from the official Istat ASC_21 archive.

Source (official downloadable spatial archive, not a live map service):
  Istat, Basi territoriali 2021 - Aree subcomunali (ASC) II livello,
  file ASC_21.zip, layer ASC_Liv_2_2021, Comune di Roma (PRO_COM=58091).
  Download page: https://www.istat.it/notizia/basi-territoriali-e-variabili-censuarie/
  Archive: https://www.istat.it/wp-content/uploads/2025/04/ASC_21.zip
  Pinned SHA-256 (verified before use, fail closed on mismatch):
    7c3dfbaab24940b996978ecb237d820ae1da6cfa6b9c05f5d1d40db4170e47b9

Licence / attribution: Istat open-data terms
(https://www.istat.it/dati/open-data/) release data published on the Istat
website under Creative Commons 4.0 (CC BY 4.0): reproduce, distribute,
transmit and adapt, including commercially, provided the source is cited.
Attribution: "Istat, Basi territoriali 2021 - Aree subcomunali (ASC) II
livello" (README Data Attribution + in-app Rome panel). Changes made here:
filtered to Roma, reprojected EPSG:32632 -> WGS84, topology-preserving
coverage simplification, ids/names mapped to the tracker scheme.

Metadata verified from the archive itself: ASC_Liv_2_2021.prj declares
WGS_1984_UTM_Zone_32N (EPSG:32632, central meridian 9E); the script refuses
to run if that changes. Roma has 115 ASC level-2 units (22 Rione +
35 Quartiere + 6 Suburbio + 52 Zona); toponymic zone 443 Maccarese Nord is
not in the Istat 2021 layer, so id ZAR43a does not exist.

Requires: shapely. Run from the repo root:
  python3 scripts/build-rome-istat.py [--archive path/to/ASC_21.zip]
Without --archive the pinned archive is downloaded and hash-verified.
"""
import argparse
import hashlib
import io
import json
import math
import pathlib
import struct
import urllib.request
import zipfile

from shapely import coverage_simplify, make_valid, set_precision
from shapely.geometry import Polygon, mapping, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

ARCHIVE_URL = "https://www.istat.it/wp-content/uploads/2025/04/ASC_21.zip"
ARCHIVE_SHA256 = "7c3dfbaab24940b996978ecb237d820ae1da6cfa6b9c05f5d1d40db4170e47b9"
LAYER = "ASC_Liv_2_2021"
PRO_COM_ROMA = 58091
SIMPLIFY_TOL_DEG = 1e-4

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


def load_archive(path):
    if path:
        data = pathlib.Path(path).read_bytes()
    else:
        req = urllib.request.Request(ARCHIVE_URL, headers={"User-Agent": "world-tracker build-rome-istat"})
        data = urllib.request.urlopen(req, timeout=300).read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != ARCHIVE_SHA256:
        raise SystemExit(
            f"ASC_21.zip SHA-256 mismatch: got {digest}, pinned {ARCHIVE_SHA256}. "
            "Refusing to build from an unverified archive; re-pin deliberately "
            "only after checking the new archive on the Istat download page.")
    return zipfile.ZipFile(io.BytesIO(data))


def verify_prj(zf):
    prj = zf.read(f"{LAYER}.prj").decode("utf-8", "replace")
    for token in ("WGS_1984_UTM_Zone_32N", '"Central_Meridian",9.0',
                  '"False_Easting",500000.0', '"Scale_Factor",0.9996'):
        if token not in prj:
            raise SystemExit(f"Unexpected .prj (expected EPSG:32632): missing {token!r}")
    return prj


def parse_dbf(data):
    n_records, header_len, record_len = struct.unpack_from("<IHH", data, 4)
    fields = []
    offset = 32
    while data[offset] != 0x0D:
        name = data[offset:offset + 11].split(b"\x00")[0].decode("ascii")
        fields.append((name, data[offset + 16]))
        offset += 32
    rows = []
    for i in range(n_records):
        start = header_len + i * record_len
        record = data[start:start + record_len]
        if record[0:1] == b"*":  # deleted
            rows.append(None)
            continue
        row, pos = {}, 1
        for name, length in fields:
            raw = record[pos:pos + length]
            pos += length
            try:
                row[name] = raw.decode("utf-8").strip()
            except UnicodeDecodeError:
                row[name] = raw.decode("cp1252").strip()
        rows.append(row)
    return rows


def parse_shp_polygons(data):
    """Return one list-of-rings (projected coords) per record, in DBF order."""
    shape_type = struct.unpack_from("<i", data, 32)[0]
    if shape_type != 5:
        raise SystemExit(f"Expected polygon shapefile (type 5), got {shape_type}")
    records, offset = [], 100
    while offset < len(data):
        _rec_no, content_words = struct.unpack_from(">ii", data, offset)
        content = data[offset + 8: offset + 8 + content_words * 2]
        offset += 8 + content_words * 2
        rec_type = struct.unpack_from("<i", content, 0)[0]
        if rec_type == 0:
            records.append([])
            continue
        if rec_type != 5:
            raise SystemExit(f"Unexpected record shape type {rec_type}")
        num_parts, num_points = struct.unpack_from("<ii", content, 36)
        parts = struct.unpack_from(f"<{num_parts}i", content, 44)
        pts_at = 44 + 4 * num_parts
        points = [struct.unpack_from("<dd", content, pts_at + 16 * i)
                  for i in range(num_points)]
        rings = []
        for i, start in enumerate(parts):
            end = parts[i + 1] if i + 1 < num_parts else num_points
            rings.append(points[start:end])
        records.append(rings)
    return records


# --- EPSG:32632 (WGS84 / UTM zone 32N) inverse transverse Mercator, Snyder ---
_A, _F, _K0, _LON0, _FE = 6378137.0, 1 / 298.257223563, 0.9996, math.radians(9.0), 500000.0
_E2 = _F * (2 - _F)
_EP2 = _E2 / (1 - _E2)


def utm32n_to_lonlat(x, y):
    m = y / _K0
    mu = m / (_A * (1 - _E2 / 4 - 3 * _E2 ** 2 / 64 - 5 * _E2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - _E2)) / (1 + math.sqrt(1 - _E2))
    fp = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
          + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * math.sin(6 * mu)
          + (1097 * e1 ** 4 / 512) * math.sin(8 * mu))
    sin_fp, cos_fp, tan_fp = math.sin(fp), math.cos(fp), math.tan(fp)
    n1 = _A / math.sqrt(1 - _E2 * sin_fp ** 2)
    r1 = _A * (1 - _E2) / (1 - _E2 * sin_fp ** 2) ** 1.5
    t1, c1 = tan_fp ** 2, _EP2 * cos_fp ** 2
    d = (x - _FE) / (n1 * _K0)
    lat = fp - (n1 * tan_fp / r1) * (
        d ** 2 / 2
        - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * _EP2) * d ** 4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * _EP2 - 3 * c1 ** 2) * d ** 6 / 720)
    lon = _LON0 + (d - (1 + 2 * t1 + c1) * d ** 3 / 6
                   + (5 - 2 * c1 + 28 * t1 - 8 * c1 ** 2 + 8 * _EP2
                      + 24 * t1 ** 2) * d ** 5 / 120) / cos_fp
    return math.degrees(lon), math.degrees(lat)


def rings_to_geom(rings):
    """Even-odd ring assembly: holes subtract, disjoint parts add."""
    geom = None
    for ring in rings:
        pg = Polygon([utm32n_to_lonlat(x, y) for x, y in ring])
        if not pg.is_valid:
            pg = make_valid(pg)
        geom = pg if geom is None else geom.symmetric_difference(pg)
    return poly_only(geom)


def poly_only(g):
    if g is None or g.is_empty:
        return Polygon()
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return g
    parts = [x for x in getattr(g, "geoms", [])
             if x.geom_type in ("Polygon", "MultiPolygon")]
    return unary_union(parts) if parts else Polygon()


def planarize(geoms):
    for _ in range(8):
        tree = STRtree(geoms)
        pairs = []
        for i, g in enumerate(geoms):
            for j in tree.query(g):
                if j > i:
                    area = g.intersection(geoms[j]).area
                    if area > 0:
                        pairs.append((area, i, j))
        if not pairs:
            return geoms
        for _, i, j in sorted(pairs, reverse=True):
            inter = geoms[i].intersection(geoms[j])
            if inter.area == 0:
                continue
            victim = i if geoms[i].area > geoms[j].area else j
            geoms[victim] = poly_only(set_precision(
                make_valid(geoms[victim].difference(inter)),
                grid_size=1e-6, mode="valid_output"))
    raise RuntimeError("overlaps remain after planarization")


def round_coords(obj):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(float(obj[0]), 6), round(float(obj[1]), 6)]
        return [round_coords(o) for o in obj]
    return obj


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive", help="local ASC_21.zip (hash still verified)")
    ap.add_argument("--output", default="src/data/rome.json")
    args = ap.parse_args()

    zf = load_archive(args.archive)
    verify_prj(zf)
    rows = parse_dbf(zf.read(f"{LAYER}.dbf"))
    shapes = parse_shp_polygons(zf.read(f"{LAYER}.shp"))
    if len(rows) != len(shapes):
        raise SystemExit(f"DBF/SHP record mismatch: {len(rows)} vs {len(shapes)}")

    by_code = {}
    for row, rings in zip(rows, shapes):
        if row is None or int(row["PRO_COM"]) != PRO_COM_ROMA:
            continue
        code = str(int(row["COD_ASC2"]))
        if code in by_code:
            raise SystemExit(f"duplicate ASC code {code} for Roma")
        by_code[code] = (row, rings)
    if set(by_code) != set(PROPS):
        raise SystemExit(
            f"Roma ASC codes changed: extra={sorted(set(by_code) - set(PROPS))} "
            f"missing={sorted(set(PROPS) - set(by_code))}")

    codes = list(PROPS)  # tracker order, unchanged
    props, geoms, source_area_km2 = [], [], 0.0
    for code in codes:
        row, rings = by_code[code]
        prop = PROPS[code]
        if row["TIPO_ASC2"] != "Zona Toponomastica":
            raise SystemExit(f"{code}: unexpected TIPO_ASC2 {row['TIPO_ASC2']!r}")
        if not row["DEN_ASC2"].startswith(prop["borough"] + " "):
            raise SystemExit(f"{code}: DEN_ASC2 {row['DEN_ASC2']!r} != {prop['borough']}")
        # Source area in projected metres, before any simplification.
        src = None
        for ring in rings:
            pg = Polygon(ring)
            if not pg.is_valid:
                pg = make_valid(pg)
            src = pg if src is None else src.symmetric_difference(pg)
        source_area_km2 += poly_only(src).area / 1e6
        props.append(prop)
        geoms.append(set_precision(rings_to_geom(rings),
                                   grid_size=1e-6, mode="valid_output"))

    geoms = planarize(geoms)
    simp = [poly_only(set_precision(g, grid_size=1e-6, mode="valid_output"))
            for g in coverage_simplify(geoms, tolerance=SIMPLIFY_TOL_DEG)]
    simp = planarize([shape(mapping(g)) for g in simp])

    features, points, components = [], 0, 0
    for prop, geom in zip(props, simp):
        if geom.is_empty or not geom.is_valid:
            raise SystemExit(f"{prop['id']}: empty/invalid output geometry")
        components += len(geom.geoms) if geom.geom_type == "MultiPolygon" else 1
        m = mapping(geom)
        geometry = {"type": m["type"], "coordinates": round_coords(m["coordinates"])}
        if geometry["type"] == "MultiPolygon" and len(geometry["coordinates"]) == 1:
            geometry = {"type": "Polygon", "coordinates": geometry["coordinates"][0]}
        points += sum(len(ring) for poly in
                      (geometry["coordinates"] if geometry["type"] == "MultiPolygon"
                       else [geometry["coordinates"]]) for ring in poly)
        features.append({"type": "Feature", "properties": prop, "geometry": geometry})

    out = pathlib.Path(args.output)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": features},
                              ensure_ascii=False, separators=(",", ":")))
    bounds = unary_union(simp).bounds
    print(f"archive sha256 verified: {ARCHIVE_SHA256}")
    print(f"features {len(features)} components {components} points {points} "
          f"bytes {out.stat().st_size}")
    print(f"source area (EPSG:32632, pre-simplification): {source_area_km2:.2f} km2")
    print(f"bounds lon {bounds[0]:.4f}..{bounds[2]:.4f} lat {bounds[1]:.4f}..{bounds[3]:.4f}")


if __name__ == "__main__":
    main()
