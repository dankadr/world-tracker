import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import greece from '../../data/greece.json';

describe('Greece regions', () => {
  it('is registered in countries config', () => {
    const entry = countriesConfig.find((c) => c.id === 'gr');
    expect(entry).toBeDefined();
    expect(entry.name).toBe('Greece');
    expect(entry.regionLabel).toBe('Regions');
    expect(entry.geoFile).toBe('greece.json');
  });

  it('has all 13 regions with unique ISO ids', () => {
    expect(greece.features).toHaveLength(13);
    const ids = greece.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(13);
    expect([...ids].sort()).toEqual([
      'A',
      'A1',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'J',
      'K',
      'L',
      'M',
    ]);
    const names = greece.features.map((f) => f.properties.name);
    expect(names).toContain('Attica');
    expect(names).toContain('Crete');
    expect(names).toContain('Central Macedonia');
    expect(names).toContain('Peloponnese');
    expect(names).toContain('South Aegean');
    expect(names).toContain('Ionian Islands');
  });

  it('all region rings are closed', () => {
    for (const f of greece.features) {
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

  it('region rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of greece.features) {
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
