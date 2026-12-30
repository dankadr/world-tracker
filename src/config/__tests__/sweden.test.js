import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import sweden from '../../data/sweden.json';

describe('Sweden counties', () => {
  it('is registered in countries config', () => {
    const entry = countriesConfig.find((c) => c.id === 'se');
    expect(entry).toBeDefined();
    expect(entry.name).toBe('Sweden');
    expect(entry.regionLabel).toBe('Counties');
    expect(entry.geoFile).toBe('sweden.json');
  });

  it('has all 21 counties with unique ISO ids', () => {
    expect(sweden.features).toHaveLength(21);
    const ids = sweden.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(21);
    expect([...ids].sort()).toEqual([
      'AB',
      'AC',
      'BD',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
      'K',
      'M',
      'N',
      'O',
      'S',
      'T',
      'U',
      'W',
      'X',
      'Y',
      'Z',
    ]);
    const names = sweden.features.map((f) => f.properties.name);
    expect(names).toContain('Stockholm');
    expect(names).toContain('Norrbotten');
    expect(names).toContain('Skåne');
    expect(names).toContain('Gotland');
    expect(names).toContain('Västra Götaland');
    expect(names).toContain('Örebro');
  });

  it('all county rings are closed', () => {
    for (const f of sweden.features) {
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

  it('county rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of sweden.features) {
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
