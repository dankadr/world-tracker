// Run from repo root after npm run build and encode.cjs. No requests to the deployed app.
const { chromium, devices } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync, readdirSync, writeFileSync } = require('node:fs');
const z = require('node:zlib');
const { cpus } = require('node:os');
const dir = '.cache/341/';
const assets = new Map();
function asset(name, buf, type) {
  assets.set('/' + name, {
    type,
    body: z.brotliCompressSync(buf, { params: { [z.constants.BROTLI_PARAM_QUALITY]: 9 } }),
  });
}
function add(name, path, type = 'application/json') {
  asset(name, readFileSync(path), type);
}
const server = createServer((req, res) => {
  const item = assets.get(req.url.split('?')[0]);
  if (!item) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': item.type,
    'Content-Encoding': 'br',
    'Content-Length': item.body.length,
    'Cache-Control': 'public, max-age=3600',
  });
  res.end(item.body);
});

async function setup() {
  add('', 'dist/index.html', 'text/html');
  for (const f of readdirSync('dist/assets')) {
    if (/\.(js|css)$/.test(f))
      add(
        'assets/' + f,
        'dist/assets/' + f,
        f.endsWith('js') ? 'application/javascript' : 'text/css',
      );
  }
  add('leaflet.js', require.resolve('leaflet'), 'application/javascript');
  add('leaflet.css', require.resolve('leaflet/dist/leaflet.css'), 'text/css');
  add('topo.js', require.resolve('topojson-client'), 'application/javascript');
  asset(
    'lab',
    Buffer.from(
      '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/leaflet.css"><style>body{margin:0}#map{height:100vh}</style><div id="map"></div><script src="/leaflet.js"></script><script src="/topo.js"></script>',
    ),
    'text/html',
  );
  const files = Object.values(JSON.parse(readFileSync(dir + 'inventory.json'))).map(
    (x) => x.geoFile,
  );
  for (const file of files) add(file, 'src/data/' + file);
  for (const v of ['current', 'maximum', 'optimized-topo', 'overview-topo'])
    add(v, dir + 'japan-' + v + '.json');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return files;
}

async function pageFor(browser, mobile, url) {
  const context = await browser.newContext({
    ...(mobile ? devices['Pixel 5'] : { viewport: { width: 1366, height: 768 } }),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['https://*'] });
  if (mobile) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 80,
      downloadThroughput: 1500000,
      uploadThroughput: 375000,
    });
  }
  await page.addInitScript(() => {
    for (const k of [
      'swiss-tracker-guest',
      'swiss-tracker-onboarding-done',
      'onboarding-dismissed',
    ])
      localStorage.setItem(k, 'true');
    window.ready = new Promise((resolve) => {
      const mo = new MutationObserver(() => {
        if (document.querySelector('[data-country-id="ch"]')) {
          mo.disconnect();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(Math.round(performance.now()))),
          );
        }
      });
      mo.observe(document, { childList: true, subtree: true });
    });
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  return { context, page, cdp };
}

async function app(page) {
  await page.waitForSelector('[data-country-id="ch"]', { state: 'attached', timeout: 30000 });
  return page.evaluate(async () => {
    const ready = await window.ready;
    const js = performance
      .getEntriesByType('resource')
      .find((e) => e.name.includes('/assets/index-') && e.name.endsWith('.js'));
    return {
      ready,
      jsBytes: js.encodedBodySize,
      transferBytes: js.transferSize,
      jsDownload: Math.round(js.responseEnd - js.startTime),
      jsEnd: Math.round(js.responseEnd),
      heap: performance.memory.usedJSHeapSize,
    };
  });
}

async function trace({ file, canvas, animate, detail }) {
  const now = () => performance.now(),
    frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const map = L.map('map', {
    preferCanvas: canvas,
    zoomAnimation: false,
    fadeAnimation: false,
    zoomControl: false,
    attributionControl: false,
  });
  const center = file === 'usa.json' ? [44, -69] : file === 'world.json' ? [20, 0] : [32.89, 129.8];
  const z = file === 'world.json' ? 2 : file === 'usa.json' ? 4 : 5;
  map.setView(center, z);
  let layer;
  async function draw(path) {
    const start = now();
    const text = await (await fetch('/' + path)).text();
    const fetched = now(),
      doc = JSON.parse(text);
    const parsed = now();
    const data = doc.type === 'Topology' ? topojson.feature(doc, doc.objects.layer) : doc;
    const decoded = now();
    if (layer) map.removeLayer(layer);
    layer = L.geoJSON(data, { style: { weight: 0, fillOpacity: 0.5, fillColor: '#2B7A8C' } }).addTo(
      map,
    );
    const created = now();
    await frame();
    await frame();
    const entry = performance.getEntriesByName(location.origin + '/' + path).at(-1);
    return {
      file: path,
      load: fetched - start,
      parse: parsed - fetched,
      decode: decoded - parsed,
      create: created - decoded,
      ready: now() - start,
      bytes: entry.transferSize,
      heap: performance.memory.usedJSHeapSize,
    };
  }
  const row = await draw(file);
  if (animate) {
    map.setZoom(z + 3);
    if (detail) row.detail = await draw(detail);
    await frame();
    await frame();
    const times = [];
    let last = await frame();
    for (let i = 0; i < 60; i++) {
      if (i % 10 === 0) map.setZoom(z + 3 + ((i / 10) % 2));
      else map.panBy([i < 30 ? 9 : -9, 3], { animate: false });
      const stamp = await frame();
      times.push(stamp - last);
      last = stamp;
    }
    row.fps = 60000 / times.reduce((s, x) => s + x, 0);
    row.p95 = times.sort((a, b) => a - b)[56];
    row.slow = times.filter((t) => t > 34).length;
  }
  map.remove();
  return row;
}

async function run() {
  const files = await setup();
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-precise-memory-info'],
  });
  const results = {
    cpu: cpus()[0].model,
    chrome: browser.version(),
    decoderBr: assets.get('/topo.js').body.length,
  };
  const save = () => writeFileSync(dir + 'bench.json', JSON.stringify(results, null, 2));
  try {
    for (const mobile of [false, true]) {
      const name = mobile ? 'emulated' : 'desktop';
      const data = (results[name] = { app: [], files: [], trials: [] });
      for (let i = 0; i < 3; i++) {
        const { page, context } = await pageFor(browser, mobile, url + '/');
        const cold = await app(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        const warm = await app(page);
        data.app.push({ cold, warm });
        console.log(name, 'app', cold.ready, warm.ready);
        await context.close();
        save();
      }
      const { page, context, cdp } = await pageFor(browser, mobile, url + '/lab');
      for (const file of files) {
        await cdp.send('HeapProfiler.collectGarbage');
        data.files.push(await page.evaluate(trace, { file, canvas: false, animate: false }));
      }
      await context.close();
      save();
      const cases = [
        'current',
        'maximum',
        'optimized-topo',
        'overview-topo',
        'usa.json',
        'world.json',
      ];
      for (let i = 0; i < 3; i++)
        for (const file of [...cases.slice(i), ...cases.slice(0, i)]) {
          for (const canvas of i % 2 ? [true, false] : [false, true]) {
            const { context, page } = await pageFor(browser, mobile, url + '/lab');
            const args = {
              file,
              canvas,
              animate: true,
              detail: file === 'overview-topo' ? 'optimized-topo' : null,
            };
            const cold = await page.evaluate(trace, args);
            const warm = await page.evaluate(trace, { ...args, animate: false });
            data.trials.push({ i, canvas, cold, warm });
            console.log(name, i, file, canvas, Math.round(cold.fps));
            await context.close();
            save();
          }
        }
    }
  } finally {
    await browser.close();
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
