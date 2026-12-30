/**
 * Global Search Index
 *
 * Builds a flat array of SearchEntry objects from all data sources.
 * Lazy — only built on first call to getIndex(); cached until resetIndex()
 * is called (e.g. when visited data changes).
 */

import countriesConfig from '../config/countries.json';
import worldData from '../data/world.json';
import unescoSites from '../data/unesco-sites.json';

// Lazy-loaded region GeoJSON modules — imported dynamically so the index
// is only constructed when the user opens the search palette.
const GEO_MODULES = {
  'south-africa.json': () => import('../data/south-africa.json'),
  'cantons.json': () => import('../data/cantons.json'),
  'usa.json': () => import('../data/usa.json'),
  'us-parks.json': () => import('../data/us-parks.json'),
  'nyc.json': () => import('../data/nyc.json'),
  'tel-aviv.json': () => import('../data/tel-aviv.json'),
  'norway.json': () => import('../data/norway.json'),
  'canada.json': () => import('../data/canada.json'),
  'japan.json': () => import('../data/japan.json'),
  'australia.json': () => import('../data/australia.json'),
  'philippines.json': () => import('../data/philippines.json'),
  'brazil.json': () => import('../data/brazil.json'),
  'france.json': () => import('../data/france.json'),
  'germany.json': () => import('../data/germany.json'),
  'italy.json': () => import('../data/italy.json'),
  'spain.json': () => import('../data/spain.json'),
  'mexico.json': () => import('../data/mexico.json'),
  'uk.json': () => import('../data/uk.json'),
  'india.json': () => import('../data/india.json'),
  'new-zealand.json': () => import('../data/new-zealand.json'),
  'argentina.json': () => import('../data/argentina.json'),
  'greece.json': () => import('../data/greece.json'),
  'england.json': () => import('../data/england.json'),
  'capitals.json': () => import('../data/capitals.json'),
};

let cachedIndex = null;
let buildPromise = null;
let buildGeneration = 0;

/**
 * Reset the index cache (call when visited data changes).
 */
export function resetIndex() {
  buildGeneration += 1;
  cachedIndex = null;
  buildPromise = null;
}

/**
 * Returns the full search index, building it on first call.
 * @returns {Promise<SearchEntry[]>}
 */
export async function getIndex() {
  if (cachedIndex) return cachedIndex;
  if (buildPromise) return buildPromise;

  const generation = buildGeneration;
  const pendingBuild = _buildIndex().then((idx) => {
    if (generation === buildGeneration) {
      cachedIndex = idx;
    }
    return idx;
  });

  const trackedBuild = pendingBuild.finally(() => {
    if (buildPromise === trackedBuild) {
      buildPromise = null;
    }
  });

  buildPromise = trackedBuild;
  return buildPromise;
}

async function _buildIndex() {
  const entries = [];

  // ── World countries ──────────────────────────────────────────────────
  for (const feature of worldData.features) {
    const { id, name, continent } = feature.properties;
    entries.push({
      id: `world:${id}`,
      type: 'country',
      trackerId: id,
      regionId: null,
      label: name,
      sublabel: continent || 'World',
      flag: null,
      continent,
    });
  }

  // ── Tracker regions ───────────────────────────────────────────────────
  const trackerGeoResults = await Promise.all(
    countriesConfig.map(async (tracker) => {
      const loader = GEO_MODULES[tracker.geoFile];
      if (!loader) return { tracker, geo: null };

      try {
        const mod = await loader();
        return { tracker, geo: mod.default || mod };
      } catch {
        return { tracker, geo: null };
      }
    })
  );

  for (const { tracker, geo } of trackerGeoResults) {
    if (!geo?.features) continue;

    for (const feature of geo.features) {
      const { id, name } = feature.properties || {};
      if (!id || !name) continue;
      // Skip boroughs (sub-regions not shown as primary regions)
      if (feature.properties?.isBorough) continue;
      entries.push({
        id: `region:${tracker.id}:${id}`,
        type: 'region',
        trackerId: tracker.id,
        regionId: id,
        label: name,
        sublabel: `${tracker.name} · ${tracker.regionLabelSingular || tracker.regionLabel}`,
        flag: tracker.flag || null,
      });
      // Local-language alias (e.g. Tel Aviv nameHe) so search matches both names
      const { nameHe } = feature.properties || {};
      if (nameHe && nameHe !== name) {
        entries.push({
          id: `region:${tracker.id}:${id}:he`,
          type: 'region',
          trackerId: tracker.id,
          regionId: id,
          label: nameHe,
          sublabel: `${tracker.name} · ${name}`,
          flag: tracker.flag || null,
        });
      }
    }
  }

  // ── UNESCO sites ──────────────────────────────────────────────────────
  for (const site of unescoSites) {
    entries.push({
      id: `unesco:${site.id}`,
      type: 'unesco',
      trackerId: site.countryCode || null,
      regionId: null,
      label: site.name,
      sublabel: `UNESCO · ${site.country}`,
      flag: null,
      lat: site.lat,
      lng: site.lng,
    });
  }

  // ── Tracker shortcuts ─────────────────────────────────────────────────
  for (const tracker of countriesConfig) {
    entries.push({
      id: `tracker:${tracker.id}`,
      type: 'tracker',
      trackerId: tracker.id,
      regionId: null,
      label: tracker.name,
      sublabel: `Open ${tracker.name} tracker`,
      flag: tracker.flag || null,
    });
  }

  return entries;
}
