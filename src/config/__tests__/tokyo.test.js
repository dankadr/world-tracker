import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import countries from '../../data/countries';
import { getIndex } from '../../utils/searchIndex';
import geo from '../../data/tokyo.json';

describe('Tokyo special wards', () => {
  it('registers all layers and backend allowlist', () => {
    const cfg = countriesConfig.find(c => c.id === 'tokyo');
    expect(cfg).toMatchObject({ name: 'Tokyo', regionLabel: 'Special wards', geoFile: 'tokyo.json' });
    expect(countries['tokyo'].data).toEqual(geo);
    const backend = readFileSync('backend/main.py', 'utf8').match(/VALID_COUNTRIES = \{([\s\S]*?)\}/)[1];
    expect(backend).toContain('"tokyo"');
    expect(countriesConfig.every(c => backend.includes('"' + c.id + '"'))).toBe(true);
  });
  it('contains 23 uniquely identified polygons and expected locality', () => {
    expect(geo.features).toHaveLength(23);
    expect(new Set(geo.features.map(f => f.properties.id)).size).toBe(23);
    expect(geo.features.find(f => f.properties.id === '13104').properties.name).toBe('Shinjuku');
    for (const f of geo.features) {
      expect(typeof f.properties.id).toBe('string');
      expect(f.properties.name).toBeTruthy();
      expect(['Polygon','MultiPolygon']).toContain(f.geometry.type);
      const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const polygon of polygons) for (const ring of polygon) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring.at(-1));
        for (const [lon,lat] of ring) {
          expect(Math.abs(lon - (139.6503))).toBeLessThan(1);
          expect(Math.abs(lat - (35.6762))).toBeLessThan(1);
        }
      }
    }
  });
  it('indexes every city unit and scales completion awards', async () => {
    const entries = (await getIndex()).filter(e => e.type === 'region' && e.trackerId === 'tokyo');
    expect(entries).toHaveLength(23);
    expect(entries.find(e => e.regionId === '13104').label).toBe('Shinjuku');
    const awards = achievements.filter(a => a.rule.country === 'tokyo');
    expect(awards.filter(a => a.rule.type === 'countryVisited').map(a => a.rule.min)).toEqual([5, 10, 20]);
    expect(awards.at(-1).rule.type).toBe('countryComplete');
  });
});
