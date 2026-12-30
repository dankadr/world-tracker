import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import countries from '../../data/countries';
import { getIndex } from '../../utils/searchIndex';
import geo from '../../data/berlin.json';

describe('Berlin localities', () => {
  it('registers all layers and backend allowlist', () => {
    const cfg = countriesConfig.find(c => c.id === 'berlin');
    expect(cfg).toMatchObject({ name: 'Berlin', regionLabel: 'Localities', geoFile: 'berlin.json' });
    expect(countries['berlin'].data).toEqual(geo);
    const backend = readFileSync('backend/main.py', 'utf8').match(/VALID_COUNTRIES = \{([\s\S]*?)\}/)[1];
    expect(backend).toContain('"berlin"');
    expect(countriesConfig.every(c => backend.includes('"' + c.id + '"'))).toBe(true);
  });
  it('contains 97 uniquely identified polygons and expected locality', () => {
    expect(geo.features).toHaveLength(97);
    expect(new Set(geo.features.map(f => f.properties.id)).size).toBe(97);
    expect(geo.features.find(f => f.properties.id === '0101').properties.name).toBe('Mitte');
    for (const f of geo.features) {
      expect(typeof f.properties.id).toBe('string');
      expect(f.properties.name).toBeTruthy();
      expect(['Polygon','MultiPolygon']).toContain(f.geometry.type);
      const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const polygon of polygons) for (const ring of polygon) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring.at(-1));
        for (const [lon,lat] of ring) {
          expect(Math.abs(lon - (13.405))).toBeLessThan(1);
          expect(Math.abs(lat - (52.52))).toBeLessThan(1);
        }
      }
    }
  });
  it('indexes every city unit and scales completion awards', async () => {
    const entries = (await getIndex()).filter(e => e.type === 'region' && e.trackerId === 'berlin');
    expect(entries).toHaveLength(97);
    expect(entries.find(e => e.regionId === '0101').label).toBe('Mitte');
    const awards = achievements.filter(a => a.rule.country === 'berlin');
    expect(awards.filter(a => a.rule.type === 'countryVisited').map(a => a.rule.min)).toEqual([5, 10, 25, 50, 75]);
    expect(awards.at(-1).rule.type).toBe('countryComplete');
  });
});
