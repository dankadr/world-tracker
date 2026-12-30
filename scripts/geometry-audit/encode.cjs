const fs = require('node:fs');
const z = require('node:zlib');
const assert = require('node:assert/strict');
const { topology } = require('topojson-server');
const { feature, quantize } = require('topojson-client');
const { presimplify, simplify } = require('topojson-simplify');
const dir = '.cache/341/';
const read = (file) => JSON.parse(fs.readFileSync(file));
const write = (name, obj) => fs.writeFileSync(dir + name + '.json', JSON.stringify(obj));

function sizes(bytes) {
  return {
    raw: Buffer.byteLength(bytes),
    gzip: z.gzipSync(bytes, { level: 9 }).length,
    br: z.brotliCompressSync(bytes, { params: { [z.constants.BROTLI_PARAM_QUALITY]: 9 } }).length,
  };
}
function distribution(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const p = (fraction) => sorted[Math.ceil(fraction * sorted.length) - 1];
  const total = sorted.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    total,
    mean: +(total / values.length).toFixed(1),
    min: sorted[0],
    p50: p(0.5),
    p90: p(0.9),
    p95: p(0.95),
    p99: p(0.99),
    max: p(1),
  };
}
function inventory(doc) {
  const counts = doc.features.map(({ geometry: g }) => {
    assert.ok(['Polygon', 'MultiPolygon'].includes(g.type));
    return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((poly) =>
      poly.reduce((sum, ring) => sum + ring.length, 0),
    );
  });
  return {
    polygon: distribution(counts.flat()),
    feature: distribution(counts.map((a) => a.reduce((x, y) => x + y, 0))),
  };
}
// Simplify each shared arc once. Protect small standalone rings from collapse.
function dp(points, tolerance) {
  if (points.length <= 2) return points;
  const [x, y] = points[0],
    dx = points.at(-1)[0] - x,
    dy = points.at(-1)[1] - y;
  let max = tolerance * tolerance,
    split = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const u = points[i][0] - x,
      v = points[i][1] - y;
    const t = Math.min(1, Math.max(0, (u * dx + v * dy) / (dx * dx + dy * dy || 1)));
    const d = (u - t * dx) ** 2 + (v - t * dy) ** 2;
    if (d > max) {
      max = d;
      split = i;
    }
  }
  return split
    ? dp(points.slice(0, split + 1), tolerance)
        .slice(0, -1)
        .concat(dp(points.slice(split), tolerance))
    : [points[0], points.at(-1)];
}
function reduced(topo, tolerance, method) {
  const arcs =
    method === 'vw'
      ? simplify(presimplify(topo), tolerance ** 2).arcs
      : topo.arcs.map((a) => dp(a, tolerance));
  return { ...topo, arcs: arcs.map((a, i) => (a.length < 4 ? topo.arcs[i] : a)) };
}
function encode(key, doc, method, tol) {
  const topo = topology({ layer: doc });
  const small = tol ? reduced(topo, tol, method) : topo;
  // No simplification of the existing Israel dissolve, even for the low zoom test.
  const control = topo.objects.layer.geometries.find(
    (g) => key === 'world' && g.properties.id === 'il',
  );
  if (control)
    for (const ref of control.arcs.flat(Infinity)) {
      const index = ref < 0 ? ~ref : ref;
      small.arcs[index] = topo.arcs[index];
    }
  const packed = quantize(small, key === 'world' ? 100000001 : 10000001);
  const decoded = feature(packed, packed.objects.layer);
  assert.deepEqual(
    decoded.features.map((f) => f.properties),
    doc.features.map((f) => f.properties),
  );
  return { packed, decoded };
}
function main() {
  const layers = [
    { id: 'world', geoFile: 'world.json' },
    ...read('src/config/countries.json').filter((c) => !c.pointMode),
  ];
  const stats = {};
  for (const { id, geoFile } of layers) {
    const buf = fs.readFileSync('src/data/' + geoFile);
    stats[id] = { geoFile, ...inventory(JSON.parse(buf)), ...sizes(buf) };
  }
  write('inventory', stats);
  const results = {};
  for (const key of ['world', 'japan', 'argentina', 'nyc']) {
    const current = read(dir + key + '-current.json'),
      maximum = read(dir + key + '-maximum.json');
    const tol = { world: 0.001, japan: 0.0005, argentina: 0.0005, nyc: 0.00001 }[key];
    const out = (results[key] = {});
    for (const [method, threshold] of [
      ['current', 0],
      ['maximum', 0],
      ['optimized', tol],
      ['vw', tol],
      ['overview', tol * 6],
    ]) {
      const data = method === 'current' ? current : maximum;
      const { packed, decoded } = encode(key, data, method, threshold);
      const raw = threshold ? decoded : data;
      const name = key + '-' + method;
      if (threshold) write(name, raw);
      write(name + '-topo', packed);
      write(name + '-roundtrip', decoded);
      out[method] = {
        threshold,
        points: inventory(raw).polygon.total,
        geo: sizes(JSON.stringify(raw)),
        topo: sizes(JSON.stringify(packed)),
      };
    }
  }
  write('sizes', results);
  const osm = read(dir + 'gb.json').features.find((f) => f.properties.shapeISO === 'JP-42');
  const gb = { type: 'FeatureCollection', features: [osm] };
  const { packed, decoded } = encode('japan', gb, 'optimized', 0.0005);
  write('nag-osm-dp', decoded);
  write('nag-sizes', {
    original: sizes(JSON.stringify(gb)),
    packed: sizes(JSON.stringify(packed)),
    points: inventory(decoded).polygon.total,
  });
}
if (require.main === module) main();
module.exports = { dp, inventory, encode, sizes };
