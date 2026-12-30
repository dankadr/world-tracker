import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import achievements from '../achievements.json';
import telAviv from '../../data/tel-aviv.json';

describe('Tel Aviv neighborhoods', () => {
  it('is registered in countries config after NYC', () => {
    const ids = countriesConfig.map((c) => c.id);
    const tlv = countriesConfig.find((c) => c.id === 'telaviv');
    expect(tlv).toBeDefined();
    expect(tlv.name).toBe('Tel Aviv');
    expect(tlv.regionLabel).toBe('Neighborhoods');
    expect(tlv.geoFile).toBe('tel-aviv.json');
    expect(ids.indexOf('telaviv')).toBe(ids.indexOf('nyc') + 1);
  });

  it('has all 71 neighborhoods with unique ids across 15 quarters', () => {
    expect(telAviv.features).toHaveLength(71);
    const ids = telAviv.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(71);
    const quarters = new Set(telAviv.features.map((f) => f.properties.borough));
    expect(quarters.size).toBe(15);
    expect(quarters).toContain('Quarter 1');
    expect(quarters).toContain('Quarter 15');
    const names = telAviv.features.map((f) => f.properties.name);
    expect(names).toContain('Florentin');
    expect(names).toContain('Neve Tzedek');
    expect(names).toContain('Kerem HaTeimanim');
    expect(names).toContain('Ramat Aviv');
    expect(names).toContain('Ajami & Givat Aliya');
  });

  it('every neighborhood carries its Hebrew name for search', () => {
    for (const f of telAviv.features) {
      expect(f.properties.nameHe).toBeTruthy();
      expect(f.properties.nameHe).toMatch(/[֐-׿]/);
    }
    const florentin = telAviv.features.find((f) => f.properties.name === 'Florentin');
    expect(florentin.properties.nameHe).toBe('פלורנטין');
  });

  it('all rings are closed and inside the Tel Aviv bounding box', () => {
    for (const f of telAviv.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
          for (const [lon, lat] of ring) {
            expect(lon).toBeGreaterThan(34.73);
            expect(lon).toBeLessThan(34.87);
            expect(lat).toBeGreaterThan(32.02);
            expect(lat).toBeLessThan(32.16);
          }
        }
      }
    }
  });

  it('has achievements scaled to 71 neighborhoods', () => {
    const tlv = achievements.filter((a) => a.rule.country === 'telaviv');
    expect(tlv.map((a) => a.id)).toEqual([
      'tlv-5',
      'tlv-10',
      'tlv-25',
      'tlv-50',
      'tlv-complete',
    ]);
    expect(tlv.at(-1).rule.type).toBe('countryComplete');
  });
});
