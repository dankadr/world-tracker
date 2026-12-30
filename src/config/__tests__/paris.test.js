import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import paris from '../../data/paris.json';

describe('Paris neighborhoods', () => {
  it('is registered in countries config after NYC', () => {
    const ids = countriesConfig.map((c) => c.id);
    const par = countriesConfig.find((c) => c.id === 'paris');
    expect(par).toBeDefined();
    expect(par.name).toBe('Paris');
    expect(par.regionLabel).toBe('Neighborhoods');
    expect(par.geoFile).toBe('paris.json');
    expect(ids.indexOf('paris')).toBe(ids.indexOf('nyc') + 1);
  });

  it('has all 80 quartiers with unique ids, 4 per arrondissement', () => {
    expect(paris.features).toHaveLength(80);
    const ids = paris.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(80);
    const boroughs = paris.features.map((f) => f.properties.borough);
    expect(new Set(boroughs).size).toBe(20);
    for (const borough of new Set(boroughs)) {
      expect(boroughs.filter((b) => b === borough)).toHaveLength(4);
    }
    const names = paris.features.map((f) => f.properties.name);
    expect(names).toContain('Halles');
    expect(names).toContain('Saint-Germain-des-Prés');
    expect(names).toContain('Clignancourt');
    expect(names).toContain("Goutte-d'Or");
    expect(names).toContain('Belleville');
  });

  it('all rings are closed and inside the Paris bounding box', () => {
    for (const f of paris.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThan(2.2);
            expect(lon).toBeLessThan(2.48);
            expect(lat).toBeGreaterThan(48.8);
            expect(lat).toBeLessThan(48.92);
          }
        }
      }
    }
  });

  it('has achievements scaled to 80 neighborhoods', () => {
    const par = achievements.filter((a) => a.rule.country === 'paris');
    expect(par.map((a) => a.id)).toEqual([
      'paris-5',
      'paris-10',
      'paris-25',
      'paris-50',
      'paris-complete',
    ]);
    expect(par.at(-1).rule.type).toBe('countryComplete');
  });
});
