#!/usr/bin/env node
// scripts/process-geodata.cjs
// Usage: node scripts/process-geodata.cjs <country-key>
// Most keys read scripts/ne_10m_admin_1_states_provinces.geojson and output
// src/data/<key>.json. The `se` key instead fetches its pinned Natural Earth
// source (see SWEDEN_SOURCE below), so src/data/sweden.json is reproducible
// byte-for-byte; set NE_ADMIN1_PATH to a local copy of that exact file to
// run it offline (the SHA-256 check still applies).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Country configs: filter selects features, idFn produces the region ID, nameFn produces display name
const CONFIGS = {
  usa: {
    filter: f => f.properties.adm0_a3 === 'USA',
    idFn: p => (p.iso_3166_2 || '').replace('US-', ''),
    nameFn: p => p.name,
    out: 'usa.json',
  },
  no: {
    filter: f => f.properties.adm0_a3 === 'NOR' && (f.properties.iso_3166_2 || '') !== 'NO-X01~',
    idFn: p => (p.iso_3166_2 || '').replace('NO-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'norway.json',
  },
  fr: {
    // Metropolitan France only (exclude overseas territories) — aggregate departments into 13 regions
    // Exclude overseas by region_cod prefix (FR-GUF=Guyane, FR-MTQ=Martinique, FR-GUA=Guadeloupe, FR-LRE=Réunion, FR-MAY=Mayotte)
    filter: f => f.properties.adm0_a3 === 'FRA' && !['FR-GUF','FR-MTQ','FR-GUA','FR-LRE','FR-MAY'].includes(f.properties.region_cod),
    groupBy: p => p.region,
    groupIdFn: p => (p.region_cod || '').replace('FR-', '').trim(),
    groupNameFn: p => p.region,
    out: 'france.json',
  },
  de: {
    filter: f => f.properties.adm0_a3 === 'DEU',
    idFn: p => (p.iso_3166_2 || '').replace('DE-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'germany.json',
  },
  it: {
    // Aggregate provinces into 20 regions, use region_cod for ID (e.g. IT-23 -> 23)
    filter: f => f.properties.adm0_a3 === 'ITA',
    groupBy: p => p.region,
    groupIdFn: p => (p.region_cod || '').replace('IT-', ''),
    groupNameFn: p => p.region,
    out: 'italy.json',
  },
  es: {
    // Aggregate provinces into 17 autonomous communities + Ceuta + Melilla (19 total)
    // Ceuta region_cod and Melilla region_cod are both ES.CE, so use code_hasc for those two
    filter: f => f.properties.adm0_a3 === 'ESP',
    groupBy: p => p.region,
    groupIdFn: p => p.region === 'Melilla'
      ? (p.code_hasc || '').replace('ES.', '')
      : (p.region_cod || '').replace('ES.', ''),
    groupNameFn: p => p.region,
    out: 'spain.json',
  },
  mx: {
    // Exclude null/placeholder features (iso_3166_2 ending in ~)
    filter: f => f.properties.adm0_a3 === 'MEX' && !(f.properties.iso_3166_2 || '').endsWith('~'),
    idFn: p => (p.iso_3166_2 || '').replace('MX-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'mexico.json',
  },
  en: {
    // England — group districts by the 9 official English regions
    filter: f => f.properties.adm0_a3 === 'GBR' && ['North East','North West','Yorkshire and the Humber','East Midlands','West Midlands','East','Greater London','South East','South West'].includes(f.properties.region),
    groupBy: p => p.region,
    groupIdFn: p => p.region.replace(/ /g, '-').replace(/[^A-Za-z0-9-]/g, ''),
    groupNameFn: p => p.region,
    out: 'england.json',
  },
  gb: {
    // UK — group districts into 4 constituent countries
    filter: f => f.properties.adm0_a3 === 'GBR',
    groupBy: p => {
      const eng = ['North East','North West','Yorkshire and the Humber','East Midlands','West Midlands','East','Greater London','South East','South West'];
      const scot = ['Eastern','South Western','Highlands and Islands','North Eastern'];
      const wales = ['West Wales and the Valleys','East Wales'];
      if (eng.includes(p.region)) return 'England';
      if (scot.includes(p.region)) return 'Scotland';
      if (wales.includes(p.region)) return 'Wales';
      if (p.region === 'Northern Ireland') return 'Northern Ireland';
      return null;
    },
    groupIdFn: p => {
      const eng = ['North East','North West','Yorkshire and the Humber','East Midlands','West Midlands','East','Greater London','South East','South West'];
      const scot = ['Eastern','South Western','Highlands and Islands','North Eastern'];
      const wales = ['West Wales and the Valleys','East Wales'];
      if (eng.includes(p.region)) return 'ENG';
      if (scot.includes(p.region)) return 'SCT';
      if (wales.includes(p.region)) return 'WLS';
      if (p.region === 'Northern Ireland') return 'NIR';
      return '';
    },
    groupNameFn: p => {
      const eng = ['North East','North West','Yorkshire and the Humber','East Midlands','West Midlands','East','Greater London','South East','South West'];
      const scot = ['Eastern','South Western','Highlands and Islands','North Eastern'];
      const wales = ['West Wales and the Valleys','East Wales'];
      if (eng.includes(p.region)) return 'England';
      if (scot.includes(p.region)) return 'Scotland';
      if (wales.includes(p.region)) return 'Wales';
      if (p.region === 'Northern Ireland') return 'Northern Ireland';
      return '';
    },
    out: 'uk.json',
  },
  in: {
    filter: f => f.properties.adm0_a3 === 'IND',
    idFn: p => (p.iso_3166_2 || '').replace('IN-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'india.json',
  },
  nz: {
    // Only mainland regions: North Island and South Island (16 regional councils + unitary authorities)
    filter: f => f.properties.adm0_a3 === 'NZL' && ['North Island','South Island'].includes(f.properties.region),
    idFn: p => (p.iso_3166_2 || '').replace('NZ-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'new-zealand.json',
  },
  se: {
    filter: f => f.properties.adm0_a3 === 'SWE',
    idFn: p => (p.iso_3166_2 || '').replace('SE-', ''),
    nameFn: p => p.name_en || p.name,
    out: 'sweden.json',
  },
};

// ─── Sweden: pinned source, raw shared-edge topology ────────────────────────
// Natural Earth 1:10m Admin-1, release v5.1.2 (public domain; terms:
// https://www.naturalearthdata.com/about/terms-of-use/). The source
// worldview is preserved as-is: geometry is copied verbatim — no per-feature
// simplification, rounding or ring repair — because adjacent counties share
// exact boundary segments in the source, and simplifying each feature on its
// own is what produced hundreds of proper boundary crossings between
// neighbours. Feature ids/names and all offshore polygons are unchanged.
// Regeneration is deterministic: pinned URL + source SHA-256 below, features
// sorted by name, and src/config/__tests__/sweden.test.js pins the SHA-256 of
// the generated src/data/sweden.json.
const SWEDEN_SOURCE = {
  version: 'v5.1.2',
  url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson',
  sha256: '22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5',
};
const SWEDEN_EXPECTED_IDS = [
  'AB', 'AC', 'BD', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'K',
  'M', 'N', 'O', 'S', 'T', 'U', 'W', 'X', 'Y', 'Z',
];
// Exact count for the pinned source: boundary segments owned by two counties.
const SWEDEN_SHARED_SEGMENTS = 1680;

function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function featureSegments(feature) {
  const segments = [];
  for (const poly of collectPolygons(feature.geometry)) {
    for (const ring of poly) {
      for (let i = 0; i + 1 < ring.length; i++) segments.push([ring[i], ring[i + 1]]);
    }
  }
  return segments;
}

function orient(a, b, c) {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
}

function segmentsProperlyCross([a, b], [c, d]) {
  return orient(a, b, c) * orient(a, b, d) < 0
    && orient(c, d, a) * orient(c, d, b) < 0;
}

function validateSweden(features) {
  const ids = features.map(f => f.properties.id).sort();
  if (JSON.stringify(ids) !== JSON.stringify(SWEDEN_EXPECTED_IDS)) {
    throw new Error(`Sweden: expected ids ${SWEDEN_EXPECTED_IDS}, got ${ids}`);
  }
  const segmentOwners = new Map();
  const segmentsByFeature = features.map(featureSegments);
  features.forEach((feature, fi) => {
    for (const poly of collectPolygons(feature.geometry)) {
      for (const ring of poly) {
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (ring.length < 4 || first[0] !== last[0] || first[1] !== last[1]) {
          throw new Error(`Sweden: unclosed ring in ${feature.properties.id}`);
        }
      }
    }
    for (const [a, b] of segmentsByFeature[fi]) {
      const ends = [a, b].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      const segKey = ends.map(pt => pt.join(',')).join('|');
      if (!segmentOwners.has(segKey)) segmentOwners.set(segKey, new Set());
      segmentOwners.get(segKey).add(feature.properties.id);
    }
  });
  let shared = 0;
  for (const owners of segmentOwners.values()) {
    if (owners.size > 2) {
      throw new Error(`Sweden: segment owned by ${[...owners]}, expected at most 2 counties`);
    }
    if (owners.size === 2) shared++;
  }
  if (shared !== SWEDEN_SHARED_SEGMENTS) {
    throw new Error(`Sweden: expected ${SWEDEN_SHARED_SEGMENTS} shared boundary segments, got ${shared}`);
  }
  for (let i = 0; i < features.length; i++) {
    for (let j = i + 1; j < features.length; j++) {
      for (const segA of segmentsByFeature[i]) {
        for (const segB of segmentsByFeature[j]) {
          const [a, b] = segA;
          const [c, d] = segB;
          if (Math.max(a[0], b[0]) < Math.min(c[0], d[0])
            || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
            || Math.max(a[1], b[1]) < Math.min(c[1], d[1])
            || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
          if (segmentsProperlyCross(segA, segB)) {
            throw new Error(
              `Sweden: boundary crossing between ${features[i].properties.id} and ${features[j].properties.id}`);
          }
        }
      }
    }
  }
}

async function generateSweden() {
  let bytes;
  if (process.env.NE_ADMIN1_PATH) {
    bytes = fs.readFileSync(process.env.NE_ADMIN1_PATH);
  } else {
    const resp = await fetch(SWEDEN_SOURCE.url);
    if (!resp.ok) throw new Error(`Sweden: source download failed (${resp.status})`);
    bytes = Buffer.from(await resp.arrayBuffer());
  }
  const digest = sha256Hex(bytes);
  if (digest !== SWEDEN_SOURCE.sha256) {
    throw new Error(
      `Sweden: source SHA-256 mismatch for Natural Earth ${SWEDEN_SOURCE.version}: `
      + `expected ${SWEDEN_SOURCE.sha256}, got ${digest}`);
  }
  const raw = JSON.parse(bytes.toString('utf8'));
  const features = raw.features
    .filter(CONFIGS.se.filter)
    .map(f => ({
      type: 'Feature',
      properties: {
        id: CONFIGS.se.idFn(f.properties),
        name: CONFIGS.se.nameFn(f.properties),
      },
      geometry: f.geometry,
    }))
    .sort((a, b) => (a.properties.name < b.properties.name ? -1 : 1));
  validateSweden(features);
  return features;
}

const key = process.argv[2];
if (!key || !CONFIGS[key]) {
  console.error(`Usage: node scripts/process-geodata.cjs <key>`);
  console.error(`Keys: ${Object.keys(CONFIGS).join(', ')}`);
  process.exit(1);
}

const config = CONFIGS[key];

function writeOutput(features) {
  const output = { type: 'FeatureCollection', features };
  const serialized = JSON.stringify(output);
  const outPath = path.join(__dirname, '..', 'src', 'data', config.out);
  fs.writeFileSync(outPath, serialized);
  const sizeKB = Math.round(serialized.length / 1024);
  const avgKB = Math.round(sizeKB / features.length);
  console.log(`✓ ${key}: ${features.length} features, ${sizeKB}KB total, ~${avgKB}KB avg`);
  if (key === 'se') console.log(`  sha256: ${sha256Hex(serialized)}`);
  features.forEach(f => console.log(`  ${f.properties.id}: ${f.properties.name}`));
}

if (key === 'se') {
  generateSweden()
    .then(writeOutput)
    .catch(err => { console.error(err.message); process.exit(1); });
  return;
}

const srcPath = path.join(__dirname, 'ne_10m_admin_1_states_provinces.geojson');
const raw = JSON.parse(fs.readFileSync(srcPath, 'utf8'));

// Helper: collect all polygon ring arrays from a geometry (Polygon or MultiPolygon)
function collectPolygons(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

let features;
if (config.groupBy) {
  // Aggregate sub-features into region-level MultiPolygon features
  const filtered = raw.features.filter(config.filter);
  const groups = new Map();
  for (const f of filtered) {
    const groupKey = config.groupBy(f.properties);
    if (!groupKey) continue;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        id: config.groupIdFn(f.properties),
        name: config.groupNameFn(f.properties),
        polys: [],
      });
    }
    groups.get(groupKey).polys.push(...collectPolygons(f.geometry));
  }
  features = Array.from(groups.values())
    .filter(g => g.id)
    .map(g => ({
      type: 'Feature',
      properties: { id: g.id, name: g.name },
      geometry: g.polys.length === 1
        ? { type: 'Polygon', coordinates: g.polys[0] }
        : { type: 'MultiPolygon', coordinates: g.polys },
    }));
} else {
  features = raw.features
    .filter(config.filter)
    .map(f => ({
      type: 'Feature',
      properties: {
        id: config.idFn(f.properties),
        name: config.nameFn(f.properties),
      },
      geometry: f.geometry,
    }))
    .filter(f => f.properties.id); // drop any with empty ID
}

writeOutput(features);
