# Viewport experiments

Times in ms. Transfer body sizes in bytes. Medians of three runs. See [methodology](README.md).

## Emulated Pixel 5

View | Mode | Requests | Br bytes | Cold | Warm | Pan FPS | Pan p95 | Pan extra bytes | Settled
--- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---:
bay | previous | 1 | 52705 | 140.9 | 30.7 | 60 | 16.7 | 0 | 549
bay | lean | 3 | 312055 | 341 | 32.6 | 60 | 16.8 | 37917 | 549.6
bay | full | 3 | 2095620 | 1543.6 | 79.3 | 60 | 16.7 | 194349 | 550.1
islands | previous | 1 | 52705 | 141.4 | 30.2 | 60 | 16.7 | 0 | 549.8
islands | lean | 4 | 230550 | 262.1 | 30.8 | 60 | 16.7 | 0 | 548.5
islands | full | 4 | 651842 | 543.4 | 47.7 | 60 | 16.7 | 0 | 550.1
port | previous | 1 | 52705 | 155.5 | 31.9 | 60 | 16.7 | 0 | 547.3
port | lean | 4 | 19986 | 138.9 | 32.4 | 60 | 16.7 | 11208 | 599.3
port | full | 4 | 28329 | 136.8 | 30.3 | 60 | 16.8 | 16993 | 600
border | previous | 1 | 52705 | 142.3 | 31.2 | 60 | 16.8 | 0 | 549
border | lean | 6 | 137696 | 207.7 | 29.9 | 60 | 16.8 | 0 | 550.4
border | full | 6 | 387647 | 365.4 | 32.9 | 60 | 16.8 | 0 | 550

## Desktop

View | Mode | Requests | Br bytes | Cold | Warm | Pan FPS | Pan p95 | Pan extra bytes | Settled
--- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---:
bay | previous | 1 | 52705 | 20.2 | 30.8 | 60 | 16.8 | 0 | 549.7
bay | lean | 9 | 531440 | 31.8 | 47.1 | 60 | 16.8 | 918 | 550.4
bay | full | 9 | 3207573 | 74.3 | 64 | 60 | 16.7 | 918 | 549.9
islands | previous | 1 | 52705 | 26.2 | 31 | 60 | 16.8 | 0 | 550
islands | lean | 6 | 268766 | 30.8 | 31.4 | 60 | 16.7 | 12589 | 549.8
islands | full | 6 | 732921 | 37.5 | 48.3 | 60 | 16.8 | 17300 | 549.8
port | previous | 1 | 52705 | 33.3 | 30.1 | 60 | 16.7 | 0 | 549.6
port | lean | 8 | 49853 | 29.8 | 32.6 | 60 | 16.7 | 0 | 549.1
port | full | 8 | 76198 | 31.5 | 33.1 | 60 | 16.7 | 0 | 549
border | previous | 1 | 52705 | 31.3 | 30.9 | 60 | 16.8 | 0 | 550
border | lean | 12 | 361518 | 30.3 | 30.9 | 60 | 16.7 | 0 | 549.2
border | full | 12 | 1036458 | 43.9 | 48.9 | 60 | 16.8 | 0 | 549.8
