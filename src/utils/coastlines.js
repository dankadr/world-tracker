import manifest from '../data/coastlines.json';

export function visibleCoastlines(tracker, zoom, bounds) {
  if (tracker === 'world' && zoom >= 10) return []; // Country pane has faded out.
  const intersects = ([w, s, e, n]) =>
    bounds.getWest() <= e &&
    bounds.getEast() >= w &&
    bounds.getNorth() >= s &&
    bounds.getSouth() <= n;
  return (manifest[tracker] || []).filter(
    (entry) => zoom >= entry.zoom && (entry.areas || [entry.bounds]).some(intersects),
  );
}

// WT1 stores the count followed by independent closed exterior rings.
// Each ring starts with its point count, then signed lon/lat deltas in microdegrees.
export function decodeRings(buffer, entry) {
  const bytes = new Uint8Array(buffer);
  let offset = 3;
  const invalid = () => {
    throw new Error('Invalid coastline data');
  };
  if (bytes[0] !== 87 || bytes[1] !== 84 || bytes[2] !== 49) invalid();
  function read() {
    let value = 0;
    for (let shift = 0; shift <= 28 && offset < bytes.length; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    invalid();
  }
  function delta() {
    const n = read();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }
  const [w, s, e, n] = entry.bounds;
  const count = read();
  if (count < (entry.indices?.length ?? 1)) invalid();
  const polygons = [];
  for (let p = 0; p < count; p++) {
    const size = read();
    if (size < 3 || 2 * size > bytes.length - offset) invalid();
    const ring = [];
    let x = 0,
      y = 0;
    for (let j = 0; j < size; j++) {
      x += delta();
      y += delta();
      const lon = x / 1e6,
        lat = y / 1e6;
      if (lon < w || lon > e || lat < s || lat > n) invalid();
      ring.push([lon, lat]);
    }
    ring.push(ring[0]);
    polygons.push([ring]);
  }
  if (offset !== bytes.length) invalid();
  return polygons;
}

// All indices refer to the immutable base. Loading groups in any order must
// produce the same geometry, including when some requests fail.
export function detailedCoordinates(feature, groups) {
  const original = feature.geometry.coordinates;
  if (!groups.length) return original;
  const replaced = new Set();
  const detailed = [];
  for (const [entry, polygons] of groups) {
    if (entry.id !== feature.properties.id) throw new Error('Coastline ID mismatch');
    if (!entry.indices) {
      if (groups.length !== 1 || polygons.length !== original.length) {
        throw new Error('Coastline part mismatch');
      }
      return polygons;
    }
    for (const index of entry.indices) {
      if (!original[index] || replaced.has(index)) throw new Error('Invalid coastline index');
      replaced.add(index);
    }
    detailed.push(...polygons);
  }
  return original.filter((_, i) => !replaced.has(i)).concat(detailed);
}

export async function fetchCoastline(entry, signal) {
  const response = await fetch('/assets/coastlines/' + entry.file, { signal });
  if (!response.ok) throw new Error('Coastline unavailable');
  return decodeRings(await response.arrayBuffer(), entry);
}
