import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import rome from '../../data/rome.json';

describe('Rome neighborhoods', () => {
  it('is registered in countries config after NYC', () => {
    const ids = countriesConfig.map((c) => c.id);
    const rom = countriesConfig.find((c) => c.id === 'rome');
    expect(rom).toBeDefined();
    expect(rom.name).toBe('Rome');
    expect(rom.regionLabel).toBe('Neighborhoods');
    expect(rom.geoFile).toBe('rome.json');
    // Other city trackers also register after NYC, so exact adjacency is
    // not stable across the shared registry; Rome only has to follow NYC.
    expect(ids.indexOf('rome')).toBeGreaterThan(ids.indexOf('nyc'));
  });

  it('has all 115 Istat ASC level-2 subdivisions with unique ids', () => {
    expect(rome.features).toHaveLength(115);
    const ids = rome.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(115);
    const byType = {};
    for (const f of rome.features) {
      byType[f.properties.borough] = (byType[f.properties.borough] || 0) + 1;
    }
    expect(byType).toEqual({ Rione: 22, Quartiere: 35, Suburbio: 6, Zona: 52 });
    const names = rome.features.map((f) => f.properties.name);
    expect(names).toContain('Trastevere');
    expect(names).toContain('Monti');
    expect(names).toContain('Parioli');
    expect(names).toContain('Testaccio');
    expect(names).toContain('Lido di Ostia Ponente');
  });

  it('all rings are closed and inside the Rome bounding box', () => {
    for (const f of rome.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThan(12.2);
            expect(lon).toBeLessThan(12.9);
            expect(lat).toBeGreaterThan(41.6);
            expect(lat).toBeLessThan(42.2);
          }
        }
      }
    }
  });

  it('no two neighborhoods overlap with positive area', () => {
    // Regression: independent per-feature simplification made shared
    // borders cross (213 proper crossings across 129 pairs). The dataset
    // is now built with topology-preserving shared-edge simplification
    // and planarized, so borders may touch but never cross, and no
    // vertex may lie strictly inside another neighborhood.
    const polysOf = (f) =>
      f.geometry.type === 'MultiPolygon'
        ? f.geometry.coordinates
        : [f.geometry.coordinates];
    const ringsOf = (f) => polysOf(f).flat();
    const orient = (a, b, c) =>
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const properCross = (a, b, c, d) => {
      const o1 = orient(a, b, c);
      const o2 = orient(a, b, d);
      const o3 = orient(c, d, a);
      const o4 = orient(c, d, b);
      return (
        o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 &&
        (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)
      );
    };
    // Index every segment in a coarse grid so only nearby segment pairs
    // from different features are compared.
    const CELL = 0.01;
    const grid = new Map();
    const segments = [];
    rome.features.forEach((f, fi) => {
      for (const ring of ringsOf(f)) {
        for (let i = 0; i + 1 < ring.length; i++) {
          const seg = { fi, a: ring[i], b: ring[i + 1] };
          const idx = segments.length;
          segments.push(seg);
          const x0 = Math.floor(Math.min(seg.a[0], seg.b[0]) / CELL);
          const x1 = Math.floor(Math.max(seg.a[0], seg.b[0]) / CELL);
          const y0 = Math.floor(Math.min(seg.a[1], seg.b[1]) / CELL);
          const y1 = Math.floor(Math.max(seg.a[1], seg.b[1]) / CELL);
          for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) {
              const key = `${x},${y}`;
              if (!grid.has(key)) grid.set(key, []);
              grid.get(key).push(idx);
            }
          }
        }
      }
    });
    const crossings = [];
    const seen = new Set();
    for (const bucket of grid.values()) {
      for (let i = 0; i < bucket.length; i++) {
        for (let j = i + 1; j < bucket.length; j++) {
          const s = segments[bucket[i]];
          const t = segments[bucket[j]];
          if (s.fi === t.fi) continue;
          const pairKey = bucket[i] < bucket[j]
            ? `${bucket[i]}:${bucket[j]}`
            : `${bucket[j]}:${bucket[i]}`;
          if (seen.has(pairKey)) continue;
          seen.add(pairKey);
          if (properCross(s.a, s.b, t.a, t.b)) {
            crossings.push(
              `${rome.features[s.fi].properties.id}/${rome.features[t.fi].properties.id}`,
            );
          }
        }
      }
    }
    expect(crossings).toEqual([]);

    // Containment without crossings: a vertex strictly inside another
    // feature (boundary contact does not count).
    const pointInRing = (pt, ring) => {
      let inside = false;
      for (let i = 0; i + 1 < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[i + 1];
        if (
          orient(ring[i], ring[i + 1], pt) === 0 &&
          pt[0] >= Math.min(x1, x2) && pt[0] <= Math.max(x1, x2) &&
          pt[1] >= Math.min(y1, y2) && pt[1] <= Math.max(y1, y2)
        ) {
          return 0;
        }
        if ((y1 > pt[1]) !== (y2 > pt[1])) {
          const xin = x1 + ((pt[1] - y1) * (x2 - x1)) / (y2 - y1);
          if (xin > pt[0]) inside = !inside;
          else if (xin === pt[0]) return 0;
        }
      }
      return inside ? 1 : -1;
    };
    const pointInFeature = (pt, f) =>
      polysOf(f).some(
        (poly) =>
          pointInRing(pt, poly[0]) === 1 &&
          poly.slice(1).every((hole) => pointInRing(pt, hole) === -1),
      );
    const boxes = rome.features.map((f) => {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const ring of ringsOf(f)) {
        for (const [x, y] of ring) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      return { minX, minY, maxX, maxY };
    });
    const contained = [];
    rome.features.forEach((f, fi) => {
      rome.features.forEach((g, gi) => {
        if (fi === gi) return;
        const a = boxes[fi];
        const b = boxes[gi];
        if (a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY) return;
        for (const ring of ringsOf(f)) {
          for (const pt of ring.slice(0, -1)) {
            if (pt[0] <= b.minX || pt[0] >= b.maxX || pt[1] <= b.minY || pt[1] >= b.maxY) continue;
            if (pointInFeature(pt, g)) {
              contained.push(`${f.properties.id} in ${g.properties.id}`);
              return;
            }
          }
        }
      });
    });
    expect(contained).toEqual([]);
  });

  it('carries in-app Istat CC BY attribution', () => {
    const rom = countriesConfig.find((c) => c.id === 'rome');
    expect(rom.attribution.label).toContain('Istat');
    expect(rom.attribution.label).toContain('ASC');
    expect(rom.attribution.url).toBe(
      'https://www.istat.it/notizia/basi-territoriali-e-variabili-censuarie/',
    );
    expect(rom.attribution.license).toBe('CC BY 4.0');
    expect(rom.attribution.licenseUrl).toBe(
      'https://creativecommons.org/licenses/by/4.0/',
    );
  });

  it('is built from the pinned official ASC_21 archive, not a live service', () => {
    const script = readFileSync('scripts/build-rome-istat.py', 'utf8');
    expect(script).toContain('ASC_21.zip');
    expect(script).toContain(
      '7c3dfbaab24940b996978ecb237d820ae1da6cfa6b9c05f5d1d40db4170e47b9',
    );
    expect(script).not.toContain('MapServer');
    expect(script).not.toContain('geoportale');
  });

  it('covers the full comune and has no ZAR43a (absent from Istat ASC)', () => {
    const ids = rome.features.map((f) => f.properties.id);
    expect(ids).not.toContain('ZAR43a');
    expect(ids).toContain('S07');
    // Planar degree^2 area of all 115 units: the ASC layer partitions the
    // whole comune (~1,288 km2 at Rome latitude), not just the built-up
    // toponymic area. Guards against a truncated/partial source extract.
    let area = 0;
    for (const f of rome.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        poly.forEach((ring, ri) => {
          let a = 0;
          for (let i = 0; i < ring.length - 1; i++) {
            a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
          }
          area += (ri === 0 ? 1 : -1) * Math.abs(a / 2);
        });
      }
    }
    expect(area).toBeGreaterThan(0.13);
    expect(area).toBeLessThan(0.15);
  });

  it('has achievements scaled to 115 neighborhoods', () => {
    const rom = achievements.filter((a) => a.rule.country === 'rome');
    expect(rom.map((a) => a.id)).toEqual([
      'rome-5',
      'rome-10',
      'rome-25',
      'rome-50',
      'rome-100',
      'rome-complete',
    ]);
    expect(rom.at(-1).rule.type).toBe('countryComplete');
  });
});
