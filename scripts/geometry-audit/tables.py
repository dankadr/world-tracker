"""Create the tracked data appendix. Review the narrative separately when rerunning."""

from pathlib import Path
from statistics import median
import json

cache = Path(".cache/341")
out = Path("docs/geometry-341")
out.mkdir(parents=True, exist_ok=True)
lines = [
    "# Measurement appendix",
    "",
    "See [method, controls and interpretation](README.md) before comparing times.",
    "",
]


def load(name):
    return json.loads((cache / f"{name}.json").read_text())


def table(title, caption, fields, rows):
    lines.extend(
        [
            "## " + title,
            "",
            caption,
            "",
            " | ".join(fields.split()),
            " | ".join(["---"] * len(fields.split())),
        ]
    )
    for row in rows:
        lines.append(" | ".join(map(str, row)))
    lines.append("")


def run():
    inv, checks, bench, sizes = map(load, ["inventory", "checks", "bench", "sizes"])
    rows = []
    for key, item in inv.items():
        p = item["polygon"]
        rows.append(
            [
                key,
                item["feature"]["count"],
                len(checks["baseline"][key]),
                *[
                    p[k]
                    for k in [
                        "count",
                        "total",
                        "min",
                        "mean",
                        "p50",
                        "p95",
                        "p99",
                        "max",
                    ]
                ],
                item["raw"],
                item["gzip"],
                item["br"],
            ]
        )
    table(
        "Current data",
        "Counts include closing points and holes. Distributions use polygon parts. Sizes are bytes per file.",
        "Layer Features Invalid Parts Points Min Mean p50 p95 p99 Max Raw gzip Br",
        rows,
    )
    rows = []
    for key, variants in sizes.items():
        for name, item in variants.items():
            variant = name if name in ["current", "maximum"] else name + "-roundtrip"
            diag = checks["pilot"][key][variant]
            rows.append(
                [
                    key,
                    name,
                    item["threshold"],
                    item["points"],
                    item["geo"]["br"] if not item["threshold"] else "–",
                    *item["topo"].values(),
                    len(diag["invalid"]),
                    len(diag["overlap"]),
                    diag["voids"],
                ]
            )
    table(
        "Encoding and validity",
        "Only the six world samples, 47 prefectures, 24 provinces and one neighborhood. Bytes per collection. Geo uses compact input. Topo uses quantized deltas. Validity uses the actual comparison geometry, raw for current and maximum, decoded for others. VW uses the square of the listed tolerance.",
        "Layer Method Degrees Points Geo-Br Topo-raw Topo-gzip Topo-Br Invalid Overlap-pairs Voids",
        rows,
    )
    rows = []
    for name, d in checks["views"].items():

        def triple(key):
            return " / ".join(map(str, d.get(key, ["–"])))

        rows.append(
            [
                name,
                d["samples"],
                triple("current"),
                triple("optimized-roundtrip"),
                triple("vw-roundtrip"),
                triple("overview-roundtrip"),
            ]
        )
    table(
        "Reference distances",
        "Web Mercator CSS px, median / p95 / max. Last Nagasaki row uses the independent OSM-derived reference. All other rows use unsimplified inputs.",
        "View Vertices Current Optimized VW Overview",
        rows,
    )
    for profile in ["desktop", "emulated"]:
        data = bench[profile]
        assert len(data["app"]) == 3 and len(data["files"]) == len(inv)
        rows = []
        for f in data["files"]:
            rows.append(
                [
                    f["file"],
                    *[round(f[k], 1) for k in ["load", "parse", "create", "ready"]],
                    round(f["heap"] / 1e6, 1),
                ]
            )
        table(
            profile.title() + " standalone loads",
            "Single cold SVG run per layer. Milliseconds and JS heap snapshot in decimal MB.",
            "File Fetch Parse Create Ready Heap",
            rows,
        )
        rows = []
        for name in [
            "current",
            "maximum",
            "optimized-topo",
            "overview-topo",
            "world.json",
            "usa.json",
        ]:
            for canvas in [False, True]:
                runs = [
                    t
                    for t in data["trials"]
                    if t["cold"]["file"] == name and t["canvas"] == canvas
                ]
                assert len(runs) == 3

                def med(k, mode="cold"):
                    return round(median(t[mode][k] for t in runs), 1)

                extra = (
                    round(median(t["cold"]["detail"]["ready"] for t in runs), 1)
                    if name == "overview-topo"
                    else "–"
                )
                rows.append(
                    [
                        name,
                        "Canvas" if canvas else "SVG",
                        *[
                            med(k)
                            for k in ["load", "parse", "decode", "create", "ready"]
                        ],
                        med("ready", "warm"),
                        extra,
                        round(med("heap") / 1e6, 1),
                        med("fps"),
                        med("p95"),
                    ]
                )
        table(
            profile.title() + " rendering",
            "Median of three runs per row. Times in ms. Cold and warm refer to initial layer readiness. Extra is the separate detail swap. Heap is the cold JS heap in MB. FPS and p95 frame time are measured after the swap.",
            "Sample Renderer Fetch Parse Decode Create Cold Warm Extra Heap FPS p95-ms",
            rows,
        )
    (out / "measurements.md").write_text("\n".join(lines))
    for name in ["inventory", "sources", "checks", "bench", "sizes", "nag-sizes"]:
        data = load(name)
        (out / (name + ".json")).write_text(json.dumps(data, indent=2) + "\n")


if __name__ == "__main__":
    run()
