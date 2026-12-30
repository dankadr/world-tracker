const { chromium } = require('playwright');
const fs = require('node:fs');
const views = require('./views.json');
const tileURL = require('../../src/config/mapLayers.json').find((x) => x.id === 'streets').light;
const out = 'docs/geometry-341';
fs.mkdirSync(out, { recursive: true });

async function capture(browser, [slug, title, key, id, lat, lng, zoom]) {
  const faded = slug.endsWith('-faded');
  const alternate = slug === 'nagasaki-source';
  const page = await browser.newPage({ viewport: { width: 1080, height: 440 } });
  const tiles = new Map();
  await page.route('https://server.arcgisonline.com/**', async (route) => {
    const url = route.request().url();
    if (!tiles.has(url)) tiles.set(url, route.fetch({ maxRetries: 2 }));
    return route.fulfill({ response: await tiles.get(url) });
  });
  await page.setContent(`<style>
    * {box-sizing:border-box}body {margin:0;background:#fff;color:#18374a;font:15px Arial}
    header, footer {display:flex;justify-content:space-between;align-items:center;padding:0 18px}
    header {height:64px;font-size:22px;font-weight:700}
    header span {font:14px Arial;color:#526d7b}
    main {display:flex;gap:8px;padding:0 12px}
    main div.frame {width:524px;height:332px;position:relative;overflow:hidden;border-radius:7px}
    section {height:100%}
    b {position:absolute;z-index:800;left:12px;top:12px;color:white;background:#173549;padding:8px 12px;border-radius:5px}
    b.new {background:#006c69} footer {height:44px;font-size:11px;color:#486173}
    </style><header>${title}<span>Streets  ·  z${zoom}  ·  ${lat}, ${lng}</span></header>
    <main><div class="frame"><b>${alternate ? 'Natural Earth · optimized' : 'Current'}</b><section id="a"></section></div>
    <div class="frame"><b class="new">${alternate ? 'geoBoundaries · OSM (2017)' : id === 'il' ? 'Same source' : 'Optimized detail'}</b><section id="b"></section></div></main>
    <footer>Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, © OpenStreetMap contributors, GIS User Community</footer>`);
  await page.addStyleTag({ path: require.resolve('leaflet/dist/leaflet.css') });
  await page.addScriptTag({ path: require.resolve('leaflet') });
  const shapes = ['current', 'optimized-roundtrip'].map((v) =>
    JSON.parse(fs.readFileSync('.cache/341/' + key + '-' + v + '.json')).features.find(
      (f) => f.properties.id === id,
    ),
  );
  if (alternate) {
    shapes[0] = shapes[1];
    shapes[1] = JSON.parse(fs.readFileSync('.cache/341/gb.json')).features.find(
      (f) => f.properties.shapeISO === 'JP-42',
    );
  }
  await page.evaluate(
    async ({ shapes, lat, lng, zoom, tileURL, faded }) => {
      await Promise.all(
        shapes.map(
          (shape, i) =>
            new Promise((resolve, reject) => {
              const map = L.map(i ? 'b' : 'a', {
                zoomControl: false,
                attributionControl: false,
                fadeAnimation: false,
              }).setView([lat, lng], zoom);
              L.tileLayer(tileURL)
                .on('tileerror', (e) => reject(Error(e.tile.src)))
                .on('load', () => resolve())
                .addTo(map);
              L.geoJSON(shape, {
                style: {
                  weight: 0,
                  fillColor: '#2B7A8C',
                  fillOpacity: faded ? (0.5 * (10 - zoom)) / 4 : 0.5,
                },
              }).addTo(map);
            }),
        ),
      );
    },
    { shapes, lat, lng, zoom, tileURL, faded },
  );
  await page.screenshot({ path: out + '/' + slug + '.jpg', quality: 91 });
  await page.close();
  console.log(slug, tiles.size);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const comparison = views.find((v) => v[0] === 'nagasaki').slice();
    comparison[0] = 'nagasaki-source';
    comparison[1] = 'Nagasaki · © OpenStreetMap contributors · ODbL 1.0';
    const faded = views
      .filter((v) => v[2] === 'world')
      .map(([slug, title, ...rest]) => [slug + '-faded', title + ' · normal fade', ...rest]);
    for (const view of [...views, comparison, ...faded]) {
      if (process.argv.length <= 2 || process.argv.slice(2).includes(view[0]))
        await capture(browser, view);
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
