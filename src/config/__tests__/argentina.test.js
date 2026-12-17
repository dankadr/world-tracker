import { describe, it, expect } from 'vitest';
import countriesConfig from '../countries.json';
import argentina from '../../data/argentina.json';

describe('Argentina provinces', () => {
  it('is registered in countries config', () => {
    const ar = countriesConfig.find((c) => c.id === 'ar');
    expect(ar).toBeDefined();
    expect(ar.name).toBe('Argentina');
    expect(ar.regionLabel).toBe('Provinces');
    expect(ar.geoFile).toBe('argentina.json');
  });

  it('has all 24 provinces with unique ISO ids', () => {
    expect(argentina.features).toHaveLength(24);
    const ids = argentina.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(24);
    const names = argentina.features.map((f) => f.properties.name);
    // Patagonia provinces
    expect(names).toContain('Neuquén');
    expect(names).toContain('Río Negro');
    expect(names).toContain('Chubut');
    expect(names).toContain('Santa Cruz');
    expect(names).toContain('Tierra del Fuego');
  });

  it('excludes Falkland Islands and Antarctica from Tierra del Fuego', () => {
    const tdf = argentina.features.find((f) => f.properties.id === 'V');
    const polys =
      tdf.geometry.type === 'MultiPolygon'
        ? tdf.geometry.coordinates
        : [tdf.geometry.coordinates];
    for (const poly of polys) {
      for (const ring of poly) {
        for (const [lon, lat] of ring) {
          // Falklands sit east of -63; Antarctica south of -56.
          expect(lon).toBeLessThan(-63);
          expect(lat).toBeGreaterThan(-56);
        }
      }
    }
  });

  it('all province rings are closed', () => {
    for (const f of argentina.features) {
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
});
