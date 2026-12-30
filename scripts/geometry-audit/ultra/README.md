# Reproduce the high-detail experiment

Run from the repository root with Node 22+, Chrome, Python 3.12 and curl. The commands below use uv. They need the same isolated npm packages as [the first pilot](../README.md). If its cached files already exist, you can skip prepare.py and encode.cjs.

```sh
npm ci
npm ci --prefix scripts/geometry-audit --ignore-scripts
lab=scripts/geometry-audit/ultra
uv venv --python 3.12 .cache/341/ultra-venv
py=.cache/341/ultra-venv/bin/python
uv pip install --python "$py" -r "$lab/requirements.txt"
"$py" scripts/geometry-audit/prepare.py
node scripts/geometry-audit/encode.cjs
"$py" "$lab/build.py"
"$py" "$lab/verify.py"
node "$lab/browser.cjs"
node "$lab/report.cjs" --test
git diff --exit-code -- src public package.json package-lock.json
```

- The builder verifies pinned inputs, dissolves municipalities and generates two bounded tile sets. It rejects invalid coverage, unexpected holes, part loss and broken encoding. The verifier independently checks all seam intervals in both sets and probes intersections with existing Japan IDs.
- Chrome uses a loopback-only file allowlist. Only the screenshot stage needs online Streets imagery. Use the optional argument `bench` or `photos` to run just one stage after both have run. The first pilot is the fallback when the initial tile set fails. The benchmark fails on missing tiles during pan. This is a fixed-view display test without editing or a production tile service.
- Results go to [the report directory](../../../docs/geometry-341/ultra/README.md). The offline Hebrew slider is generated at `.cache/341/ultra/World-Tracker-Ultra.html`. It uses the four screenshot pairs, with metrics from that run. The test exercises its view buttons, image loading, layout, slider endpoints and pointer input at widths 390 and 1366.
- No production maps are written. Updated imagery and timings may differ. Review the written findings manually after a new run. The pilot has known assignment conflicts and is unsuitable as a drop-in data source.
