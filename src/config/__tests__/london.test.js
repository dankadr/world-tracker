import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import countries from '../../data/countries';
import { getIndex } from '../../utils/searchIndex';
import geo from '../../data/london.json';

describe('London boroughs', () => {
  it('registers all layers and backend allowlist', () => {
    const cfg = countriesConfig.find(c => c.id === 'london');
    expect(cfg).toMatchObject({ name: 'London', regionLabel: 'Boroughs', geoFile: 'london.json' });
    expect(countries['london'].data).toEqual(geo);
    const backend = readFileSync('backend/main.py', 'utf8').match(/VALID_COUNTRIES = \{([\s\S]*?)\}/)[1];
    expect(backend).toContain('"london"');
    expect(countriesConfig.every(c => backend.includes('"' + c.id + '"'))).toBe(true);
  });
  it('contains 33 uniquely identified polygons and expected locality', () => {
    expect(geo.features).toHaveLength(33);
    expect(new Set(geo.features.map(f => f.properties.id)).size).toBe(33);
    expect(geo.features.find(f => f.properties.id === 'E09000033').properties.name).toBe('Westminster');
    for (const f of geo.features) {
      expect(typeof f.properties.id).toBe('string');
      expect(f.properties.name).toBeTruthy();
      expect(['Polygon','MultiPolygon']).toContain(f.geometry.type);
      const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const polygon of polygons) for (const ring of polygon) {
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(ring[0]).toEqual(ring.at(-1));
        for (const [lon,lat] of ring) {
          expect(Math.abs(lon - (-0.1278))).toBeLessThan(1);
          expect(Math.abs(lat - (51.5074))).toBeLessThan(1);
        }
      }
    }
  });
  it('indexes every city unit and scales completion awards', async () => {
    const entries = (await getIndex()).filter(e => e.type === 'region' && e.trackerId === 'london');
    expect(entries).toHaveLength(33);
    expect(entries.find(e => e.regionId === 'E09000033').label).toBe('Westminster');
    const awards = achievements.filter(a => a.rule.country === 'london');
    expect(awards.filter(a => a.rule.type === 'countryVisited').map(a => a.rule.min)).toEqual([5, 10, 25]);
    expect(awards.at(-1).rule.type).toBe('countryComplete');
  });
});
