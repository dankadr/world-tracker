import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import countries from '../../data/countries.js';
import { getIndex } from '../../utils/searchIndex.js';
import regions from '../../data/portugal.json';

describe('Portugal tracker', () => {
  it('registers all official regions and static map data', () => {
    const config = countriesConfig.find(c => c.id === 'pt');
    expect(config.geoFile).toBe('portugal.json');
    expect(config.regionLabel).toBe('Districts');
    expect(countries['pt'].data.features).toHaveLength(20);
    expect(regions.features.map(f => f.properties.id).sort()).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18", "20", "30"]);
    expect(achievements.filter(a => a.rule.country === 'pt')).toHaveLength(3);
  });
  it('indexes every region by its actual name', async () => {
    const index = await getIndex();
    for (const f of regions.features) {
      expect(index.some(e => e.trackerId === 'pt' && e.regionId === f.properties.id && e.label === f.properties.name)).toBe(true);
    }
  });
  it('all province rings are closed', () => {
    for (const f of regions.features) {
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
    for (const f of regions.features) {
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
