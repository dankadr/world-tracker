import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import telAviv from '../../data/tel-aviv.json';

describe('Tel Aviv neighborhoods', () => {
  it('is registered in countries config after NYC', () => {
    const ids = countriesConfig.map((c) => c.id);
    const tlv = countriesConfig.find((c) => c.id === 'telaviv');
    expect(tlv).toBeDefined();
    expect(tlv.name).toBe('Tel Aviv');
    expect(tlv.regionLabel).toBe('Neighborhoods');
    expect(tlv.geoFile).toBe('tel-aviv.json');
    // After NYC, but not necessarily immediately: other city trackers in
    // this batch also register after NYC, so exact adjacency would break
    // whichever of them merges second.
    expect(ids.indexOf('telaviv')).toBeGreaterThan(ids.indexOf('nyc'));
  });

  it('credits the Tel Aviv-Yafo Municipality Open Data source in the app', () => {
    const tlv = countriesConfig.find((c) => c.id === 'telaviv');
    expect(tlv.dataAttribution).toContain('Tel Aviv-Yafo Municipality Open Data');
    expect(tlv.dataAttribution).toContain(
      'https://opendatasource.tel-aviv.gov.il/en/Pages/faq.aspx'
    );
  });

  it('has all 71 neighborhoods with unique ids across 15 quarters', () => {
    expect(telAviv.features).toHaveLength(71);
    const ids = telAviv.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(71);
    const quarters = new Set(telAviv.features.map((f) => f.properties.borough));
    expect(quarters.size).toBe(15);
    expect(quarters).toContain('Quarter 1');
    expect(quarters).toContain('Quarter 15');
    const names = telAviv.features.map((f) => f.properties.name);
    expect(names).toContain('Florentin');
    expect(names).toContain('Neve Tzedek');
    expect(names).toContain('Kerem HaTeimanim');
    expect(names).toContain('Ramat Aviv');
    expect(names).toContain('Ajami & Givat Aliya');
  });

  it('every neighborhood carries its Hebrew name for search', () => {
    for (const f of telAviv.features) {
      expect(f.properties.nameHe).toBeTruthy();
      expect(f.properties.nameHe).toMatch(/[֐-׿]/);
    }
    const florentin = telAviv.features.find((f) => f.properties.name === 'Florentin');
    expect(florentin.properties.nameHe).toBe('פלורנטין');
  });

  it('all rings are closed and inside the Tel Aviv bounding box', () => {
    for (const f of telAviv.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThan(34.73);
            expect(lon).toBeLessThan(34.87);
            expect(lat).toBeGreaterThan(32.02);
            expect(lat).toBeLessThan(32.16);
          }
        }
      }
    }
  });

  it('has achievements scaled to 71 neighborhoods', () => {
    const tlv = achievements.filter((a) => a.rule.country === 'telaviv');
    expect(tlv.map((a) => a.id)).toEqual([
      'tlv-5',
      'tlv-10',
      'tlv-25',
      'tlv-50',
      'tlv-complete',
    ]);
    expect(tlv.at(-1).rule.type).toBe('countryComplete');
  });
});

// Regression for the CR finding on PR #336: simplifying each neighborhood
// independently produced 162 proper boundary crossings across 75 feature
// pairs (e.g. feature 2 crossing feature 4). Geometry is now simplified
// topologically (shared arcs simplified once — see
// scripts/build-tel-aviv-neighborhoods.py), so neighbors must share exact
// common edges, never cross, and never overlap with positive area.
describe('Tel Aviv shared-edge topology', () => {
  const rings = telAviv.features.map((f) => f.geometry.coordinates[0]);
  const segments = rings.map((ring) => {
    const segs = [];
    for (let i = 0; i + 1 < ring.length; i++) segs.push([ring[i], ring[i + 1]]);
    return segs;
  });
  const bboxes = rings.map((ring) => ({
    minX: Math.min(...ring.map((p) => p[0])),
    maxX: Math.max(...ring.map((p) => p[0])),
    minY: Math.min(...ring.map((p) => p[1])),
    maxY: Math.max(...ring.map((p) => p[1])),
  }));
  const bboxOverlap = (a, b) =>
    a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

  const orient = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const properCrossing = ([a, b], [c, d]) => {
    const sharedEndpoint = [a, b].some((p) =>
      [c, d].some((q) => p[0] === q[0] && p[1] === q[1])
    );
    if (sharedEndpoint) return false;
    const d1 = orient(c, d, a);
    const d2 = orient(c, d, b);
    const d3 = orient(a, b, c);
    const d4 = orient(a, b, d);
    return (
      d1 !== 0 && d2 !== 0 && d3 !== 0 && d4 !== 0 &&
      (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0)
    );
  };

  const distToSegment = (p, [a, b]) => {
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const len2 = vx * vx + vy * vy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1,
      ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len2));
    return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
  };
  // Strictly inside: ray-cast inside and not on the boundary (shared-edge
  // vertices sit exactly on a neighbor's boundary and must not count).
  const strictlyInside = (p, ringIdx) => {
    const ring = rings[ringIdx];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > p[1] !== yj > p[1] &&
          p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    if (!inside) return false;
    return segments[ringIdx].every((seg) => distToSegment(p, seg) > 1e-9);
  };

  it('has no proper boundary crossings between neighborhoods', () => {
    const crossings = [];
    for (let i = 0; i < rings.length; i++) {
      for (let j = i + 1; j < rings.length; j++) {
        if (!bboxOverlap(bboxes[i], bboxes[j])) continue;
        for (const s1 of segments[i]) {
          for (const s2 of segments[j]) {
            if (properCrossing(s1, s2)) {
              crossings.push(
                `${telAviv.features[i].properties.id} x ${telAviv.features[j].properties.id}`
              );
            }
          }
        }
      }
    }
    expect(crossings).toEqual([]);
  });

  it('has no positive-area overlap between neighborhoods', () => {
    // With no proper crossings, positive-area overlap would require a
    // vertex or edge midpoint of one neighborhood strictly inside another
    // (containment or same-side shared boundary).
    const overlaps = [];
    for (let i = 0; i < rings.length; i++) {
      for (let j = 0; j < rings.length; j++) {
        if (i === j || !bboxOverlap(bboxes[i], bboxes[j])) continue;
        const probes = [
          ...rings[i].slice(0, -1),
          ...segments[i].map(([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]),
        ];
        if (probes.some((p) => strictlyInside(p, j))) {
          overlaps.push(
            `${telAviv.features[i].properties.id} inside ${telAviv.features[j].properties.id}`
          );
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  it('keeps exact common edges between adjacent neighborhoods', () => {
    const edgeOwners = new Map();
    segments.forEach((segs, idx) => {
      for (const [a, b] of segs) {
        const key = [a, b].map((p) => p.join(',')).sort().join('|');
        if (!edgeOwners.has(key)) edgeOwners.set(key, new Set());
        edgeOwners.get(key).add(idx);
      }
    });
    const sharedEdges = [...edgeOwners.values()].filter((s) => s.size > 1);
    // Independent simplification left only ~770 shared edges (and 162
    // crossings); topological simplification keeps ~994.
    expect(sharedEdges.length).toBeGreaterThan(900);

    // The pair named in the CR finding now shares exact edges.
    const byId = (id) =>
      telAviv.features.findIndex((f) => f.properties.id === id);
    const pairShared = sharedEdges.filter(
      (s) => s.has(byId('2')) && s.has(byId('4'))
    );
    expect(pairShared.length).toBeGreaterThan(0);
  });
});
