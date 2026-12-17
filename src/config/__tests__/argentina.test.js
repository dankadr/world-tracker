import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import argentina from '../../data/argentina.json';

describe('Argentina provinces', () => {
  it('is registered in countries config', () => {
    const ar = countriesConfig.find((c) => c.id === 'ar');
    expect(ar).toBeDefined();
    expect(ar.name).toBe('Argentina');
    expect(ar.regionLabel).toBe('Provinces');
    expect(ar.geoFile).toBe('argentina.json');
  });

  it('has all 24 provinces with unique ISO ids', () => {
    expect(argentina.features).toHaveLength(24);
    const ids = argentina.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(24);
    const names = argentina.features.map((f) => f.properties.name);
    // Patagonia provinces
    expect(names).toContain('Neuquén');
    expect(names).toContain('Río Negro');
    expect(names).toContain('Chubut');
    expect(names).toContain('Santa Cruz');
    expect(names).toContain('Tierra del Fuego');
  });

  it('excludes Falkland Islands and Antarctica from Tierra del Fuego', () => {
    const tdf = argentina.features.find((f) => f.properties.id === 'V');
    const polys =
      tdf.geometry.type === 'MultiPolygon'
        ? tdf.geometry.coordinates
        : [tdf.geometry.coordinates];
    for (const poly of polys) {
      for (const ring of poly) {
        for (const [lon, lat] of ring) {
          // Falklands sit east of -63; Antarctica south of -56.
          expect(lon).toBeLessThan(-63);
          expect(lat).toBeGreaterThan(-56);
        }
      }
    }
  });

  it('all province rings are closed', () => {
    for (const f of argentina.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
        }
      }
    }
  });

  it('province rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of argentina.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          const n = ring.length - 1;
          for (let i = 0; i < n; i++) {
            const [ax, ay] = ring[i];
            const [bx, by] = ring[i + 1];
            for (let j = i + 2; j < n; j++) {
              if (i === 0 && j === n - 1) continue;
              const [cx, cy] = ring[j];
              const [dx, dy] = ring[j + 1];
              // Bounding-box precheck keeps this O(n^2) scan fast.
              if (
                Math.max(ax, bx) < Math.min(cx, dx) ||
                Math.max(cx, dx) < Math.min(ax, bx) ||
                Math.max(ay, by) < Math.min(cy, dy) ||
                Math.max(cy, dy) < Math.min(ay, by)
              ) {
                continue;
              }
              if (segmentsCross(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
                crossings.push(`${f.properties.name} segments ${i}/${j}`);
              }
            }
          }
        }
      }
    }
    expect(crossings).toEqual([]);
  });
});
