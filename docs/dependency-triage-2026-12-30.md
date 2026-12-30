# Dependency triage — PR #275 / PR #272 (issues #282, #283)

Checked 2026-12-30 against GitHub CI + release notes in the PR bodies.
No merge without Dan's explicit approval. Neither PR is safe to merge as-is;
reasons below are concrete, not generic caution.

## PR #275 — leaflet.markercluster 1.5.3 -> 2.0.0 (issue #282): BLOCKED, code change required

CI on the PR branch (run 52530522448): Frontend Tests PASS, Backend Tests PASS,
**E2E Tests FAIL**, Vercel preview PASS. The unit tests passing is misleading —
the breaking changes hit exactly the way this repo uses the plugin, in
`src/components/UnescoLayer.jsx`:

1. `import 'leaflet.markercluster/dist/MarkerCluster.css'` — **removed in v2**
   (animations moved to the Web Animations API; release notes say drop the
   import, keep `MarkerCluster.Default.css`). This import will fail to resolve
   at build time.
2. `import 'leaflet.markercluster'` (side-effect) + `L.markerClusterGroup({...})`
   — v2 is an ES module exporting `MarkerClusterGroup` and **no longer sets
   `L.markerClusterGroup` / other globals**. The factory call becomes
   `new MarkerClusterGroup({...})` with `import { MarkerClusterGroup } from 'leaflet.markercluster'`.

What is fine: Leaflet 1.9.4 (installed) is supported by v2 alongside Leaflet 2.0,
react-leaflet 5.0.0 is already on main, and the options used
(`showCoverageOnHover`, `zoomToBoundsOnClick`, `spiderfyOnMaxZoom`,
`removeOutsideVisibleBounds`, `animate`, `maxClusterRadius`, `iconCreateFunction`)
are all still v2 options. `clearLayers`/`addLayer` usage is unchanged.

Required slice before merge (small, one file):
- [ ] `UnescoLayer.jsx`: named import, `new MarkerClusterGroup(...)`, drop `MarkerCluster.css` import.
- [ ] Manual map check: UNESCO layer clusters render, zoom in/out, spiderfy on
      max zoom, keyboard focus on a cluster (v2 adds accessible names + Escape
      to close spider), `prefers-reduced-motion`.
- [ ] E2E green on the updated branch; note bundle-size delta from the build.
- [ ] Dan approves merge.

Recommendation: keep PR #275 open as the version bump, land the one-file
adaptation on top of its branch (or a follow-up PR), do not merge the bump alone.

## PR #272 — dev-dependencies group, 19 updates (issue #283): BLOCKED on one test assertion

CI on the PR branch (run 52530875845): **Frontend Tests FAIL**, Backend PASS,
E2E PASS, Vercel PASS. The failure is a single assertion:

    src/hooks/__tests__/useKeyboardAvoidance.test.jsx:162
    Expected: "opacity 150ms ease"
    Received: "opacity 150ms"

That is style serialization changing under the jsdom 25 -> 31 jump (the `ease`
default timing function is dropped when the transition shorthand is read back),
not an app behaviour change. Fix is to assert on the meaningful part
(e.g. contains `opacity 150ms`) — but that edit belongs on the PR #272 branch
together with the bump, reviewed as one unit.

The 19 updates, majors flagged:

| Package | From | To | Risk |
| --- | --- | --- | --- |
| vite | 6.4.6 | 8.4.6 | **major x2** — build/config, plugin compat |
| vitest (+ coverage-v8, ui) | 3.2.4 | 5.1.2 | **major x2** — test runner |
| @vitejs/plugin-react | 4.7.0 | 6.4.0 | **major x2** — pairs with vite 8 |
| jsdom | 25.0.1 | 31.3.0 | **major** — caused the failing assertion above |
| @testing-library/jest-dom | 6.9.1 | 8.0.0 | **major** |
| vite-plugin-pwa | 1.2.0 | 2.0.0 | **major** — service worker / precache |
| rollup-plugin-visualizer | 5.14.0 | 7.3.0 | **major** — analyze script only |
| @vercel/edge | 1.2.2 | 1.3.5 | minor |
| @playwright/test | 1.66.0 | 1.66.1 | patch |
| @testing-library/react | 16.3.2 | 16.3.3 | patch |
| @testing-library/user-event | 14.6.1 | 14.6.15 | patch |
| @types/leaflet | 1.9.21 | 1.9.23 | patch |
| workbox-* (5 pkgs) | 7.4.0 | 7.4.1 | patch — pairs with vite-plugin-pwa |

Suggested split if Dan wants lower-risk steps (each its own PR, Dan approves merges):
1. Patch/minor only: playwright, testing-library react/user-event, @types/leaflet, workbox-*, @vercel/edge.
2. Test stack together: vitest 5 + coverage/ui + jsdom 31 + jest-dom 8 (+ the one assertion fix).
3. Build stack together: vite 8 + @vitejs/plugin-react 6 + vite-plugin-pwa 2 + rollup-plugin-visualizer 7,
   verified with `npm run build` + preview + PWA install check.

Or: fix the one assertion on the #272 branch, re-run CI, and merge the group
whole with Dan's approval — E2E and Vercel already pass on it, so the residual
risk is mainly vite/vitest config drift that CI would have caught.
