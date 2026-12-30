# Marking polygon audit · #341

30 December 2026 · Baseline [eac0588](https://github.com/dankadr/world-tracker/commit/eac05881776816884177be3c382ffaaba9b43cd1) · [Measurements](measurements.md) · [Reproduction](../../scripts/geometry-audit/README.md) · [Issue](https://github.com/dankadr/world-tracker/issues/341)

**Recommendation for Dan** — Start with shared borders and a single detailed TopoJSON download when a tracker opens. Keep Leaflet SVG for now. Japan's optimized sample doubled the points, removed 65 overlapping pairs and cost 21.7 ms more on a cold emulated load. The second level of detail saved only 7.9 ms on first paint and added a 140.6 ms wait on zoom. The coarse world experiment failed validation.

**Status** — Research only. Production data, styling, saved markings, dependencies and APIs are unchanged. Dan's decision on the approach, performance limits and boundary exceptions is pending. Mike and Sulley review and explicit merge approval remain outstanding.

## Where the map improves

![Nagasaki before and after at zoom 10](nagasaki.jpg)

In Nagasaki the current fill cuts across bays and offshore water. Restoring the original bends reduces the 95th percentile distance from the full Natural Earth line from 13.06 to 0.001 CSS px. Some small islands remain absent. Santa Cruz improves from 15.76 to 0.002 px by that measure, yet the new line still misses parts of the shore on Streets.

![Santa Cruz before and after at zoom 10](santa-cruz.jpg)

| Fixed view | Current → optimized p95, px | What to inspect |
|---|---:|---|
| [Bergen z8](fjords-faded.jpg) · [higher contrast](fjords.jpg) | 2.45 → 0.13 | Fjord entrances |
| [Maine z9](maine-faded.jpg) · [higher contrast](maine.jpg) | 3.64 → 0.24 | Islands and narrow inlets |
| [Central Visayas z9](visayas-faded.jpg) · [higher contrast](visayas.jpg) | 2.17 → 0.16 | Country coastline, separate from the 17-region tracker |
| [Haifa z9](haifa-faded.jpg) · [higher contrast](haifa.jpg) | 0 → 0.001 | Control with existing dissolve, quantization only |
| [Hokkaido z11](hokkaido.jpg) | 17.19 → 0.002 | Only eight reference vertices in frame |
| [Paraná River z10](parana.jpg) | 3.38 → 0.07 | River channel still diverges from Streets |
| [Lower Manhattan z15](manhattan.jpg) | 1.28 → 0.20 | Pier and park edges, one neighborhood only |

These are matched Leaflet renders using the app's Streets tiles, visited fill, default smoothing and an identical 524 × 332 viewport per panel. Country links include normal zoom fade and a diagnostic view at 50% fill. Country opacity normally falls from full at z6 to zero at z10 outside games. [Camera settings](../../scripts/geometry-audit/views.json) are fixed. Distances are one-way from full-source vertices inside each viewport to the nearest corresponding feature boundary in Web Mercator before Leaflet smoothing. They measure detail lost to processing. They cannot establish surveyed accuracy or agreement with raster tiles.

## What a different source buys

![Natural Earth and OSM-derived Nagasaki at identical zoom](nagasaki-source.jpg)

The [geoBoundaries Japan ADM1 snapshot](https://www.geoboundaries.org/api/current/gbOpen/JPN/ADM1/) comes from OpenStreetMap/Wambacher, vintage 2017. It matches all 47 prefecture codes and has far more islands. Nagasaki alone contains 258,565 coordinates and 77 parts against Natural Earth's 778 coordinates and 12 parts. Using its 31,008 in-frame vertices as an independent reference, median distance falls from 5.83 to 2.89 px with optimized Natural Earth, but p95 barely changes (46.24 to 45.85 px). Dense sampling, different island coverage and vintage all influence these numbers.

The OSM-derived Nagasaki GeoJSON takes 1,595,646 bytes Brotli. Simplifying at 0.0005° and packing reaches 76,898 bytes but introduces a self-intersection near 129.2391 E, 33.0002 N. **Reject this candidate.** The original alternate layer is shown only for comparison. Across Japan the largest planar footprint disagreements with Natural Earth are Okinawa (48.37%), Tokyo (26.46%) and Kagoshima (20.28%). See [all 47 comparisons](sources.json). These differences need territorial and coastline review before any substitution.

## Baseline

19 active polygon layers contain **821 features, 18,535 polygon parts and 936,704 coordinate positions** including closing vertices and holes. Together they take 19,361,625 bytes raw, 5,954,227 gzip and 5,398,900 Brotli, summing separately compressed files. The world contains 238 features and 193,056 points. Two point trackers and the unregistered England file are excluded. See [per-layer distribution and transfer sizes](measurements.md#current-data).

GEOS flags **172 features** including 67 NYC neighborhoods and 38 world entries. Some failures are adjoining parts with shared segments inside a MultiPolygon, others are self-intersections or collapsed rings. This count alone does not imply 172 visibly wrong regions. [All feature IDs, reasons and difference checks](checks.json) are recorded.

| Layers | Source evidence and current processing |
|---|---|
| World | Natural Earth 1:10m Admin 0, Douglas–Peucker at 0.01° per ring, with special dissolves using original polygons. The README's 1:50m predates the latest generator. All 678 sampled non-control rings replay exactly from v5.1.2. |
| Japan, Australia, Argentina | Natural Earth 1:10m Admin 1. The tolerance argument in generate_geojson.py is unused. It samples every Nth point (typically every third on long rings) and rounds to 0.001°. Argentina applies exclusions and spike repair. Replay matched all Japan features and 23 of 24 Argentine features. Santa Cruz has one differing vertex, recorded below. |
| France, Germany, Italy, Spain, Mexico, UK, India, New Zealand | process-geodata.cjs points to Natural Earth 1:10m Admin 1, with filters, grouping and no explicit tolerance. Grouping can leave internal shared edges. Original release hashes are missing. |
| US, Norway | GADM 4.1 scripts with US fallback, Norwegian county mapping and separate Svalbard handling. No additional simplification shown for GADM copies. |
| Philippines | [Import history](https://github.com/dankadr/world-tracker/commit/b852630) names faeldon/philippines-json-maps, 2011 medium resolution. |
| NYC, Switzerland, Canada, Brazil | Original versions and tolerances unverified. The NYC test uses [NYC Planning NTA 2020](https://data.cityofnewyork.us/d/9nt8-h7nd) MN0101 matched to ID 97 by name. No inferred vintage is assigned to the other neighborhoods. |

[Downloaded inputs and hashes](../../scripts/geometry-audit/prepare.py) pin the audit. [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) publishes its data in the public domain. [geoBoundaries licenses vary by layer](https://www.geoboundaries.org/api). Japan attribution — © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0, via geoBoundaries (Runfola et al., 2020). Review attribution and adapted database share-alike obligations before distribution. [GADM terms](https://gadm.org/license.html) require permission for redistribution or commercial use for these samples. Verify existing permissions before extending or repackaging those inputs. No new GADM geometry is distributed here.

## Performance and storage

The production build statically imports regional data and world data. The main JS bundle alone is 20,439,727 bytes raw and 5,690,357 with Brotli level 9. Workbox reports 38 precache entries totaling 20,676.64 KiB. Splitting detail into JS chunks alone would still allow precaching. Global search also enumerates trackers.

| Production guest map | Main JS download, cold | Map ready, cold | Map ready, warm | Cold JS heap |
|---|---:|---:|---:|---:|
| Desktop | 46 ms | 293 ms | 164 ms | 123.8 MB |
| Emulated mobile | 3,907 ms | 4,828 ms | 644 ms | 121.0 MB |

Japan standalone SVG experiment, 47 features. Each initial load starts with the renderer and decoder library already available. The full TopoJSON client used by the harness adds 3,790 Brotli bytes if shipped separately.

| Variant | Positions | Brotli bytes | Desktop cold | Emulated cold | Emulated warm | Emulated heap |
|---|---:|---:|---:|---:|---:|---:|
| Current compact GeoJSON | 6,054 | 29,326 | 18.9 ms | 129.4 ms | 28.2 ms | 3.9 MB |
| Maximum GeoJSON | 12,669 | 88,080 | 32.8 ms | 177.4 ms | 27.6 ms | 6.2 MB |
| Optimized TopoJSON | 12,284 | 52,705 | 21.9 ms | 151.1 ms | 28.0 ms | 5.7 MB |
| Adaptive overview then optimized | 7,832 → 12,284 | 37,713 + 52,705 | 32.9 + 29.0 ms | 143.2 + 140.6 ms | 29.3 ms initial | 5.2 MB initial |

All four reached about 60 FPS with p95 near 16.7 ms during isolated interaction. Under emulation the full current US layer achieved 47.4 FPS with SVG versus 48.0 with Canvas, with p95 around 67 ms for both. World reached 51.4 FPS and 50 ms p95 with either. The measurements offer little support for switching renderers. Full-detail Japan packed without simplification costs just 54,067 Brotli bytes. The extra 1,362 bytes over optimized merit testing the simpler full-detail option before accepting any avoidable loss.

### Method and limits

- Apple M4, Chrome 159.0.8154.113, desktop 1366 × 768 loopback and **emulated** Playwright Pixel 5 with 4× CPU slowdown, 80 ms latency, 12 Mbps down and 3 Mbps up. No physical phone. Medians of three fresh contexts, each followed by a cached read. The per-file inventory is one cold sample per profile. Small differences within one frame are inconclusive.
- Production readiness runs from navigation to the second animation frame after the Switzerland path attaches. HTTPS tiles and service workers are blocked to isolate the local build. Heap is a JS snapshot, excluding GPU and native memory. The benchmark does not measure live CDN speed, offline installation or a complete integrated candidate build.
- Standalone loads measure fetch through text, JSON parse, optional topology decode, layer creation and two animation frames. Fixed initial camera for comparative cost, potentially offscreen for some inventory layers. Pan and zoom use 60 scripted frame steps, including six zoom changes. The adaptive test swaps the entire Japan layer at z8 before interaction. Readiness and heap refer to the initial layer. [All trials](bench.json) include the swap separately.
- [Encoding table](measurements.md#encoding-and-validity) compares shared-arc Douglas–Peucker, Visvalingam–Whyatt with squared degree thresholds, and a 6× coarser overview. Thresholds are exploratory and do not equalize point counts. TopoJSON uses delta encoding after quantization to 100,000,001 grid positions for the world sample and 10,000,001 for the others. gzip and Brotli use level 9. Raw application files retain their original formatting in the inventory.

## Boundary review required

**No ownership decision is made here.** The 78 sampled features preserve their properties, order, IDs, component counts and hole counts in optimized detail. All pass individual validity. Japan drops from 65 overlapping pairs to zero and Argentina from 26 to zero. The union has 422 and 484 enclosed voids respectively before, zero after. Voids may be intentional water or exclusions. Inspect changes before rollout. The six-country sample cannot test all surrounding neighbors and the NYC sample cannot certify shared edges.

- **Reject the coarse world sample**. Norway and the US self-intersect and Japan has nested shells. Preserve the original Israel and Somalia dissolves, country-code fallbacks including cn-tw, existing exclusions and Svalbard mapping. Israel is a control. Somalia and Svalbard were outside the regenerated sample.
- **Check islands and narrow land**. Component interior samples change containment for world US (11 old, 12 new), Philippines (one new), Japan (one new), Hokkaido (one each way) and Okinawa (one new). Exact longitude/latitude pairs are under each layer's optimized-roundtrip differences in [checks.json](checks.json). These probes can be affected by invalid starting rings. They flag review locations without proving a transfer.
- **Inspect displacement**. Symmetric difference divided by union exceeds 5% for Japan 42, 31, 18, 17, 12 and 14 and Argentina H, L and S. Chaco is highest at 12.61%. The percentages are planar diagnostics in degrees. Invalid inputs use GEOS make-valid for measurement only. All differences remain available, including smaller values.
- **Keep AR-V exclusions**. All vertices stay west of −63 and north of −56. Existing Santa Cruz includes (−66.296, −47.864) where the generator replay gives (−66.341, −47.875). Review this discrepancy before any replacement. The NYC example needs confirmation of neighborhood vintage and park exclusions.

## Decision requested

Choose the acceptable first-open and interaction costs after reviewing these measurements. No threshold has been assumed. If approved, separate lightweight search and progress metadata from on-demand geometry, keep detail out of precache, cache versioned resources on first use and retain a validated fallback. Decode to the existing FeatureCollection interface. Require a complete shared-border and territory review before expanding beyond the sample. Validate saved visits, point lookup including holes, import/export, wishlists, overlays, games and offline behavior against the integrated build. Use independent review and explicit approval before merge.
