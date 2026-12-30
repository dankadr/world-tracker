#!/usr/bin/env node
'use strict';

/**
 * Build src/data/greece.json from Natural Earth admin-1 boundaries.
 *
 * Why not scripts/process-geodata.cjs? That script copies geometry verbatim
 * and cannot reproduce the checked-in (simplified) Greece file. Worse, the
 * previous Greece file was simplified ring-by-ring, so the two sides of a
 * shared regional border were simplified independently and ended up crossing
 * each other (60 proper boundary crossings across 6 region pairs).
 *
 * This generator instead does shared-arc simplification, TopoJSON-style:
 * every ring is split into arcs at junction vertices (where the set of
 * regions owning the border changes, or where more than two segments meet),
 * each unique arc is simplified exactly once with Douglas-Peucker, and the
 * same simplified arc (reversed) is reused for the neighbouring region.
 * Adjacent regions therefore share an identical border by construction.
 *
 * Source (pinned, do not float to master):
 *   Natural Earth 1:10m Admin-1 States/Provinces, nvkelso/natural-earth-vector
 *   commit ca96624a56bd078437bca8184e78163e5039ad19
 *   geojson/ne_10m_admin_1_states_provinces.geojson
 *   SHA-256 22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5
 * Natural Earth data is public domain; terms:
 *   https://www.naturalearthdata.com/about/terms-of-use/
 * The source worldview is preserved: features, ids and boundaries are taken
 * as published. The only product decisions are the two display names below
 * and omitting Mount Athos (GR-69, the autonomous monastic state) so the
 * tracker holds exactly the 13 administrative regions; Mount Athos is not
 * reassigned to any other region, and the omission is disclosed in README.md.
 *
 * Usage:
 *   node scripts/build-greece.cjs                 download pinned source, write file
 *   node scripts/build-greece.cjs --source <path> use a local copy (hash still verified)
 *   node scripts/build-greece.cjs --check         regenerate and compare with the
 *                                                 checked-in file; exit 1 on drift
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SOURCE_COMMIT = 'ca96624a56bd078437bca8184e78163e5039ad19';
const SOURCE_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/' +
  SOURCE_COMMIT +
  '/geojson/ne_10m_admin_1_states_provinces.geojson';
const SOURCE_SHA256 =
  '22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5';

// SHA-256 of the generated src/data/greece.json bytes. The parity test in
// src/config/__tests__/greece.test.js pins the checked-in file to this hash;
// regenerate (and update this constant in the same commit) whenever the
// pinned source, tolerance or rounding changes.
const EXPECTED_OUTPUT_SHA256 =
  '15d6ec90ffe5b707e22af88a0812d0442ee33f0f9fae0d7188a620607242ac1c';

const SIMPLIFY_TOLERANCE_DEG = 0.005;
// 4 decimals (~11 m), not 3: at 3 decimals the short junction arcs near the
// Corinth isthmus collapse and the Peloponnese ring self-intersects.
const COORDINATE_DECIMALS = 4;

// The 13 administrative regions, by ISO 3166-2 suffix. GR-69 (Mount Athos)
// is deliberately absent; see the header note.
const EXPECTED_IDS = [
  'A', 'A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M',
];
const EXCLUDED_ISO = 'GR-69';

// Display names where Natural Earth's name_en differs from the name the
// tracker already ships. Ids and boundaries are never renamed or moved.
const NAME_OVERRIDES = {
  B: 'Central Macedonia', // Natural Earth: "Centre Macedonia"
  E: 'Thessaly', // Natural Earth: "Thessalia"
};

const ptKey = (pt) => pt[0] + ',' + pt[1];
const segKey = (a, b) => {
  const ka = ptKey(a);
  const kb = ptKey(b);
  return ka < kb ? ka + '|' + kb : kb + '|' + ka;
};

function polygonsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  throw new Error('Unsupported geometry type: ' + geometry.type);
}

/** Perpendicular distance from point p to segment a-b, in degrees. */
function pointSegmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Iterative Douglas-Peucker; endpoints are always kept. */
function simplifyLine(points, tolerance) {
  if (points.length <= 2) return points.slice();
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDistance = 0;
    let maxIndex = -1;
    for (let i = start + 1; i < end; i++) {
      const distance = pointSegmentDistance(points[i], points[start], points[end]);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }
    if (maxIndex !== -1 && maxDistance > tolerance) {
      keep[maxIndex] = true;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function roundPoint(pt) {
  const factor = 10 ** COORDINATE_DECIMALS;
  const round = (v) => {
    const r = Math.round(v * factor) / factor;
    return r === 0 ? 0 : r; // normalize -0
  };
  return [round(pt[0]), round(pt[1])];
}

function dedupeConsecutive(points) {
  return points.filter(
    (pt, i) => i === 0 || pt[0] !== points[i - 1][0] || pt[1] !== points[i - 1][1]
  );
}

/**
 * Simplify one arc. `closed` arcs are whole rings with no junction vertex
 * (islands); they are split at the vertex farthest from the start so
 * Douglas-Peucker has two real endpoints, and must keep at least 3 distinct
 * vertices. Rounding to COORDINATE_DECIMALS is applied last; if rounding
 * would collapse the arc, the unrounded simplified arc is kept instead so a
 * small island or short border never disappears.
 */
function simplifyArc(points, closed, tolerance) {
  let simplified;
  if (!closed) {
    simplified = simplifyLine(points, tolerance);
  } else {
    const ring = points.slice(0, -1); // drop closing duplicate
    if (ring.length <= 4) {
      simplified = ring;
    } else {
      let farthest = 0;
      let maxDistance = -1;
      for (let i = 1; i < ring.length; i++) {
        const distance = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
        if (distance > maxDistance) {
          maxDistance = distance;
          farthest = i;
        }
      }
      const first = simplifyLine(ring.slice(0, farthest + 1), tolerance);
      const second = simplifyLine(
        ring.slice(farthest).concat([ring[0]]),
        tolerance
      );
      simplified = first.concat(second.slice(1, -1));
    }
    if (simplified.length < 3) simplified = ring;
  }

  const rounded = dedupeConsecutive(simplified.map(roundPoint));
  const minPoints = closed ? 3 : 2;
  const endpointsDistinct =
    closed ||
    rounded.length < 2 ||
    rounded[0][0] !== rounded[rounded.length - 1][0] ||
    rounded[0][1] !== rounded[rounded.length - 1][1];
  return rounded.length >= minPoints && endpointsDistinct ? rounded : simplified;
}

/**
 * Shared-arc simplification of a FeatureCollection whose features already
 * carry properties.id / properties.name. Returns a new FeatureCollection
 * with identical feature order, ids, names and geometry types.
 */
function simplifySharedArcs(features, tolerance = SIMPLIFY_TOLERANCE_DEG) {
  // Segment ownership: which features use each undirected segment, and how
  // many distinct segments meet at each vertex. Distinct segments, not
  // segment ends: a vertex in the middle of a shared border is used by both
  // neighbours (4 ends) but only 2 distinct segments meet there, so it is
  // not a junction and the border stays one arc.
  const segmentOwners = new Map();
  const vertexSegments = new Map();
  const eachRing = (fn) => {
    features.forEach((feature, featureIndex) => {
      polygonsOf(feature.geometry).forEach((polygon, polygonIndex) => {
        polygon.forEach((ring, ringIndex) =>
          fn(ring, featureIndex, polygonIndex, ringIndex)
        );
      });
    });
  };
  eachRing((ring, featureIndex) => {
    for (let i = 0; i < ring.length - 1; i++) {
      const key = segKey(ring[i], ring[i + 1]);
      if (!segmentOwners.has(key)) segmentOwners.set(key, new Set());
      segmentOwners.get(key).add(featureIndex);
      for (const pt of [ring[i], ring[i + 1]]) {
        if (!vertexSegments.has(ptKey(pt))) vertexSegments.set(ptKey(pt), new Set());
        vertexSegments.get(ptKey(pt)).add(key);
      }
    }
  });
  const ownerKey = (a, b) =>
    [...segmentOwners.get(segKey(a, b))].sort((x, y) => x - y).join('.');

  // Split every ring into arcs at junction vertices, simplify each unique
  // arc once (canonical orientation), and remember how to reassemble.
  const simplifiedArcs = new Map();
  const getSimplifiedArc = (arcPoints, closed) => {
    const forward = arcPoints.map(ptKey).join('>');
    const backward = arcPoints.slice().reverse().map(ptKey).join('>');
    const canonical = forward <= backward ? forward : backward;
    if (!simplifiedArcs.has(canonical)) {
      const canonicalPoints =
        forward <= backward ? arcPoints : arcPoints.slice().reverse();
      simplifiedArcs.set(canonical, simplifyArc(canonicalPoints, closed, tolerance));
    }
    const simplified = simplifiedArcs.get(canonical);
    return forward <= backward ? simplified : simplified.slice().reverse();
  };

  const rebuildRing = (ring) => {
    const points = ring.slice(0, -1); // open ring, closing point dropped
    const n = points.length;
    const cuts = [];
    for (let i = 0; i < n; i++) {
      const prev = points[(i - 1 + n) % n];
      const next = points[(i + 1) % n];
      const isJunction =
        vertexSegments.get(ptKey(points[i])).size !== 2 ||
        ownerKey(prev, points[i]) !== ownerKey(points[i], next);
      if (isJunction) cuts.push(i);
    }
    let rebuilt;
    if (cuts.length === 0) {
      rebuilt = getSimplifiedArc(ring, true).slice();
    } else {
      rebuilt = [];
      for (let c = 0; c < cuts.length; c++) {
        const start = cuts[c];
        const end = cuts[(c + 1) % cuts.length];
        const arc = [];
        let i = start;
        for (;;) {
          arc.push(points[i]);
          if (i === end) break;
          i = (i + 1) % n;
        }
        const simplified = getSimplifiedArc(arc, false);
        // Drop the first point of each arc after the first: it is the
        // junction vertex the previous arc already ended on.
        rebuilt.push(...(c === 0 ? simplified : simplified.slice(1)));
      }
    }
    rebuilt = dedupeConsecutive(rebuilt);
    if (
      rebuilt.length > 1 &&
      rebuilt[0][0] === rebuilt[rebuilt.length - 1][0] &&
      rebuilt[0][1] === rebuilt[rebuilt.length - 1][1]
    ) {
      rebuilt.pop();
    }
    if (rebuilt.length < 3) {
      throw new Error('Ring collapsed during simplification: ' + JSON.stringify(ring[0]));
    }
    rebuilt.push(rebuilt[0].slice());
    return rebuilt;
  };

  return features.map((feature) => {
    const polygons = polygonsOf(feature.geometry).map((polygon) =>
      polygon.map(rebuildRing)
    );
    return {
      type: 'Feature',
      properties: { id: feature.properties.id, name: feature.properties.name },
      geometry:
        feature.geometry.type === 'Polygon'
          ? { type: 'Polygon', coordinates: polygons[0] }
          : { type: 'MultiPolygon', coordinates: polygons },
    };
  });
}

function orient(a, b, c) {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(v) < 1e-12) return 0;
  return v > 0 ? 1 : -1;
}

function segmentsProperlyCross(p1, p2, p3, p4) {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

function featureSegments(feature) {
  const segments = [];
  for (const polygon of polygonsOf(feature.geometry)) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length - 1; i++) {
        segments.push([ring[i], ring[i + 1]]);
      }
    }
  }
  return segments;
}

const bboxDisjoint = (a, b, c, d) =>
  Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
  Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
  Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
  Math.max(c[1], d[1]) < Math.min(a[1], b[1]);

/**
 * Fail loudly rather than write a file whose regions overlap: no proper
 * boundary crossings between different features, and no ring
 * self-intersections. (The test suite additionally checks that no vertex
 * lies strictly inside another region, i.e. positive-area overlap.)
 */
function validateNoCrossings(features) {
  const problems = [];
  const segmentsByFeature = features.map(featureSegments);
  for (let i = 0; i < features.length; i++) {
    for (let j = i + 1; j < features.length; j++) {
      for (const [a, b] of segmentsByFeature[i]) {
        for (const [c, d] of segmentsByFeature[j]) {
          if (!bboxDisjoint(a, b, c, d) && segmentsProperlyCross(a, b, c, d)) {
            problems.push(
              features[i].properties.id + '/' + features[j].properties.id +
                ' boundary crossing near ' + a.join(',')
            );
          }
        }
      }
    }
  }
  for (const feature of features) {
    for (const polygon of polygonsOf(feature.geometry)) {
      for (const ring of polygon) {
        const n = ring.length - 1;
        for (let i = 0; i < n; i++) {
          for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue;
            if (
              !bboxDisjoint(ring[i], ring[i + 1], ring[j], ring[j + 1]) &&
              segmentsProperlyCross(ring[i], ring[i + 1], ring[j], ring[j + 1])
            ) {
              problems.push(feature.properties.id + ' ring self-intersection');
            }
          }
        }
      }
    }
  }
  if (problems.length) {
    throw new Error(
      'Simplified Greece geometry is invalid (' + problems.length +
        ' problems, first: ' + problems[0] + '). Lower SIMPLIFY_TOLERANCE_DEG.'
    );
  }
}

/** Extract the 13 Greek regions from parsed Natural Earth admin-1 data. */
function buildGreece(source) {
  const selected = source.features
    .filter(
      (f) =>
        f.properties.adm0_a3 === 'GRC' &&
        f.properties.iso_3166_2 !== EXCLUDED_ISO
    )
    .map((f) => {
      const id = (f.properties.iso_3166_2 || '').replace('GR-', '');
      return {
        type: 'Feature',
        properties: {
          id,
          name: NAME_OVERRIDES[id] || f.properties.name_en || f.properties.name,
        },
        geometry: f.geometry,
      };
    })
    .sort((a, b) => a.properties.name.localeCompare(b.properties.name));

  const ids = selected.map((f) => f.properties.id).sort();
  if (JSON.stringify(ids) !== JSON.stringify(EXPECTED_IDS.slice().sort())) {
    throw new Error(
      'Expected region ids ' + EXPECTED_IDS.join(',') + ' but source gave ' +
        ids.join(',') + '. The pinned source may have changed.'
    );
  }

  const features = simplifySharedArcs(selected);
  validateNoCrossings(features);
  return { type: 'FeatureCollection', features };
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function loadSource(sourcePath) {
  let buffer;
  if (sourcePath) {
    buffer = fs.readFileSync(sourcePath);
  } else {
    const response = await fetch(SOURCE_URL);
    if (!response.ok) {
      throw new Error('Downloading pinned source failed: HTTP ' + response.status);
    }
    buffer = Buffer.from(await response.arrayBuffer());
  }
  const digest = sha256(buffer);
  if (digest !== SOURCE_SHA256) {
    throw new Error(
      'Source SHA-256 mismatch: got ' + digest + ', pinned ' + SOURCE_SHA256 +
        '. Refusing to generate from an unpinned source.'
    );
  }
  return JSON.parse(buffer.toString('utf8'));
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const sourceIndex = args.indexOf('--source');
  const sourcePath = sourceIndex === -1 ? null : args[sourceIndex + 1];
  if (sourceIndex !== -1 && !sourcePath) {
    console.error('Usage: node scripts/build-greece.cjs [--source <path>] [--check]');
    process.exit(1);
  }

  const output = buildGreece(await loadSource(sourcePath));
  const bytes = Buffer.from(JSON.stringify(output), 'utf8');
  const digest = sha256(bytes);
  const outPath = path.join(__dirname, '..', 'src', 'data', 'greece.json');

  if (check) {
    const current = fs.readFileSync(outPath);
    if (!current.equals(bytes)) {
      console.error(
        'src/data/greece.json does not match the pinned generator output ' +
          '(checked-in sha256 ' + sha256(current) + ', generated ' + digest + ').'
      );
      process.exit(1);
    }
    console.log('✓ greece.json matches pinned generator output (sha256 ' + digest + ')');
    return;
  }

  fs.writeFileSync(outPath, bytes);
  console.log(
    '✓ gr: ' + output.features.length + ' features, ' +
      Math.round(bytes.length / 1024) + 'KB, sha256 ' + digest
  );
  output.features.forEach((f) =>
    console.log('  ' + f.properties.id + ': ' + f.properties.name)
  );
  if (digest !== EXPECTED_OUTPUT_SHA256) {
    console.log(
      'Note: update EXPECTED_OUTPUT_SHA256 in scripts/build-greece.cjs to ' + digest
    );
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = {
  SOURCE_COMMIT,
  SOURCE_URL,
  SOURCE_SHA256,
  EXPECTED_OUTPUT_SHA256,
  EXPECTED_IDS,
  buildGreece,
  simplifySharedArcs,
  validateNoCrossings,
};
