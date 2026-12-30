# Measurement appendix

See [method, controls and interpretation](README.md) before comparing times.

## Current data

Counts include closing points and holes. Distributions use polygon parts. Sizes are bytes per file.

Layer | Features | Invalid | Parts | Points | Min | Mean | p50 | p95 | p99 | Max | Raw | gzip | Br
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
world | 238 | 38 | 4236 | 193056 | 4 | 45.6 | 9 | 133 | 671 | 8886 | 4403158 | 1634478 | 1454077
ch | 26 | 0 | 48 | 23403 | 4 | 487.6 | 210 | 1595 | 3009 | 3009 | 397146 | 112445 | 100099
us | 52 | 0 | 8517 | 272335 | 4 | 32 | 6 | 42 | 305 | 49236 | 5304839 | 1381644 | 1387669
nyc | 197 | 67 | 239 | 32247 | 4 | 134.9 | 85 | 463 | 843 | 921 | 635383 | 114750 | 106013
no | 16 | 4 | 3821 | 141513 | 5 | 37 | 6 | 47 | 385 | 13780 | 2489264 | 649483 | 624358
ca | 13 | 0 | 159 | 14097 | 6 | 88.7 | 19 | 455 | 1281 | 1440 | 243296 | 77604 | 74467
jp | 47 | 4 | 157 | 6054 | 4 | 38.6 | 25 | 98 | 124 | 210 | 107323 | 30575 | 29338
au | 8 | 2 | 98 | 6917 | 7 | 70.6 | 26 | 449 | 1139 | 1139 | 124076 | 36020 | 34719
ph | 17 | 1 | 220 | 7078 | 4 | 32.2 | 8 | 191 | 312 | 367 | 280605 | 107144 | 92101
br | 27 | 11 | 177 | 85585 | 4 | 483.5 | 7 | 4060 | 5565 | 5606 | 1991891 | 685003 | 556271
fr | 13 | 13 | 108 | 21940 | 5 | 203.1 | 223 | 321 | 422 | 454 | 462392 | 147373 | 128296
de | 16 | 0 | 38 | 14445 | 5 | 380.1 | 41 | 1589 | 1892 | 1892 | 310076 | 110052 | 83657
it | 20 | 19 | 143 | 19348 | 5 | 135.3 | 140 | 277 | 394 | 457 | 419171 | 129322 | 113683
es | 19 | 9 | 74 | 14482 | 6 | 195.7 | 200 | 423 | 535 | 535 | 316505 | 105900 | 88105
mx | 32 | 0 | 86 | 21385 | 7 | 248.7 | 36 | 861 | 1327 | 1327 | 503046 | 169967 | 139379
gb | 4 | 4 | 281 | 20249 | 7 | 72.1 | 44 | 236 | 417 | 1032 | 441256 | 136961 | 123539
in | 36 | 0 | 74 | 32884 | 5 | 444.4 | 41 | 2077 | 2522 | 2522 | 719407 | 258797 | 201069
nz | 16 | 0 | 29 | 5991 | 9 | 206.6 | 136 | 644 | 656 | 656 | 144417 | 46219 | 42460
ar | 24 | 0 | 30 | 3695 | 11 | 123.2 | 123 | 243 | 259 | 259 | 68374 | 20490 | 19600

## Encoding and validity

Only the six world samples, 47 prefectures, 24 provinces and one neighborhood. Bytes per collection. Geo uses compact input. Topo uses quantized deltas. Validity uses the actual comparison geometry, raw for current and maximum, decoded for others. VW uses the square of the listed tolerance.

Layer | Method | Degrees | Points | Geo-Br | Topo-raw | Topo-gzip | Topo-Br | Invalid | Overlap-pairs | Voids
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
world | current | 0 | 25426 | 201795 | 371979 | 151144 | 145852 | 3 | 0 | 5
world | maximum | 0 | 71203 | 545935 | 949823 | 364039 | 355463 | 0 | 0 | 0
world | optimized | 0.001 | 64263 | – | 865520 | 333657 | 326148 | 0 | 0 | 0
world | vw | 0.001 | 70197 | – | 938308 | 360439 | 351900 | 0 | 0 | 0
world | overview | 0.006 | 34030 | – | 485384 | 193978 | 187895 | 3 | 0 | 1
japan | current | 0 | 6054 | 29326 | 93548 | 29344 | 27769 | 4 | 65 | 422
japan | maximum | 0 | 12669 | 88080 | 136529 | 54671 | 54067 | 0 | 0 | 0
japan | optimized | 0.0005 | 12284 | – | 132917 | 53287 | 52705 | 0 | 0 | 0
japan | vw | 0.0005 | 12631 | – | 136277 | 54576 | 53980 | 0 | 0 | 0
japan | overview | 0.003 | 7832 | – | 92892 | 38263 | 37713 | 0 | 0 | 0
argentina | current | 0 | 3695 | 19592 | 52516 | 17360 | 16721 | 0 | 26 | 484
argentina | maximum | 0 | 10735 | 73738 | 105159 | 42393 | 41822 | 0 | 0 | 0
argentina | optimized | 0.0005 | 10151 | – | 100764 | 40753 | 40136 | 0 | 0 | 0
argentina | vw | 0.0005 | 10669 | – | 104474 | 42118 | 41540 | 0 | 0 | 0
argentina | overview | 0.003 | 6177 | – | 67156 | 28252 | 27647 | 0 | 0 | 0
nyc | current | 0 | 329 | 1215 | 4959 | 1121 | 1084 | 1 | 0 | 0
nyc | maximum | 0 | 724 | 10567 | 10922 | 5149 | 4942 | 0 | 0 | 0
nyc | optimized | 1e-05 | 344 | – | 5717 | 2835 | 2703 | 0 | 0 | 0
nyc | vw | 1e-05 | 559 | – | 8738 | 4202 | 4040 | 0 | 0 | 0
nyc | overview | 6.000000000000001e-05 | 178 | – | 3348 | 1734 | 1653 | 0 | 0 | 0

## Reference distances

Web Mercator CSS px, median / p95 / max. Last Nagasaki row uses the independent OSM-derived reference. All other rows use unsimplified inputs.

View | Vertices | Current | Optimized | VW | Overview
--- | --- | --- | --- | --- | ---
fjords | 699 | 0.484 / 2.446 / 3.296 | 0.0 / 0.131 / 0.336 | 0.0 / 0.0 / 0.054 | 0.031 / 1.373 / 2.186
maine | 445 | 0.536 / 3.637 / 4.91 | 0.0 / 0.243 / 0.481 | 0.0 / 0.001 / 0.001 | 0.001 / 1.972 / 2.757
visayas | 185 | 0.383 / 2.169 / 3.58 | 0.0 / 0.155 / 0.34 | 0.0 / 0.001 / 0.001 | 0.174 / 1.727 / 2.161
haifa | 112 | 0.0 / 0.0 / 0.0 | 0.0 / 0.001 / 0.001 | 0.0 / 0.001 / 0.001 | 0.0 / 0.001 / 0.001
nagasaki | 125 | 1.759 / 13.057 / 17.92 | 0.0 / 0.001 / 0.377 | 0.0 / 0.001 / 0.001 | 0.001 / 1.836 / 2.48
nagasaki-OSM-reference | 31008 | 5.83 / 46.239 / 64.201 | 2.891 / 45.854 / 65.849 | – | –
hokkaido | 8 | 0.624 / 17.19 / 20.112 | 0.001 / 0.002 / 0.002 | 0.001 / 0.002 / 0.002 | 0.001 / 1.556 / 2.393
santa-cruz | 30 | 4.192 / 15.762 / 17.973 | 0.001 / 0.002 / 0.322 | 0.001 / 0.001 / 0.002 | 0.001 / 2.22 / 2.885
parana | 29 | 1.346 / 3.381 / 5.287 | 0.0 / 0.072 / 0.131 | 0.0 / 0.001 / 0.001 | 0.778 / 2.268 / 2.328
manhattan | 460 | 0.546 / 1.284 / 2.172 | 0.005 / 0.201 / 0.303 | 0.0 / 0.045 / 0.187 | 0.169 / 0.996 / 1.565

## Desktop standalone loads

Single cold SVG run per layer. Milliseconds and JS heap snapshot in decimal MB.

File | Fetch | Parse | Create | Ready | Heap
--- | --- | --- | --- | --- | ---
world.json | 13.4 | 7.8 | 26.6 | 49.2 | 40.8
cantons.json | 1.7 | 1.2 | 3 | 26.2 | 5.9
usa.json | 13.9 | 10.2 | 33.6 | 58.3 | 65.5
nyc.json | 2.1 | 1.6 | 3.5 | 33.9 | 8.7
norway.json | 8 | 5.9 | 11.4 | 28.2 | 26.2
canada.json | 1.4 | 0.4 | 2.2 | 28.7 | 4.7
japan.json | 1 | 0.3 | 2.5 | 29.7 | 4.4
australia.json | 1.1 | 0.4 | 1.6 | 31.1 | 3.3
philippines.json | 1.7 | 0.4 | 2.5 | 29 | 4.3
brazil.json | 7.5 | 4.8 | 9.3 | 29.2 | 17.4
france.json | 1.9 | 0.8 | 3.5 | 30.4 | 5.9
germany.json | 1.6 | 0.6 | 2.6 | 30.9 | 4.7
italy.json | 1.9 | 0.8 | 3.3 | 29.6 | 5.7
spain.json | 1.8 | 0.6 | 3 | 29.8 | 4.7
mexico.json | 2.5 | 1 | 3.9 | 30 | 5.8
uk.json | 2.1 | 1 | 3.9 | 28 | 5.7
india.json | 3.2 | 1.9 | 5.3 | 29.2 | 8.7
new-zealand.json | 1.6 | 0.4 | 1.5 | 31 | 3.3
argentina.json | 1 | 0.2 | 1.1 | 29.6 | 2.9

## Desktop rendering

Median of three runs per row. Times in ms. Cold and warm refer to initial layer readiness. Extra is the separate detail swap. Heap is the cold JS heap in MB. FPS and p95 frame time are measured after the swap.

Sample | Renderer | Fetch | Parse | Decode | Create | Cold | Warm | Extra | Heap | FPS | p95-ms
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
current | SVG | 1.1 | 0.2 | 0 | 4.7 | 18.9 | 27.9 | – | 4.0 | 60 | 16.8
current | Canvas | 1.1 | 0.2 | 0 | 4.9 | 26.7 | 26.8 | – | 3.9 | 60.0 | 16.7
maximum | SVG | 1.7 | 0.9 | 0 | 5.4 | 32.8 | 28.3 | – | 5.3 | 60 | 16.7
maximum | Canvas | 1.7 | 0.8 | 0 | 5.5 | 20 | 27.7 | – | 5.2 | 60.0 | 16.8
optimized-topo | SVG | 1.3 | 0.3 | 1.4 | 4.7 | 21.9 | 29.1 | – | 5.9 | 60 | 16.7
optimized-topo | Canvas | 1.5 | 0.3 | 1.3 | 5.1 | 32.7 | 27.5 | – | 5.7 | 60.0 | 16.8
overview-topo | SVG | 1.3 | 0.2 | 1 | 4.7 | 32.9 | 27.5 | 29 | 5.3 | 60.0 | 16.8
overview-topo | Canvas | 1.3 | 0.3 | 0.9 | 4.4 | 21.8 | 28.9 | 29.8 | 5.1 | 60.0 | 16.7
world.json | SVG | 13.6 | 7.7 | 0 | 27.3 | 50 | 59.5 | – | 41.0 | 58.1 | 16.8
world.json | Canvas | 13.9 | 7.7 | 0 | 25.3 | 49.8 | 65.5 | – | 47.9 | 57.1 | 16.8
usa.json | SVG | 14.9 | 10.9 | 0 | 32.5 | 68.2 | 68.3 | – | 55.7 | 55.4 | 33.3
usa.json | Canvas | 14.5 | 10.8 | 0 | 31.6 | 65.8 | 65.5 | – | 68.8 | 56.3 | 33.3

## Emulated standalone loads

Single cold SVG run per layer. Milliseconds and JS heap snapshot in decimal MB.

File | Fetch | Parse | Create | Ready | Heap
--- | --- | --- | --- | --- | ---
world.json | 1073.9 | 30.1 | 86.5 | 1195.6 | 43.6
cantons.json | 150.8 | 4.5 | 10.8 | 176 | 6.2
usa.json | 1022.7 | 50.2 | 90.5 | 1165.9 | 55.6
nyc.json | 160.2 | 6.9 | 15.1 | 184.1 | 8.9
norway.json | 514.6 | 21.4 | 50 | 587.5 | 27.0
canada.json | 131.7 | 1.6 | 7.7 | 152.7 | 4.6
japan.json | 103.2 | 0.7 | 9.1 | 123 | 3.6
australia.json | 105.7 | 0.7 | 5.8 | 124.7 | 3.6
philippines.json | 144.1 | 1.6 | 7 | 158.3 | 4.1
brazil.json | 465.8 | 14.6 | 33.8 | 515.9 | 17.6
france.json | 175.1 | 2.8 | 12 | 198.6 | 6.1
germany.json | 142.3 | 1.5 | 9.7 | 155.7 | 4.9
italy.json | 167 | 2.5 | 10.7 | 188.8 | 5.9
spain.json | 146.9 | 2.2 | 8 | 159 | 4.9
mexico.json | 187.6 | 3.3 | 12.9 | 205.9 | 6.4
uk.json | 171.7 | 3.6 | 11.6 | 198 | 6.2
india.json | 225.3 | 5 | 13.9 | 255.2 | 8.2
new-zealand.json | 120.6 | 0.7 | 5.1 | 139.7 | 3.5
argentina.json | 96.1 | 0.2 | 3.2 | 110.1 | 3.1

## Emulated rendering

Median of three runs per row. Times in ms. Cold and warm refer to initial layer readiness. Extra is the separate detail swap. Heap is the cold JS heap in MB. FPS and p95 frame time are measured after the swap.

Sample | Renderer | Fetch | Parse | Decode | Create | Cold | Warm | Extra | Heap | FPS | p95-ms
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
current | SVG | 108.6 | 1.1 | 0 | 16.4 | 129.4 | 28.2 | – | 3.9 | 60.0 | 16.7
current | Canvas | 109 | 0.7 | 0 | 17.3 | 130.8 | 28.2 | – | 3.8 | 60.0 | 16.7
maximum | SVG | 149.8 | 2.9 | 0 | 19.7 | 177.4 | 27.6 | – | 6.2 | 60 | 16.7
maximum | Canvas | 148 | 3.1 | 0 | 20 | 173.4 | 29 | – | 6.2 | 60.0 | 16.8
optimized-topo | SVG | 126.3 | 1.3 | 4.9 | 18.8 | 151.1 | 28 | – | 5.7 | 60 | 16.7
optimized-topo | Canvas | 127.8 | 1.2 | 4.1 | 18.3 | 153.5 | 26.4 | – | 5.5 | 60 | 16.8
overview-topo | SVG | 117.1 | 1.1 | 3.6 | 18 | 143.2 | 29.3 | 140.6 | 5.2 | 60 | 16.7
overview-topo | Canvas | 114.6 | 1.2 | 2.8 | 17.7 | 142 | 27.7 | 141 | 4.9 | 60 | 16.7
world.json | SVG | 1074.9 | 28 | 0 | 84.4 | 1193.9 | 117.1 | – | 43.4 | 51.4 | 50
world.json | Canvas | 1075.7 | 29.1 | 0 | 83.3 | 1193 | 133.6 | – | 42.9 | 51.4 | 50
usa.json | SVG | 1032.3 | 40.8 | 0 | 99.6 | 1177 | 136.9 | – | 63.3 | 47.4 | 66.6
usa.json | Canvas | 1032.4 | 40.3 | 0 | 96.3 | 1178.9 | 138.5 | – | 62.6 | 48 | 66.7
