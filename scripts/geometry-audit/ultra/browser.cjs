// Run from the repository root after ultra/build.py.
const { chromium, devices } = require('playwright');
const { createServer } = require('node:http');
const fs = require('node:fs');
const z = require('node:zlib');
const assert = require('node:assert/strict');
const views = require('./views.json');
const dir = '.cache/341/ultra/';
const out = 'docs/geometry-341/ultra/';
const base = require('../../../src/config/mapLayers.json').find((l) => l.id === 'streets').light;
const assets = new Map();
function add(key, type, buf) {
  const body = z.brotliCompressSync(buf, { params: { [z.constants.BROTLI_PARAM_QUALITY]: 9 } });
  assets.set('/' + key, { type, body });
}
function start() {
  const app = Buffer.from(`<!doctype html><meta name="viewport" content="width=device-width">
  <link rel="stylesheet" href="/leaflet.css">
  <style>body{margin:0;color:#182f3b;font:14px Arial}header,footer{display:flex;align-items:center;justify-content:space-between;padding:0 16px}
  header{height:60px;font-size:22px;font-weight:700}header span{font:14px Arial}#map{height:100vh}
  main{display:flex;gap:8px;padding:0 12px}article{position:relative;width:524px;height:332px;border-radius:6px;overflow:hidden}
  section{height:100%}b{position:absolute;z-index:800;top:10px;left:10px;background:#18354a;color:white;padding:8px 12px;border-radius:5px}
  article+article b{background:#046763}footer{font-size:11px;line-height:16px;height:58px}</style>
  <script src="/leaflet.js"></script><script src="/topo.js"></script><script src="/layer.js"></script><div id="map"></div>`);
  add('', 'text/html', app);
  add('leaflet.css', 'text/css', fs.readFileSync(require.resolve('leaflet/dist/leaflet.css')));
  add('leaflet.js', 'application/javascript', fs.readFileSync(require.resolve('leaflet')));
  add('topo.js', 'application/javascript', fs.readFileSync(require.resolve('topojson-client')));
  add('layer.js', 'application/javascript', fs.readFileSync(__dirname + '/layer.js'));
  add('previous.json', 'application/json', fs.readFileSync('.cache/341/japan-optimized-topo.json'));
  for (const name of fs.readdirSync(dir).filter((n) => /^(full|lean)-\d+-\d+-\d+\.json$/.test(n)))
    add(name, 'application/json', fs.readFileSync(dir + name));
  return createServer((req, res) => {
    const asset = assets.get(req.url);
    if (!asset) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Encoding': 'br',
      'Content-Length': asset.body.length,
      'Cache-Control': 'public,max-age=3600',
    });
    res.end(asset.body);
  });
}

async function photos(browser, url) {
  for (const v of views) {
    const page = await browser.newPage({ viewport: { width: 1080, height: 450 } });
    const tiles = new Map();
    await page.route('https://server.arcgisonline.com/**', async (route) => {
      const u = route.request().url();
      if (!tiles.has(u)) tiles.set(u, route.fetch({ maxRetries: 2 }));
      await route.fulfill({ response: await tiles.get(u) });
    });
    await page.goto(url);
    await page.evaluate(
      async ({ v, base }) => {
        document.body.innerHTML = `<header>${v.title}<span>Japan · z${v.z} · ${v.lat}, ${v.lng}</span></header>
        <main><article><b>First pilot · Natural Earth</b><section id="a"></section></article>
        <article><b>Ultra · MLIT 2026</b><section id="b"></section></article></main>
        <footer>Boundary data adapted from MLIT Japan, National Land Numerical Information (Administrative Areas, 2026), CC BY 4.0. Natural Earth.<br>
        Streets: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, © OpenStreetMap contributors, GIS User Community</footer>`;
        const both = await Promise.all([
          runView('a', v, 'previous', base),
          runView('b', v, 'lean', base),
        ]);
        if (both.some((x) => x.initial.fallback)) throw Error('Missing screenshot data');
      },
      { v, base },
    );
    await page.screenshot({ path: out + v.id + '.jpg', quality: 94 });
    await page.addStyleTag({ content: 'b{display:none}article{border-radius:0}' });
    for (const id of ['a', 'b'])
      await page
        .locator('article ' + '#' + id)
        .screenshot({ path: dir + v.id + '-' + id + '.jpg', quality: 94 });
    console.log(v.id, tiles.size);
    await page.close();
  }
}

async function measure({ v, mode }) {
  async function load() {
    const controller = await runView('map', v, mode);
    if (controller.initial.fallback) throw Error('Missing initial tile');
    return controller;
  }
  const { map, initial, getLayer } = await load();
  const t = performance.now();
  const stamps = [];
  let errors = 0;
  getLayer().on('tileerror', () => errors++);
  let last = await frame();
  for (let i = 0; i < 30; i++) {
    map.panBy([8, 0], { animate: false });
    const now = await frame();
    stamps.push(now - last);
    last = now;
  }
  const layer = getLayer();
  if (layer.isLoading?.()) await new Promise((resolve) => layer.once('load', () => resolve()));
  await frame();
  await frame();
  if (errors) throw Error('Missing pan tile');
  const extra = performance
    .getEntriesByType('resource')
    .filter((e) => e.startTime >= t && e.name.endsWith('.json'));
  const pan = {
    settled: performance.now() - t,
    tiles: extra.length,
    transfer: extra.reduce((n, r) => n + r.transferSize, 0),
    fps: 30000 / stamps.reduce((a, b) => a + b),
    p95: stamps.sort((a, b) => a - b)[28],
  };
  map.remove();
  const again = await load();
  again.map.remove();
  return { cold: initial, warm: again.initial, pan };
}

async function benchmark(browser, url) {
  const result = { chrome: browser.version(), cpu: require('node:os').cpus()[0].model, trials: [] };
  for (const mobile of [true, false]) {
    for (let i = 0; i < 3; i++) {
      const modes = ['previous', 'lean', 'full'];
      for (const v of views) {
        for (const mode of [...modes.slice(i), ...modes.slice(0, i)]) {
          const page = await browser.newPage(
            mobile ? devices['Pixel 5'] : { viewport: { width: 1366, height: 768 } },
          );
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Network.enable');
          if (mobile) {
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
            await cdp.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: 80,
              downloadThroughput: 1500000,
              uploadThroughput: 375000,
            });
          }
          await page.goto(url);
          const row = await page.evaluate(measure, { v, mode });
          assert.ok(row.cold.tiles > 0 && row.cold.transfer > 0);
          assert.equal(row.warm.transfer, 0);
          result.trials.push({ mobile, i, id: v.id, mode, ...row });
          console.log(
            mobile ? 'emulated' : 'desktop',
            i,
            v.id,
            mode,
            row.cold.body,
            Math.round(row.cold.ready),
          );
          fs.writeFileSync(dir + 'trials.json', JSON.stringify(result));
          await page.close();
        }
      }
    }
  }
}

async function verify(browser, url) {
  const page = await browser.newPage({ viewport: { width: 524, height: 332 } });
  await page.goto(url);
  const v = views[0];
  const status = await page.evaluate(async (v) => {
    const ctl = await runView('map', v, 'previous');
    const before = ctl.getLayer();
    const missing = await ctl.display('missing');
    if (!missing.fallback || before !== ctl.getLayer() || !ctl.map.hasLayer(before))
      throw Error('Lost base layer');
    const detail = await ctl.display('lean');
    const container = ctl.getLayer().getContainer();
    const visible =
      Number(getComputedStyle(container).opacity) === 0.5 &&
      [...container.querySelectorAll('canvas')].some((c) => {
        const rgba = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        return (
          Number(getComputedStyle(c).opacity) === 1 &&
          rgba.some((value, i) => i % 4 === 3 && value === 255)
        );
      });
    return (
      visible && !detail.fallback && !ctl.map.hasLayer(before) && ctl.map.hasLayer(ctl.getLayer())
    );
  }, v);
  assert.equal(status, true);
  await page.close();
  console.log('Fallback and swap passed');
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-precise-memory-info'],
  });
  const server = start();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  try {
    await verify(browser, url);
    if (process.argv[2] !== 'bench') await photos(browser, url);
    if (process.argv[2] !== 'photos') await benchmark(browser, url);
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
