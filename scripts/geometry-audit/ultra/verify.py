"""Independent seam checks on serialized tiles plus ownership probes against production."""

import json
from collections import defaultdict
from pathlib import Path

from build import (
    WORLD,
    pins,
    official,
    out,
    project,
    projected,
    require,
    s,
    np,
    views,
    tile_paths,
    witness,
    write,
)


def seams():
    # Each clip must cover exactly the same intervals on the two sides of a seam.
    edges = {}
    for method in ["lean", "full"]:
        for z, x, y in sorted({key for v in views for key in tile_paths(v)}):
            tile = json.loads((out / f"{method}-{z}-{x}-{y}.json").read_text())
            side = WORLD // (2 ** (z - 1))
            intervals = defaultdict(list)
            for code, rings in tile.items():
                require(code in pins, "Unmapped feature")
                for ring in rings:
                    points = np.cumsum(np.reshape(ring, (-1, 2)), axis=0)
                    require(0 <= points.min() and points.max() <= side, "Tile overflow")
                    for i in (0, 1):
                        for end in (0, side):
                            on = points[:, i] == end
                            for n in np.flatnonzero(on & np.roll(on, 1)):
                                pair = sorted(
                                    [int(points[n - 1, 1 - i]), int(points[n, 1 - i])]
                                )
                                intervals[(i, end, code)].append(pair)
            edges[method, z, x, y] = intervals

    def merged(segments):
        result = []
        for a, b in sorted(segments):
            if result and result[-1][1] == a:
                result[-1][1] = b
            else:
                result.append([a, b])
        return result

    count = 0
    for (method, z, x, y), tile in edges.items():
        for i, neighbor in enumerate([(x + 1, y), (x, y + 1)]):
            right = edges.get((method, z, *neighbor))
            if right is None:
                continue
            for code in pins:
                old = merged(tile[(i, WORLD // (2 ** (z - 1)), code)])
                new = merged(right[(i, 0, code)])
                require(old == new, f"Broken seam {method} {z}/{x}/{y}, {code}")
            count += 1
    return dict(tiles=len(edges), seams=count)


def transfers():
    features = json.loads(Path("src/data/japan.json").read_text())["features"]
    ids = [f["properties"]["id"] for f in features]
    require(len(set(ids)) == len(ids) == 47, "Unexpected Japan key set")
    require(
        {
            f["properties"]["id"]: f["properties"]["name"]
            for f in features
            if f["properties"]["id"] in pins
        }
        == {"41": "Saga", "42": "Nagasaki"},
        "Unexpected names",
    )
    result = {}
    for code in pins:
        target = projected(official(code), project)
        rows = []
        for f in features:
            old = f["properties"]["id"]
            if old == code:
                continue
            other = projected(s.geometry.shape(f["geometry"]))
            if not s.box(*other.bounds).intersects(s.box(*target.bounds)):
                continue
            overlap = target.intersection(s.make_valid(other))
            if overlap.area > 0:
                rows.append(
                    dict(
                        productionId=old,
                        productionName=f["properties"]["name"],
                        shareOfNewPct=round(overlap.area / target.area * 100, 7),
                        probeLonLat=witness(overlap),
                    )
                )
        result[code] = rows
    return result


if __name__ == "__main__":
    result = {**seams(), "otherProductionIDs": transfers()}
    print(json.dumps(result, indent=2))
    write("verification.json", result)
