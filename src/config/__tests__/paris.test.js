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

  // Regression: simplifying each quartier independently made neighbouring
  // boundaries cross (94 feature pairs overlapped). The shipped geometry
  // is simplified per shared arc, so no two quartiers may properly cross.
  it('no two quartiers overlap (pairwise boundary crossings)', () => {
    const orient = (p, q, r) =>
      Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    const segmentsOf = (f) => {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      const segs = [];
      for (const poly of polys) {
        for (const ring of poly) {
          for (let i = 0; i + 1 < ring.length; i++) {
            if (ring[i][0] !== ring[i + 1][0] || ring[i][1] !== ring[i + 1][1]) {
              segs.push([ring[i], ring[i + 1]]);
            }
          }
        }
      }
      return segs;
    };
    const bboxOf = (segs) => [
      Math.min(...segs.flatMap(([a, b]) => [a[0], b[0]])),
      Math.min(...segs.flatMap(([a, b]) => [a[1], b[1]])),
      Math.max(...segs.flatMap(([a, b]) => [a[0], b[0]])),
      Math.max(...segs.flatMap(([a, b]) => [a[1], b[1]])),
    ];
    const perFeature = paris.features.map((f) => {
      const segs = segmentsOf(f);
      return { id: f.properties.id, segs, bbox: bboxOf(segs) };
    });
    const crossingPairs = [];
    for (let i = 0; i < perFeature.length; i++) {
      for (let j = i + 1; j < perFeature.length; j++) {
        const A = perFeature[i];
        const B = perFeature[j];
        if (
          A.bbox[0] > B.bbox[2] ||
          B.bbox[0] > A.bbox[2] ||
          A.bbox[1] > B.bbox[3] ||
          B.bbox[1] > A.bbox[3]
        ) {
          continue;
        }
        let crossed = false;
        for (const [a, b] of A.segs) {
          for (const [c, d] of B.segs) {
            if (
              orient(a, b, c) * orient(a, b, d) < 0 &&
              orient(c, d, a) * orient(c, d, b) < 0
            ) {
              crossed = true;
              break;
            }
          }
          if (crossed) break;
        }
        if (crossed) crossingPairs.push(`${A.id} vs ${B.id}`);
      }
    }
    expect(crossingPairs).toEqual([]);
  });

  it('carries ODbL attribution with source, license and data links', () => {
    const par = countriesConfig.find((c) => c.id === 'paris');
    expect(par.dataAttribution).toContain('Quartiers administratifs');
    expect(par.dataAttribution).toContain(
      'https://opendata.paris.fr/explore/dataset/quartier_paris/',
    );
    expect(par.dataAttribution).toContain(
      'https://opendatacommons.org/licenses/odbl/1-0/',
    );
    expect(par.dataAttribution).toContain('src/data/paris.json');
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
