import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { detailedCoordinates, fetchCoastline, visibleCoastlines } from '../utils/coastlines';
import manifest from '../data/coastlines.json';

const CREDIT =
  'Coasts adapted from <a href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2026.html">MLIT Japan 2026</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)';

// Update the existing Leaflet polygons so their hit targets, friend overlays,
// popups and hover styles all follow the same contour. Never edit tracker data.
export function attachCoastlines(map, tracker, data) {
  const entries = manifest[tracker];
  if (!entries || map.getZoom() == null) return;
  const features = new Set(data.features);
  const pending = new Map();
  const loaded = new Map();
  const rendered = new Map();
  const originals = new WeakMap();
  let credited = false;

  function apply(layer) {
    if (!features.has(layer.feature) || !(layer instanceof L.Polygon)) return;
    const detail = rendered.get(layer.feature.properties.id);
    if (detail) {
      if (!originals.has(layer)) originals.set(layer, layer.getLatLngs());
      layer.setLatLngs(detail);
    } else if (originals.has(layer)) {
      layer.setLatLngs(originals.get(layer));
      originals.delete(layer);
    }
  }

  function update(id) {
    const groups = entries
      .filter((entry) => entry.id === id && loaded.has(entry))
      .map((entry) => [entry, loaded.get(entry)]);
    if (groups.length) {
      const feature = data.features.find((f) => f.properties.id === id);
      const coordinates = detailedCoordinates(feature, groups);
      rendered.set(id, L.GeoJSON.coordsToLatLngs(coordinates, 2));
    } else {
      rendered.delete(id);
    }
    if (tracker === 'jp' && credited !== Boolean(rendered.size)) {
      credited = !credited;
      if (credited) map.attributionControl?.addAttribution(CREDIT);
      else map.attributionControl?.removeAttribution(CREDIT);
    }
    map.eachLayer((layer) => {
      if (layer.feature?.properties?.id === id) apply(layer);
    });
  }

  function sync() {
    const zoom = map.getZoom();
    if (!pending.size && !loaded.size && entries.every((e) => zoom < e.zoom)) return;
    const visible = new Set(visibleCoastlines(tracker, zoom, map.getBounds()));
    for (const [entry, request] of pending) {
      if (!visible.has(entry)) {
        request.abort();
        pending.delete(entry);
      }
    }
    const changed = new Set();
    for (const entry of loaded.keys()) {
      if (!visible.has(entry)) {
        loaded.delete(entry);
        changed.add(entry.id);
      }
    }
    changed.forEach(update);
    for (const entry of visible) {
      if (loaded.has(entry) || pending.has(entry)) continue;
      const request = new AbortController();
      pending.set(entry, request);
      fetchCoastline(entry, request.signal)
        .then((polygons) => {
          if (request.signal.aborted) return;
          loaded.set(entry, polygons);
          update(entry.id);
        })
        .catch(() => {
          // A failed optional download leaves the canonical layer in place.
          // A later move can retry without displaying a broken basemap.
          if (!request.signal.aborted) loaded.delete(entry);
        })
        .finally(() => {
          if (pending.get(entry) === request) pending.delete(entry);
        });
    }
  }

  const onAdd = ({ layer }) => apply(layer);
  map.on('layeradd', onAdd);
  map.on('moveend', sync);
  sync();
  return () => {
    map.off('moveend', sync);
    map.off('layeradd', onAdd);
    pending.forEach((request) => request.abort());
    rendered.clear();
    if (loaded.size) map.eachLayer(apply);
    if (credited) map.attributionControl?.removeAttribution(CREDIT);
  };
}

export default function CoastlineDetail({ tracker, data }) {
  const map = useMap();
  useEffect(() => attachCoastlines(map, tracker, data), [map, tracker, data]);
  return null;
}
