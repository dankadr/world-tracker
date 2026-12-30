# Coastline detail in World Tracker

[Issue 341](https://github.com/dankadr/world-tracker/issues/341) · [Audit](https://github.com/dankadr/world-tracker/tree/c4bd7dc/docs/geometry-341) · [Source comparison and three conflicts](https://github.com/dankadr/world-tracker/tree/c4bd7dc/docs/geometry-341/ultra) · [30 integrated trials](trials.json)

**First rollout on a review branch.** The slowest of 15 cold mobile simulations was **454 ms** against the 600 ms limit. No physical phone was used. Mike and Sulley review the changes before Dan decides whether to merge. The existing map stays on screen during loading and on failure.

## Same markings and camera

These are 524 × 332 CSS pixel crops from the running application. Both halves use the same Streets tiles and the same Leaflet feature. Nagasaki is a shared visit to prefecture 42. Australia is a guest visit on the world map.

| Base | With detail |
|---|---|
| ![Nagasaki Harbor at zoom 14, base](port-before.jpg) | ![Nagasaki Harbor with water between piers](port-after.jpg) |
| ![Kujūkushima at zoom 12, base](islands-before.jpg) | ![Kujūkushima with detailed channels](islands-after.jpg) |
| ![Ōmura Bay at zoom 10, base](bay-before.jpg) | ![Ōmura Bay with inland border retained](bay-after.jpg) |
| ![Western Nagasaki at zoom 10, base](strait-before.jpg) | ![Western Nagasaki with three groups visible](strait-after.jpg) |
| ![Sydney at world zoom 8, base](australia-before.jpg) | ![Sydney with original Natural Earth vertices](australia-after.jpg) |

The harbor gains visible water between piers. Some islands remain unmarked, especially west of Sasebo. The straight inland segments around Saga are intentional. The world improvement is smaller at Sydney and Natural Earth still misses harbor detail at this scale. Neither source guarantees pixel alignment with Esri.

## Coverage and assignment checks

- **Japan tracker, zoom 10 and above.** Nagasaki goes from 590 positions in 12 polygons to 184,429 positions in 2,161 polygons across five independently loadable groups. We dissolve the official 2026 municipalities, transform JGD2011 to WGS84, match each existing part to a unique source polygon by overlap, and use only the seaward arc on the mainland. The inland chain is preserved vertex for vertex. Coastal simplification uses 0.000018° followed by microdegree rounding. This is a processing tolerance, not a survey accuracy claim.
- The generation check rejects a changed footprint intersecting any other prefecture, including Saga. Existing overlap stays intact. New disconnected fragments must lie wholly within an existing Nagasaki polygon. **7,032 of 9,193 source parts remain excluded** under these rules. The raw Saga/Fukuoka, Saga/Nagasaki and Nagasaki/Saga conflicts from the pilot remain open. No ownership decision has been taken for them.
- **World tracker, zoom 6–9.** Australia, The Bahamas, Cabo Verde, Cuba, Iceland, Japan, Madagascar, Malta, New Zealand, the Philippines, Sri Lanka and Trinidad and Tobago recover the original Natural Earth coastline vertices, from 14,911 to 43,187 positions total. Each country retains the same parts and every base vertex in order. The generator checks names, IDs and separation from neighbors. The world pane fades out at zoom 10. Games keep their existing geometry.
- Each replacement updates the existing Leaflet polygon, including its click surface. Base data, names, IDs, special boundary decisions, saved visits and automatic city-to-region lookup stay unchanged. Near a corrected shore that lookup can still reflect the coarse geometry. No migration is required.
- All 17 files contain whole exterior rings. No tile edges split a polygon. The generator rejects holes in the encoded shapes, invalid geometries, changed source hashes or overlapping groups. Tests exercise all 32 partial combinations in Nagasaki. Existing map files remain the fallback.

## Loading and motion

| Camera | Mobile body bytes | Mobile median | Mobile max | Desktop median | Mobile pan FPS, base → detail |
|---|---:|---:|---:|---:|---:|
| Nagasaki Harbor z14 | 171,036 | 241 ms | 241 ms | 32 ms | 60 → 60 |
| Kujūkushima z12 | 171,036 | 237 ms | 243 ms | 37 ms | 60 → 60 |
| Ōmura Bay z10 | 210,935 | 275 ms | 275 ms | 67 ms | 60 → 60 |
| Western Nagasaki z10 | 387,939 | 452 ms | 454 ms | 66 ms | 60 → 58 |
| Sydney z8 | 70,539 | 166 ms | 168 ms | 35 ms | 60 → 60 |

Chrome 159.0.8154.113 on Apple M4, desktop 1366 × 768 and **emulated Pixel 5**, 4× CPU slowdown, 80 ms latency, 12 Mbps down and 3 Mbps up. Three fresh contexts per camera and profile. A test-only Vite transform exposes the Leaflet camera and lets the harness hold requests for the base measurement. Time runs from the move-end trigger through all requested groups and two animation frames, including SVG updates. App startup and external tiles are excluded. Service workers are blocked for cold timing. The test rejects any simulated mobile trial above 600 ms. This is a sample across five cameras, not a device-wide guarantee.

Pan uses 30 steps of four pixels each with one frame per step. A separate emulated offline run alternated z13 and z14 six times at the harbor. Median time to two frames was 32 ms on the base and 39.5 ms with cached detail. These are unanimated zoom steps. Sustained touch gestures and real-world network contention remain untested.

The production entry bundle grew from 6,301.72 to 6,303.34 kB gzip against 423f702. The 17 optional binaries total 806,397 bytes before any HTTP compression. None are precached. Content-hashed URLs use the existing immutable assets policy. The service worker caches up to 64 requested files. The offline test verified an uncached area retained the base, a cached harbor regained detail, and the shared visit and source attribution remained visible.

## Further rollout

| Maps | Next source and review step |
|---|---|
| Remaining world coastlines, Japan and other island regions | Match existing parts to the original source, then evaluate official hydrographic or administrative coasts. Review unassigned fragments before adding them. |
| Norway, Canada, Philippines, New Zealand, Greece, Australia and UK | Prioritize complex coastlines. Check licenses, input vintage, province or region IDs and any offshore exclusions before selecting a source per tracker. |
| Switzerland, US, Brazil, France, Germany, Italy, Spain, Mexico, India and Argentina | Compare national boundary releases and the current source. Shared land and river arcs need joint processing and coverage checks on both sides. |
| New York City, Tel Aviv and US parks | Compare municipal or park boundaries against the existing borough, neighborhood and park rules. Check holes, enclaves and overlaps before supporting additional ring types. |
| Capitals and other point layers | Preserve existing points. No coastline geometry is applicable. |

Each further batch needs a compatible source, explicit review of ownership differences, the same-camera comparison, marking checks and a cold mobile simulation under the agreed cap. Keep the existing map wherever these checks cannot be met.

## Reproduce

Run from the repository root with Python 3.12, curl, Node 22+ and Chrome. The two source downloads are hash-checked. The normal application build uses committed assets and needs no GIS tools.

```sh
npm ci
python3.12 -m venv .cache/341/ultra-venv
py=.cache/341/ultra-venv/bin/python
"$py" -m pip install -r scripts/coastlines/requirements.txt
"$py" scripts/coastlines/generate.py
git diff --exit-code -- public/assets/coastlines src/data/coastlines.json
npm test
npm run build
node scripts/coastlines/benchmark.cjs
node scripts/coastlines/benchmark.cjs --reuse --offline
node scripts/coastlines/benchmark.cjs --reuse --photos
```

The benchmark writes trials and photos here. Rebuild the test app after code changes. Photos need online Esri Streets imagery. Timings and basemap imagery can change.

**Credits**
Adapted from the Japan Ministry of Land, Infrastructure, Transport and Tourism, [National Land Numerical Information, Administrative Areas, 1 January 2026](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes include dissolving, coordinate transformation, shoreline selection, simplification and encoding. World coastlines from [Natural Earth 1:10m v5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2), public domain. Streets imagery by Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, © OpenStreetMap contributors and the GIS User Community.
