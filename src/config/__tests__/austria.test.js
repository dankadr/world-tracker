import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import austria from '../../data/austria.json';

describe('Austria states', () => {
  it('is registered in countries config', () => {
    const at = countriesConfig.find((c) => c.id === 'at');
    expect(at).toBeDefined();
    expect(at.name).toBe('Austria');
    expect(at.regionLabel).toBe('States');
    expect(at.geoFile).toBe('austria.json');
  });

  it('has all 9 states with unique ISO ids', () => {
    expect(austria.features).toHaveLength(9);
    const ids = austria.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(9);
    expect([...ids].sort()).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
    ]);
    const names = austria.features.map((f) => f.properties.name);
    expect(names).toContain('Vienna');
    expect(names).toContain('Lower Austria');
    expect(names).toContain('Upper Austria');
    expect(names).toContain('Tyrol');
    expect(names).toContain('Vorarlberg');
    expect(names).toContain('Burgenland');
  });

  it('all state rings are closed', () => {
    for (const f of austria.features) {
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

  it('state rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of austria.features) {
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
