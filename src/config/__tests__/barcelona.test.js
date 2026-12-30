import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import barcelona from '../../data/barcelona.json';

describe('Barcelona neighborhoods', () => {
  it('is registered in countries config after NYC', () => {
    const ids = countriesConfig.map((c) => c.id);
    const bcn = countriesConfig.find((c) => c.id === 'barcelona');
    expect(bcn).toBeDefined();
    expect(bcn.name).toBe('Barcelona');
    expect(bcn.regionLabel).toBe('Neighborhoods');
    expect(bcn.geoFile).toBe('barcelona.json');
    expect(ids.indexOf('barcelona')).toBe(ids.indexOf('nyc') + 1);
  });

  it('has all 73 barris with unique ids across 10 districts', () => {
    expect(barcelona.features).toHaveLength(73);
    const ids = barcelona.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(73);
    const districts = new Set(barcelona.features.map((f) => f.properties.borough));
    expect(districts.size).toBe(10);
    expect(districts).toContain('Ciutat Vella');
    expect(districts).toContain('Eixample');
    const names = barcelona.features.map((f) => f.properties.name);
    expect(names).toContain('el Raval');
    expect(names).toContain('la Barceloneta');
    expect(names).toContain('la Sagrada Família');
    expect(names).toContain('el Poblenou');
  });

  it('all rings are closed and inside the Barcelona bounding box', () => {
    for (const f of barcelona.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThan(2.0);
            expect(lon).toBeLessThan(2.35);
            expect(lat).toBeGreaterThan(41.3);
            expect(lat).toBeLessThan(41.47);
          }
        }
      }
    }
  });

  it('has achievements scaled to 73 neighborhoods', () => {
    const bcn = achievements.filter((a) => a.rule.country === 'barcelona');
    expect(bcn.map((a) => a.id)).toEqual([
      'bcn-5',
      'bcn-10',
      'bcn-25',
      'bcn-50',
      'bcn-complete',
    ]);
    expect(bcn.at(-1).rule.type).toBe('countryComplete');
  });
});
