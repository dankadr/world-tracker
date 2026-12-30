import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import L from 'leaflet';
import { attachCoastlines } from '../CoastlineDetail';
import { decodeRings, detailedCoordinates, visibleCoastlines } from '../../utils/coastlines';
import layers from '../../data/coastlines.json';
import japan from '../../data/japan.json';
import world from '../../data/world.json';
import { findRegion } from '../../utils/geo';

const bytes = (entry) => readFileSync('public/assets/coastlines/' + entry.file);
const nagasaki = japan.features.find((f) => f.properties.id === '42');
const camera = L.latLngBounds([32.72, 129.83], [32.76, 129.9]);
const harbor = layers.jp[0];

afterEach(() => vi.unstubAllGlobals());

it('checks every asset against its hash, tracker ID, counts and coordinate bounds', () => {
  for (const [tracker, data] of [
    ['jp', japan],
    ['world', world],
  ]) {
    for (const entry of layers[tracker]) {
      const feature = data.features.find((f) => f.properties.id === entry.id);
      const payload = bytes(entry);
      expect(entry.file).toContain(createHash('sha256').update(payload).digest('hex').slice(0, 12));
      const polygons = decodeRings(payload, entry);
      const result = detailedCoordinates(feature, [[entry, polygons]]);
      expect(result.length).toBeGreaterThanOrEqual(feature.geometry.coordinates.length);
      expect(
        result.every(
          ([ring]) =>
            ring.length >= 4 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1],
        ),
      ).toBe(true);
    }
  }
});

it('leaves all original IDs and the land boundary with Saga intact, with water at the port', () => {
  const original = nagasaki.geometry.coordinates;
  const groups = layers.jp.map((entry) => [entry, decodeRings(bytes(entry), entry)]);
  const coordinates = detailedCoordinates(nagasaki, groups);
  expect(coordinates.length).toBeGreaterThan(2000);
  const mainland = coordinates[0][0];
  const edge = original[0][0].slice(85);
  for (let i = 0; i < edge.length - 1; i++) {
    const pos = mainland.findIndex(([x, y]) => x === edge[i][0] && y === edge[i][1]);
    expect(pos).toBeGreaterThanOrEqual(0);
    expect([
      mainland[(pos + 1) % (mainland.length - 1)],
      mainland[(pos + mainland.length - 2) % (mainland.length - 1)],
    ]).toContainEqual(edge[i + 1]);
  }
  const upgraded = { features: [{ ...nagasaki, geometry: { type: 'MultiPolygon', coordinates } }] };
  expect(findRegion(32.735, 129.866, { features: [nagasaki] })?.id).toBe('42');
  expect(findRegion(32.735, 129.866, upgraded)).toBeNull();
  expect(findRegion(32.749, 129.878, upgraded)?.id).toBe('42');
  expect(nagasaki.geometry.coordinates).toBe(original);
  expect(original).toHaveLength(12);
});

it('does not load detail at startup, outside coverage, or under a hidden world pane', () => {
  expect(visibleCoastlines('world', 2, camera)).toEqual([]);
  expect(visibleCoastlines('world', 10, camera)).toEqual([]);
  expect(visibleCoastlines('jp', 9, camera)).toEqual([]);
  expect(visibleCoastlines('jp', 14, camera)).toEqual([harbor]);
  expect(visibleCoastlines('world', 8, camera).map((f) => f.id)).toEqual(['jp']);
  expect(visibleCoastlines('world', 8, L.latLngBounds([-35, -65], [-34, -64]))).toEqual([]);
  expect(visibleCoastlines('ch', 12, camera)).toEqual([]);
});

it('rejects truncated, out-of-range and trailing data', () => {
  const valid = bytes(harbor);
  for (const input of [
    valid.subarray(0, 8),
    valid.subarray(0, -1),
    Buffer.concat([valid, Buffer.from([0])]),
  ]) {
    expect(() => decodeRings(input, harbor)).toThrow();
  }
  expect(() => decodeRings(valid, { ...harbor, bounds: [0, 0, 1, 1] })).toThrow();
});

function fixture() {
  const map = new L.Evented();
  let zoom = 14;
  const layers = [];
  map.getZoom = () => zoom;
  map.getBounds = () => camera;
  map.eachLayer = (fn) => layers.forEach(fn);
  map.attributionControl = { addAttribution: vi.fn(), removeAttribution: vi.fn() };
  const add = () => {
    const layer = L.geoJSON(nagasaki).getLayers()[0];
    layers.push(layer);
    map.fire('layeradd', { layer });
    return layer;
  };
  const layer = add();
  const before = layer.getLatLngs().length;
  const stop = attachCoastlines(map, 'jp', japan);
  return {
    map,
    layer,
    add,
    before,
    stop,
    move: (z) => {
      zoom = z;
      map.fire('moveend');
    },
  };
}

const response = () => ({
  ok: true,
  arrayBuffer: async () => Uint8Array.from(bytes(harbor)).buffer,
});
describe('Leaflet detail lifecycle', () => {
  it('keeps the same clickable polygon and updates overlays and remounts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response()),
    );
    const { map, layer, add, before, stop, move } = fixture();
    const click = vi.fn();
    layer.on('click', click);
    move(14);
    await vi.waitFor(() => expect(layer.getLatLngs().length).toBeGreaterThan(before));
    expect(fetch).toHaveBeenCalledTimes(1);
    const overlay = add();
    expect(overlay.getLatLngs().length).toBe(layer.getLatLngs().length);
    layer.fire('click');
    expect(click).toHaveBeenCalledOnce();
    expect(layer.feature).toBe(nagasaki);
    move(5);
    expect(overlay.getLatLngs()).toHaveLength(before);
    expect(layer.getLatLngs()).toHaveLength(before);
    expect(map.attributionControl.removeAttribution).toHaveBeenCalledOnce();
    stop();
  });
  it('ignores a late response and cleans up listeners on tracker changes', async () => {
    let resolve;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      ),
    );
    const { layer, before, move, stop } = fixture();
    move(5);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    resolve(response());
    stop();
    move(14);
    await new Promise((r) => setTimeout(r, 0));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(layer.getLatLngs()).toHaveLength(before);
  });
  it('retains the base geometry after a failed request and retries on move', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(response()),
    );
    const { layer, before, move, stop } = fixture();
    await new Promise((r) => setTimeout(r, 0));
    expect(layer.getLatLngs()).toHaveLength(before);
    move(13);
    await vi.waitFor(() => expect(layer.getLatLngs().length).toBeGreaterThan(before));
    stop();
    expect(layer.getLatLngs()).toHaveLength(before);
  });
});

it('retains each untouched base ring for every partial set and rejects conflicting replacements', () => {
  const groups = layers.jp.map((entry) => [entry, decodeRings(bytes(entry), entry)]);
  const base = nagasaki.geometry.coordinates;
  for (let mask = 0; mask < 2 ** groups.length; mask++) {
    const selected = groups.filter((_, i) => mask & (1 << i));
    const used = new Set(selected.flatMap(([entry]) => entry.indices));
    const mixed = detailedCoordinates(nagasaki, selected);
    base.forEach((p, i) => expect(mixed.includes(p)).toBe(!used.has(i)));
    expect(mixed.length).toBe(
      base.length - used.size + selected.reduce((sum, [, parts]) => sum + parts.length, 0),
    );
  }
  expect(() => detailedCoordinates(nagasaki, [groups[0], groups[0]])).toThrow();
  expect(() =>
    detailedCoordinates(
      japan.features.find((f) => f.properties.id === '41'),
      groups,
    ),
  ).toThrow();
});

it('restores the exact world polygon when the country pane disappears', async () => {
  const country = world.features.find((f) => f.properties.id === 'jp');
  const layer = L.geoJSON(country).getLayers()[0];
  const original = layer.getLatLngs();
  const entry = layers.world.find((e) => e.id === 'jp');
  const map = new L.Evented();
  let zoom = 8;
  map.getZoom = () => zoom;
  map.getBounds = () => camera;
  map.eachLayer = (fn) => fn(layer);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes(entry) })),
  );
  const stop = attachCoastlines(map, 'world', world);
  await vi.waitFor(() =>
    expect(layer.getLatLngs()[0][0].length).toBeGreaterThan(original[0][0].length),
  );
  zoom = 10;
  map.fire('moveend');
  expect(layer.getLatLngs()).toEqual(original);
  stop();
});
