# Reproduce the polygon audit

Run from the repository root at the audit commit. This lab only writes generated data under `.cache/341` and evidence under `docs/geometry-341`. It never runs the production data generators. Source files are deliberately excluded from Git. See [the report](../../docs/geometry-341/README.md) for interpretation.

Use Node 22+ with npm, Python 3.9–3.12, curl and installed stable Chrome. The recorded run used Node 26.15.1 and Python 3.9.6 on macOS. The lab's npm dependencies are isolated from the app.

```sh
npm ci
npm ci --prefix scripts/geometry-audit --ignore-scripts
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/geometry-audit/requirements.txt
.venv/bin/python scripts/geometry-audit/prepare.py
node scripts/geometry-audit/encode.cjs
.venv/bin/python scripts/geometry-audit/check.py
node --test scripts/geometry-audit/test.cjs
npm run build
node scripts/geometry-audit/bench.cjs
node scripts/geometry-audit/photos.cjs
.venv/bin/python scripts/geometry-audit/tables.py
npm test
git diff --exit-code -- src/data src/config
```

- Preparation downloads public inputs once and verifies SHA-256 on each run. If a provider changes the response, the run stops. Check the vintage, source license, mapping and exclusions before changing a pin. Never bypass TLS checks. The NYC endpoint is live and its historical response may eventually need an archived copy.
- No hand editing is needed. To update one photo pass its slug, for example `node scripts/geometry-audit/photos.cjs nagasaki`. Live tiles may change. Both panels share the same tile responses. Only the photos stage uses the tile provider.
- The benchmark serves an explicit file list on a temporary loopback port and uses fresh Chrome contexts. Close other workloads for comparative runs. Check for three runs in each cell. The tables stage checks the counts. Timings, heap and live tiles vary.
- The tests intentionally pin the current sample and the three failures of the coarse world experiment. New sources or different simplification thresholds require fresh review. Passing tests do not clear territory review.
- The report narrative is specific to the recorded run. Reconcile it with any new results before publishing. No laboratory output is an application data file.
