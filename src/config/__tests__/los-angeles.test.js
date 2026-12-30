import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import countries from '../../data/countries';
import { getIndex } from '../../utils/searchIndex';
import geo from '../../data/los-angeles.json';

describe('Los Angeles neighborhood councils', () => {
  it('registers all layers and backend allowlist', () => {
    const cfg = countriesConfig.find(c => c.id === 'los-angeles');
    expect(cfg).toMatchObject({ name: 'Los Angeles', regionLabel: 'Neighborhood councils', geoFile: 'los-angeles.json' });
    expect(countries['los-angeles'].data).toEqual(geo);
    const backend = readFileSync('backend/main.py', 'utf8').match(/VALID_COUNTRIES = \{([\s\S]*?)\}/)[1];
    expect(backend).toContain('"los-angeles"');
    expect(countriesConfig.every(c => backend.includes('"' + c.id + '"'))).toBe(true);
  });
  it('contains 99 uniquely identified polygons and expected locality', () => {
    expect(geo.features).toHaveLength(99);
    expect(new Set(geo.features.map(f => f.properties.id)).size).toBe(99);
    expect(geo.features.find(f => f.properties.id === '6').properties.name).toBe('Arleta');
    for (const f of geo.features) {
      expect(typeof f.properties.id).toBe('string');
      expect(f.properties.name).toBeTruthy();
      expect(['Polygon','MultiPolygon']).toContain(f.geometry.type);
      const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const polygon of polygons) for (const ring of polygon) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring.at(-1));
        for (const [lon,lat] of ring) {
          expect(Math.abs(lon - (-118.2437))).toBeLessThan(1);
          expect(Math.abs(lat - (34.0522))).toBeLessThan(1);
        }
      }
    }
  });
  it('indexes every city unit and scales completion awards', async () => {
    const entries = (await getIndex()).filter(e => e.type === 'region' && e.trackerId === 'los-angeles');
    expect(entries).toHaveLength(99);
    expect(entries.find(e => e.regionId === '6').label).toBe('Arleta');
    const awards = achievements.filter(a => a.rule.country === 'los-angeles');
    expect(awards.filter(a => a.rule.type === 'countryVisited').map(a => a.rule.min)).toEqual([5, 10, 25, 50, 75]);
    expect(awards.at(-1).rule.type).toBe('countryComplete');
  });
});
