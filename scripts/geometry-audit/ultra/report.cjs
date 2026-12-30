const fs = require('node:fs');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const dir = '.cache/341/ultra/';
const out = 'docs/geometry-341/ultra/';
const views = require('./views.json');
const load = (name) => JSON.parse(fs.readFileSync(dir + name + '.json'));
const result = load('trials');
assert.equal(result.trials.length, 72);
const geometry = load('geometry'),
  verification = load('verification');
assert.equal(
  verification.tiles,
  Object.values(geometry.tiles).reduce((n, row) => n + row.files, 0),
);
fs.writeFileSync(
  out + 'checks.json',
  JSON.stringify({ ...geometry, ...verification }, null, 2) + '\n',
);
const median = (values) => values.slice().sort((a, b) => a - b)[1];
const summary = [
  '# Viewport experiments',
  '',
  'Times in ms. Transfer body sizes in bytes. Medians of three runs. See [methodology](README.md).',
  '',
];
const compare = [];
const data = [
  'mobile,run,view,mode,coldMs,warmMs,requests,coldBody,coldTransfer,warmTransfer,jsHeap,panExtraRequests,panExtraTransfer,panFPS,panP95ms,panSettledMs',
];
for (const t of result.trials) {
  const { mobile, i, id, mode, cold, warm, pan } = t;
  data.push(
    [
      mobile,
      i,
      id,
      mode,
      cold.ready,
      warm.ready,
      cold.tiles,
      cold.body,
      cold.transfer,
      warm.transfer,
      cold.heap,
      pan.tiles,
      pan.transfer,
      pan.fps,
      pan.p95,
      pan.settled,
    ]
      .map((x) => (typeof x === 'number' ? +x.toFixed(3) : x))
      .join(','),
  );
}
for (const mobile of [true, false]) {
  summary.push(
    mobile ? '## Emulated Pixel 5' : '## Desktop',
    '',
    'View | Mode | Requests | Br bytes | Cold | Warm | Pan FPS | Pan p95 | Pan extra bytes | Settled',
    '--- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---:',
  );
  for (const v of views)
    for (const mode of ['previous', 'lean', 'full']) {
      const r = result.trials.filter(
        (t) => t.id === v.id && t.mode === mode && t.mobile === mobile,
      );
      assert.deepEqual(
        r.map((t) => t.i),
        [0, 1, 2],
      );
      assert.ok(r.every((t) => t.warm.transfer === 0 && t.cold.body === r[0].cold.body));
      const med = (fn) => +median(r.map(fn)).toFixed(1);
      const cold = med((t) => t.cold.ready);
      summary.push(
        [
          v.id,
          mode,
          r[0].cold.tiles,
          r[0].cold.body,
          cold,
          med((t) => t.warm.ready),
          med((t) => t.pan.fps),
          med((t) => t.pan.p95),
          med((t) => t.pan.transfer),
          med((t) => t.pan.settled),
        ].join(' | '),
      );
      if (mode === 'lean' && mobile) {
        const encode = (side) =>
          'data:image/jpeg;base64,' +
          fs.readFileSync(dir + v.id + '-' + side + '.jpg').toString('base64');
        compare.push({
          id: v.id,
          z: v.z,
          a: encode('a'),
          b: encode('b'),
          ms: Math.round(cold),
          kb: Math.round(r[0].cold.body / 1000),
        });
      }
    }
  summary.push('');
}
fs.writeFileSync(out + 'performance.md', summary.join('\n'));
fs.writeFileSync(out + 'trials.csv', data.join('\n') + '\n');
const html = fs
  .readFileSync(__dirname + '/compare.html.in', 'utf8')
  .replace('/*EVIDENCE*/[]', () => JSON.stringify(compare));
const path = dir + 'World-Tracker-Ultra.html';
fs.writeFileSync(path, html);

async function test() {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const width of [390, 1366]) {
      const page = await browser.newPage({ viewport: { width, height: 920 } });
      await page.goto(pathToFileURL(path).href);
      for (const { id } of compare) {
        await page.locator('#' + id).click();
        await page.evaluate(async () => Promise.all([...document.images].map((i) => i.decode())));
        assert.equal(await page.locator('#' + id).getAttribute('aria-pressed'), 'true');
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
        );
      }
      await page.locator('#islands').click();
      const slider = page.locator('input');
      await slider.press('Home');
      assert.equal(
        await page.locator('#compare').evaluate((el) => el.style.getPropertyValue('--cut')),
        '0%',
      );
      await slider.press('End');
      assert.equal(
        await page.locator('#compare').evaluate((el) => el.style.getPropertyValue('--cut')),
        '100%',
      );
      await slider.click({ position: { x: width === 390 ? 180 : 400, y: 100 } });
      assert.ok(Math.abs(Number(await slider.inputValue()) - 50) < 4);
      await page.screenshot({ path: dir + 'ui-' + width + '.png', fullPage: true });
      await page.close();
      console.log('Comparison checks passed at ' + width + 'px');
    }
  } finally {
    await browser.close();
  }
}
if (process.argv.includes('--test'))
  test().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
