const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inventory, dp, encode } = require('./encode.cjs');
const doc = (features) => ({ type: 'FeatureCollection', features });
const polygon = (id, ring) => ({
  type: 'Feature',
  properties: { id, name: id },
  geometry: { type: 'Polygon', coordinates: [ring] },
});
const square = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
];

test('counts closed rings, holes and multipart boundaries individually', () => {
  const geo = doc([
    { geometry: { type: 'MultiPolygon', coordinates: [[square, square], [square]] } },
    polygon('b', square),
  ]);
  const stats = inventory(geo);
  assert.equal(stats.polygon.count, 3);
  assert.equal(stats.polygon.total, 20);
  assert.equal(stats.feature.count, 2);
  assert.equal(stats.feature.max, 15);
  assert.equal(stats.polygon.p95, 10);
});

test('simplification keeps bends and drops redundant samples', () => {
  assert.deepEqual(
    dp(
      [
        [0, 0],
        [1, 0],
        [2, 0],
        [2, 1],
      ],
      0.1,
    ),
    [
      [0, 0],
      [2, 0],
      [2, 1],
    ],
  );
});

test('shared arcs survive pack, decode and reversal, even for short rings', () => {
  const geo = doc([
    polygon('A', square),
    polygon('B', [
      [1, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 0],
    ]),
  ]);
  for (const method of ['optimized', 'vw']) {
    const { packed, decoded } = encode('japan', geo, method, 0.01);
    const [a, b] = packed.objects.layer.geometries.map((g) => g.arcs.flat());
    assert.ok(a.some((i) => b.includes(~i)));
    assert.deepEqual(
      decoded.features.map((f) => f.properties.id),
      ['A', 'B'],
    );
    for (const f of decoded.features) {
      const ring = f.geometry.coordinates[0];
      assert.ok(ring.length >= 4);
      assert.deepEqual(ring[0], ring.at(-1));
    }
  }
});

test('replaying original tolerance matches each sampled non-dissolved world ring', () => {
  const [current, maximum] = ['current', 'maximum'].map((v) =>
    require('../../.cache/341/world-' + v + '.json'),
  );
  maximum.features.forEach((f, i) => {
    if (f.properties.id === 'il') return assert.deepEqual(f, current.features[i]);
    const simplified = f.geometry.coordinates.map((poly) =>
      poly.map((ring) => {
        const points = dp(ring, 0.01);
        return points.length < 4 ? ring : points;
      }),
    );
    assert.deepEqual(simplified, current.features[i].geometry.coordinates);
  });
});

test('report rejects invalid overview, validates packed detail and preserves marking keys', () => {
  const checks = require('../../.cache/341/checks.json');
  assert.deepEqual(Object.keys(checks.pilot.world['overview-roundtrip'].invalid).sort(), [
    'jp',
    'no',
    'us',
  ]);
  for (const [key, variants] of Object.entries(checks.pilot)) {
    const current = require('../../.cache/341/' + key + '-current.json');
    const optimized = require('../../.cache/341/' + key + '-optimized-roundtrip.json');
    const marks = new Map(
      current.features.map((f, i) => [f.properties.id, { name: f.properties.name, index: i }]),
    );
    assert.deepEqual(
      optimized.features.map((f) => marks.get(f.properties.id)),
      current.features.map((f, index) => ({ name: f.properties.name, index })),
    );
    const result = variants['optimized-roundtrip'];
    assert.deepEqual(result.invalid, {});
    assert.deepEqual(result.overlap, []);
    assert.ok(result.differences.every((d) => d.partsDelta === 0 && d.holesDelta === 0));
  }
});
