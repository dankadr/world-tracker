// Display-only diagnostic renderer. Coordinates are integer deltas from the tile origin.
function paint(canvas, tile, zoom) {
  const ctx = canvas.getContext('2d');
  const scale = canvas.width / 2 ** (37 - zoom);
  for (const [code, rings] of Object.entries(tile)) {
    if (code !== '42' && code !== '41') throw Error('Unexpected tracker key');
    if (code === '41') continue; // leave Saga unmarked
    ctx.fillStyle = '#2B7A8C';
    // Each ring is an exterior. The generator rejects interior rings.
    for (const ring of rings) {
      ctx.beginPath();
      let x = 0,
        y = 0;
      for (let i = 0; i < ring.length; i += 2) {
        x += ring[i];
        y += ring[i + 1];
        if (!i) ctx.moveTo(x * scale, y * scale);
        else ctx.lineTo(x * scale, y * scale);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
}
const Detail = L.GridLayer.extend({
  createTile({ x, y, z }, done) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512 * window.devicePixelRatio;
    fetch('/' + this.options.variant + '-' + z + '-' + x + '-' + y + '.json')
      .then((response) => {
        if (!response.ok) throw Error('Outside pilot coverage');
        return response.json();
      })
      .then((data) => {
        paint(tile, data, z);
        done(null, tile);
      })
      .catch((err) => done(err, tile));
    return tile;
  },
});

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

async function runView(element, v, mode, base) {
  const map = L.map(element, {
    attributionControl: false,
    zoomControl: false,
    zoomAnimation: false,
    fadeAnimation: false,
    dragging: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    touchZoom: false,
    keyboard: false,
    boxZoom: false,
  }).setView([v.lat, v.lng], v.z);
  if (base)
    await new Promise((resolve, reject) =>
      L.tileLayer(base)
        .once('load', () => resolve())
        .once('tileerror', (event) => reject(Error(event.tile.src)))
        .addTo(map),
    );
  let active = null;
  const fallback = async () => {
    const topology = await (await fetch('/previous.json')).json();
    const doc = topojson.feature(topology, topology.objects.layer);
    return L.geoJSON(doc, {
      filter: (f) => f.properties.id === '42',
      style: { weight: 0, fillColor: '#2B7A8C', fillOpacity: 0.5 },
    }).addTo(map);
  };
  async function display(variant) {
    const start = performance.now();
    if (variant === 'previous') active = await fallback();
    else {
      const next = new Detail({ variant, tileSize: 512, opacity: 0, keepBuffer: 0, noWrap: true });
      let failed = false;
      next.on('tileerror', () => {
        failed = true;
      });
      await new Promise((resolve) => next.once('load', () => resolve()).addTo(map));
      if (failed) {
        map.removeLayer(next);
        if (!active) active = await fallback();
        return { fallback: true };
      }
      if (active) map.removeLayer(active);
      // Leaflet setOpacity would start a 200 ms fade on each just-loaded tile.
      next.getContainer().style.opacity = '0.5';
      active = next;
    }
    await frame();
    await frame();
    const entries = performance
      .getEntriesByType('resource')
      .filter((e) => e.startTime >= start && e.name.endsWith('.json'));
    return {
      ready: performance.now() - start,
      tiles: entries.length,
      body: entries.reduce((n, e) => n + e.encodedBodySize, 0),
      transfer: entries.reduce((n, e) => n + e.transferSize, 0),
      heap: performance.memory.usedJSHeapSize,
    };
  }
  const initial = await display(mode);
  return { map, initial, display, getLayer: () => active };
}
