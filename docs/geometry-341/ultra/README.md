# How much coastline can we keep?

[Issue 341](https://github.com/dankadr/world-tracker/issues/341) · [First pilot](../README.md) · [Measurements](performance.md) · [72 trials](trials.csv) · [Geometry checks](checks.json) · [Reproduction](../../../scripts/geometry-audit/ultra/README.md)

**Use zoom-specific tiles for close views of complex coasts. Keep the existing assignments until the three conflicts below are resolved.** This follow-up tested Nagasaki and its shared boundary with Saga in Japan. Only the research viewer changed. It does not replace the world layer, modify the marking model or add any runtime dependency.

## What changes at street and island scale

![Kujūkushima Islands at z12](islands.jpg)

At Kujūkushima the first pilot colors stretches of water and misses small islands. The new layer traces the channels between them. At Nagasaki Harbor it leaves the water visible between the piers.

![Nagasaki Harbor at z14](port.jpg)

![Ōmura Bay at z10](bay.jpg)

![Shared administrative line at z12](border.jpg)

The left panel uses the previous optimized Natural Earth layer. The right uses the reduced MLIT tiles. Only Nagasaki is marked, with the same teal at 50% opacity. Pairs use the same Streets tile responses, camera and 524 × 332 CSS pixels. The harbor still shows small shoreline discrepancies. Administrative lines can differ from the base map's visible shoreline.

## Detail and cost

The Nagasaki feature has 734 coordinates and 12 parts in the first optimized pilot, 258,565 and 77 in the 2017 OSM-derived comparison, and 991,539 and 9,193 after dissolving the 2026 official municipalities. Parts include small land fragments. Their count alone cannot establish accuracy.

| View | First pilot p95 | OSM p95 | Ultra p95 | Ultra max | Ultra cold | Full cold | Ultra / full Brotli |
|---|---:|---:|---:|---:|---:|---:|---:|
| Bay z10 | 41.22 px | 6.44 px | 0.063 px | 1.047 px | 341 ms | 1,544 ms | 312 / 2,096 KB |
| Islands z12 | 79.64 px | 35.23 px | 0.050 px | 0.328 px | 262 ms | 543 ms | 231 / 652 KB |
| Harbor z14 | 302.78 px | 18.20 px | 0.026 px | 0.096 px | 139 ms | 137 ms | 20 / 28 KB |
| Border z12 | 66.22 px | 1.66 px | 0.044 px | 0.141 px | 208 ms | 365 ms | 138 / 388 KB |

Distances use the unmodified MLIT dissolve as the reference for all candidates. Each sample measures a reference vertex inside the viewport to the nearest Nagasaki boundary segment in projected CSS pixels before rasterization. Ultra is derived from this reference, so its numbers quantify processing loss. Source differences include vintage and coverage changes. No independent survey or raster alignment accuracy is implied. The JGD2011 transformation itself reports 1 m accuracy. The previous study's Natural Earth reference produces different numbers.

**Cold times above use mobile emulation.** The lean tiles saved 85% of the bay download versus full tiles. At harbor zoom the timing difference between full and lean was within one frame. The earlier Japan TopoJSON costs 52.7 KB once for all 47 prefectures and took 141–156 ms cold in this harness. Additional tiles have a recurring cost when exploring new areas. The pilot supports loading detail selectively at closer zooms, with a fallback during fetch. A universal crossover zoom or performance limit has not been established.

### Measurement design

- Chrome 159.0.8154.113 on Apple M4, desktop 1366 × 768 and emulated Pixel 5 at 4× CPU slowdown, 80 ms latency, 12 Mbps down, 3 Mbps up. No physical phone. Three fresh browser contexts per profile, view and variant. Median readiness from layer request through two frames. Basemap, library startup and app shell excluded. An immediate second mount used zero network bytes in all 72 runs.
- Previous loads Japan TopoJSON and draws only Nagasaki in Leaflet SVG. Lean and full use canvas in a Leaflet grid. The browser fetches only intersecting 512 CSS px tiles for these bounded areas. Compression uses Brotli 9. This compares delivered approaches, including their different renderers. A separate failure injection retained the previous layer when detail was unavailable and verified a successful replacement.
- Each trial pans 240 px east in 30 scripted steps. Median frame rate stayed around 60 FPS, with 16.7–16.8 ms p95 frame intervals. New tiles may finish later. For example, mobile harbor lean took about 599 ms from pan start through final settlement. See [timings and additional transfer](performance.md). This short horizontal trace does not establish performance during sustained gestures or zoom transitions.

## Decisions for Dan

**These geometries are not cleared for production.** We intersected each new unsimplified footprint with the 47 existing tracker shapes. Existing invalid features were made valid for measurement only. The following positive-area intersections involve different IDs. Shares use the new feature's projected area. They can include existing overlaps and cartographic displacement. Inspect the locations before treating any area as transferred.

| Current marking | New footprint | Share | Probe (longitude, latitude) |
|---|---|---:|---|
| Fukuoka 40 | Saga 41 | 3.316% | 130.340724, 33.438633 |
| Nagasaki 42 | Saga 41 | 0.525% | 129.778834, 33.311772 |
| Saga 41 | Nagasaki 42 | 2.019% | 129.999937, 33.020737 |

The raw municipal dissolves were individually valid but did not share every edge exactly. Rounding both together to 0.0000001° closed 49 minute holes in Saga totaling 0.000085 projected square meters. This alteration is flagged for review. The normalized pair preserved all 296 Saga and 9,193 Nagasaki parts in both variants at every tested zoom. All 254 serialized tiles passed the codec and geometry checks. All 428 pairs of adjacent tile edges matched for both IDs. These checks cover the two selected prefectures only. Fukuoka has no replacement geometry in this pilot.

**Suggested next test after review** — Use official coastline detail where ownership is confirmed, retain the approved inland boundaries and review any new islands explicitly. Keep the world overview and country tracker available while requesting local tiles. Recheck click targeting, offline behavior and integrated performance before enabling any production path.

## Sources and processing

Adapted from Japan Ministry of Land, Infrastructure, Transport and Tourism, [National Land Numerical Information, Administrative Areas, January 1, 2026](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html), prefectures 41 and 42, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes include dissolving, precision normalization, projection, simplification, clipping and rendering. Natural Earth and the [geoBoundaries](https://www.geoboundaries.org/api/current/gbOpen/JPN/ADM1/) comparison use the [first audit's pinned inputs](../../../scripts/geometry-audit/prepare.py). OSM/Wambacher 2017 comparison © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. The OSM geometry is used only for distance comparisons.

Both official variants use the normalized pair transformed from EPSG:6668 to EPSG:3857. Full omits simplification. Lean uses GEOS coverage simplification at a tolerance of 0.12 CSS pixels in projected units, applied jointly before clipping. That parameter is not a maximum error guarantee. Both use a fixed 36-bit global coordinate grid with integer delta rings, limited to normalized polygons with no holes. The pipeline stops on incompatible topology. Geometry and controls are generated locally, without committing raw source or tile archives.
