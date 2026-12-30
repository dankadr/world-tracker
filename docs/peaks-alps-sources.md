# Alps peak verification (#303)

Reviewed on 2026-12-30 against the PR312 starter set. Coordinates are WGS84 approximate summit markers (not navigation-grade). Existing stable IDs and display names are retained. Country code is the existing single-country grouping, not a statement about exclusive sovereignty at border summits.

- World Ribus [Alps register](https://worldribus.org/alps/): Mont Blanc, Dufourspitze, Finsteraarhorn, Grand Combin, Gran Paradiso, Piz Bernina, Ortler, Grossglockner, Wildspitze, Zugspitze; adds Barre des Écrins and Triglav. Their first and second tables may differ by 1m; use the latter's coordinates, retaining conventional elevations where other sources agree.
- [UIAA Alpine 4000ers](https://www.theuiaa.org/4000-alps/) and [Switzerland Tourism](https://www.myswitzerland.com/en-ch/destinations/nature/mountains/mountains-4000-peak-search/) for conventional elevations.
- Coordinates for Dom, Weisshorn, Matterhorn, Jungfrau, Mönch and Eiger cross-checked with [Alps & Maps coordinate table](https://www.mapofalps.com/category/mountain/) and [Valais summit table](https://en.wikipedia.org/wiki/List_of_mountains_of_Valais). The Mönch marker correction is approximately 1.2km.
- Mont Blanc summit snow height varies. The [October 2026 report of the surveyors' measurement](https://apnews.com/article/cb24705229274c69e4ede44d03a67920) gives 4807.47m; store nearest whole metre.
- Eighteen entries cover every named summit in #303 plus two iconic national/range high points. Not an exhaustive UIAA 4000ers list. No view, API or tracker state changes.
