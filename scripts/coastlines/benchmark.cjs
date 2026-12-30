// Run from the project root. The camera and request hooks exist only in this build.
const { chromium, devices } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const outDir = '.cache/341/coast-app';
const report = 'docs/geometry-341/coastlines/';
const views = [
  ['port', 32.735, 129.866, 14],
  ['islands', 33.17, 129.665, 12],
  ['bay', 32.89, 129.8, 10],
  ['strait', 33.19, 129.385, 10],
  ['australia', -33.85, 151.21, 8, 'au'],
];
// Exercise the real service worker independently of the cold runs.
async function offline(browser, url) {
  const page = await browser.newPage(devices['Pixel 5']);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['https://*'] });
  await page.addInitScript(() => localStorage.setItem('swiss-tracker-guest', 'true'));
  await page.goto(url + '#share=' + Buffer.from('{"jp":["42"]}').toString('base64'));
  await page.waitForFunction(
    () => window.probe?.tracker === 'jp' && !!navigator.serviceWorker.controller,
  );
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => caches.has('coastlines')), false);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const port = [32.735, 129.866];
  const show = async (center, z) => {
    await page.evaluate(
      ({ center, z }) => {
        window.probe.map.setView(center, z, { animate: false });
      },
      { center, z },
    );
    await page.waitForFunction(() => !window.probe.pending.size);
    return page.evaluate(() => {
      const { map, loaded } = window.probe;
      const l = Object.values(map._layers).find((l) => l.feature?.properties?.id === '42');
      return [loaded.size, l.getLatLngs().length, l.getElement().getAttribute('fill')];
    });
  };
  const base = [0, 12, '#dc143c'];
  const detailed = await show(port, 14);
  assert(detailed[0] === 1 && detailed[1] > 12 && detailed[2] === base[2]);
  await page.waitForFunction(
    async () => (await (await caches.open('coastlines')).keys()).length === 1,
  );
  await page.context().setOffline(true);
  assert.deepEqual(await show(port, 9), base);
  assert.deepEqual(await show([34.35, 129.32], 14), base);
  assert.deepEqual(await show(port, 14), detailed);
  assert(
    await page.evaluate(
      () => !!document.querySelector('.leaflet-control-attribution a[href*="mlit"]'),
    ),
  );
  console.log('Offline, uncached fallback, visited style and MLIT attribution passed.');
  console.log(
    'Zoom times (ms, simulated mobile)',
    await page.evaluate(async () => {
      const { map } = window.probe;
      const results = {};
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (const hold of [true, false]) {
        map.setZoom(9, { animate: false });
        window.hold = hold;
        map.setZoom(14, { animate: false });
        while (window.probe.pending.size) await frame();
        const times = [];
        for (const z of [13, 14, 13, 14, 13, 14]) {
          await frame();
          const start = performance.now();
          map.setZoom(z, { animate: false });
          await frame();
          await frame();
          times.push(Math.round(performance.now() - start));
        }
        results[hold ? 'base' : 'detail'] = times;
      }
      return results;
    }),
  );
  await page.close();
}

async function main() {
  const { build, preview } = await import('vite');
  if (!process.argv.includes('--reuse'))
    await build({
      build: { outDir },
      plugins: [
        {
          name: 'coast-test',
          enforce: 'pre',
          transform(code, id) {
            if (!id.endsWith('/src/components/CoastlineDetail.jsx')) return;
            return code
              .replace('function sync() {', 'function sync() { if(window.hold) return;')
              .replace(
                "map.on('layeradd', onAdd);",
                "window.probe={map,tracker,pending,loaded}; map.on('layeradd', onAdd);",
              );
          },
        },
      ],
    });
  const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 4183 } });
  const url = server.resolvedUrls.local[0];
  const browser = await chromium.launch({ channel: 'chrome' });
  const trials = [];
  fs.mkdirSync(report, { recursive: true });
  try {
    if (process.argv.includes('--offline')) return await offline(browser, url);
    for (const [name, lat, lng, z, world] of views) {
      const photo = process.argv.includes('--photos');
      if (photo && process.argv.includes('--world') && !world) continue;
      for (const mobile of photo ? [false] : [true, false]) {
        for (let i = 0; i < (photo ? 1 : 3); i++) {
          const page = await browser.newPage({
            ...(mobile ? devices['Pixel 5'] : { viewport: { width: 1366, height: 768 } }),
            serviceWorkers: 'block',
          });
          page.on('pageerror', (err) => console.error(err.message));
          await page.addInitScript((mark) => {
            if (mark) localStorage.setItem('swiss-tracker-visited-world', JSON.stringify([mark]));
            for (const key of [
              'swiss-tracker-guest',
              'swiss-tracker-onboarding-done',
              'onboarding-dismissed',
            ])
              localStorage.setItem(key, 'true');
            window.hold = true;
          }, photo && world);
          const client = await page.context().newCDPSession(page);
          await client.send('Network.enable');
          if (photo) {
            await page.route('https://**', (route) =>
              route.request().url().startsWith('https://server.arcgisonline.com/') &&
              route
                .request()
                .url()
                .includes('/tile/' + z + '/')
                ? route.continue()
                : route.abort(),
            );
          } else await client.send('Network.setBlockedURLs', { urls: ['https://*'] });
          await page.goto(
            url + (world ? '' : '#share=' + Buffer.from('{"jp":["42"]}').toString('base64')),
          );
          await page.waitForFunction((id) => window.probe?.tracker === id, world ? 'world' : 'jp', {
            timeout: 8000,
          });
          await page.waitForTimeout(450);
          await page.evaluate(
            ({ lat, lng, z }) =>
              window.probe.map.setView([lat, lng], z, { animate: false }) && null,
            { lat, lng, z },
          );
          await page.waitForTimeout(350);
          async function capture(state) {
            await page.waitForFunction(() =>
              [...document.querySelectorAll('.leaflet-tile')].every(
                (t) => t.complete && t.naturalWidth,
              ),
            );
            await page.waitForTimeout(350);
            const { x, y, width, height } = await page.locator('.swiss-map').boundingBox();
            await page.screenshot({
              path: report + name + '-' + state + '.jpg',
              quality: 94,
              clip: { x: x + width / 2 - 262, y: y + height / 2 - 166, width: 524, height: 332 },
            });
          }
          if (photo) await capture('before');
          if (mobile) {
            await client.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: 80,
              downloadThroughput: 1500000,
              uploadThroughput: 375000,
            });
            await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
          }
          const result = await page.evaluate(
            async ({ id, z, photo }) => {
              const { map, pending, loaded } = window.probe;
              const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
              const target = Object.values(map._layers).find(
                (l) => l.feature?.properties?.id === id,
              );
              if (!target || map.getZoom() !== z || loaded.size || pending.size)
                throw Error('Unexpected initial map ' + map.getZoom() + ' / ' + id);
              const path = target.getElement();
              const before = path.getAttribute('d');
              const fill = path.getAttribute('fill');
              async function pan() {
                const times = [await frame()];
                for (let i = 0; i < 30; i++) {
                  map.panBy([4, 0], { animate: false });
                  times.push(await frame());
                }
                map.panBy([-120, 0], { animate: false });
                await frame();
                return Math.round(30000 / (times.at(-1) - times[0]));
              }
              const baseFPS = photo ? null : await pan();
              performance.clearResourceTimings();
              window.hold = false;
              const start = performance.now();
              map.fire('moveend');
              const count = pending.size;
              while (pending.size && performance.now() - start < 5000) await frame();
              await frame();
              if (
                !count ||
                loaded.size !== count ||
                path.getAttribute('d') === before ||
                path.getAttribute('fill') !== fill
              )
                throw Error(
                  'Detail missing or style changed ' +
                    [count, loaded.size, fill, before.length, path.getAttribute('d').length],
                );
              const ms = Math.round(performance.now() - start);
              const resources = performance
                .getEntriesByType('resource')
                .filter((e) => e.name.endsWith('.bin'));
              const bytes = resources.reduce((s, e) => s + e.encodedBodySize, 0);
              if (resources.length !== count || !bytes) throw Error('Missing requests');
              const fps = photo ? null : await pan();
              return { ms, bytes, count, baseFPS, fps, fill };
            },
            { id: world || '42', z, photo },
          );
          if (photo) await capture('after');
          const row = { name, mobile, i, ...result };
          trials.push(row);
          console.log(JSON.stringify(row));
          await page.close();
        }
      }
    }
    if (!process.argv.includes('--photos')) {
      fs.writeFileSync(
        report + 'trials.json',
        JSON.stringify(
          { chrome: browser.version(), cpu: require('node:os').cpus()[0].model, trials },
          null,
          2,
        ) + '\n',
      );
      assert(
        trials.every((t) => !t.mobile || t.ms <= 600),
        'Cold detail exceeded 600 ms in mobile emulation',
      );
    }
  } finally {
    await browser.close();
    server.httpServer.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
