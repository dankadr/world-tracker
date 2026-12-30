import { describe, it, expect } from 'vitest';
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
    expect(ids.indexOf('rome')).toBe(ids.indexOf('nyc') + 1);
  });

  it('has all 116 toponymic subdivisions with unique ids', () => {
    expect(rome.features).toHaveLength(116);
    const ids = rome.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(116);
    const byType = {};
    for (const f of rome.features) {
      byType[f.properties.borough] = (byType[f.properties.borough] || 0) + 1;
    }
    expect(byType).toEqual({ Rione: 22, Quartiere: 35, Suburbio: 6, Zona: 53 });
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

  it('has achievements scaled to 116 neighborhoods', () => {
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
