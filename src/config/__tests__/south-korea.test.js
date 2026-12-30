// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import countriesConfig from '../countries.json';
import southKorea from '../../data/south-korea.json';

// south-korea.json is a generated artifact. It is built by
// scripts/generate_south_korea.py from the pinned Natural Earth
// v5.1.2 admin-1 source (public domain) with shared-arc
// simplification: each shared border is simplified once, so
// adjacent regions keep identical boundary vertices. If this hash
// changes, regenerate with that script and update the hash here in
// the same change -- do not hand-edit the data file.
const GENERATED_SHA256 =
  '1dbd78019280010bdfacdcf249f4a4e52adcf036c60f4ade826c36c33589c3c7';

const polygonsOf = (feature) =>
  feature.geometry.type === 'MultiPolygon'
    ? feature.geometry.coordinates
    : [feature.geometry.coordinates];

describe('South Korea regions', () => {
  it('is registered in countries config', () => {
    const entry = countriesConfig.find((c) => c.id === 'kr');
    expect(entry).toBeDefined();
    expect(entry.name).toBe('South Korea');
    expect(entry.regionLabel).toBe('Regions');
    expect(entry.geoFile).toBe('south-korea.json');
  });

  it('matches the generated-artifact hash', () => {
    const bytes = readFileSync(
      new URL('../../data/south-korea.json', import.meta.url),
    );
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      GENERATED_SHA256,
    );
  });

  it('has all 17 regions with unique ISO ids', () => {
    expect(southKorea.features).toHaveLength(17);
    const ids = southKorea.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(17);
    expect([...ids].sort()).toEqual([
      '11',
      '26',
      '27',
      '28',
      '29',
      '30',
      '31',
      '41',
      '42',
      '43',
      '44',
      '45',
      '46',
      '47',
      '48',
      '49',
      '50',
    ]);
    const names = southKorea.features.map((f) => f.properties.name);
    expect(names).toContain('Seoul');
    expect(names).toContain('Busan');
    expect(names).toContain('Jeju');
    expect(names).toContain('Gyeonggi');
    expect(names).toContain('Gangwon');
    expect(names).toContain('Sejong');
  });

  it('keeps the source id/name/polygon-count mapping unchanged', () => {
    // Exact Natural Earth v5.1.2 mapping: no region is renamed,
    // merged, split or reassigned by generation.
    const expected = {
      11: ['Seoul', 1],
      26: ['Busan', 1],
      27: ['Daegu', 1],
      28: ['Incheon', 2],
      29: ['Gwangju', 1],
      30: ['Daejeon', 1],
      31: ['Ulsan', 1],
      41: ['Gyeonggi', 10],
      42: ['Gangwon', 1],
      43: ['North Chungcheong', 1],
      44: ['South Chungcheong', 2],
      45: ['North Jeolla', 2],
      46: ['South Jeolla', 31],
      47: ['North Gyeongsang', 2],
      48: ['South Gyeongsang', 8],
      49: ['Jeju', 1],
      50: ['Sejong', 1],
    };
    for (const feature of southKorea.features) {
      const [name, polygonCount] = expected[feature.properties.id];
      expect(feature.properties.name).toBe(name);
      expect(polygonsOf(feature)).toHaveLength(polygonCount);
    }
  });

  it('preserves the offshore Gyeonggi polygons as the source maps them', () => {
    // Natural Earth assigns 10 polygons to KR-41 (Gyeonggi),
    // including two offshore island polygons west of 125E.
    // Generation preserves that source mapping; it does not
    // reassign those islands to another region.
    const gyeonggi = southKorea.features.find((f) => f.properties.id === '41');
    const polygons = polygonsOf(gyeonggi);
    expect(polygons).toHaveLength(10);
    const westOf125 = polygons.filter((polygon) =>
      polygon.every((ring) => ring.every(([lon]) => lon < 125)),
    );
    expect(westOf125).toHaveLength(2);
    const minLon = Math.min(
      ...polygons.flatMap((polygon) =>
        polygon.flatMap((ring) => ring.map(([lon]) => lon)),
      ),
    );
    expect(minLon).toBeLessThan(124.7);
  });

  it('all region rings are closed', () => {
    for (const f of southKorea.features) {
      for (const poly of polygonsOf(f)) {
        for (const ring of poly) {
          expect(ring.length).toBeGreaterThanOrEqual(4);
          expect(ring[0]).toEqual(ring[ring.length - 1]);
        }
      }
    }
  });

  it('region rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of southKorea.features) {
      for (const poly of polygonsOf(f)) {
        for (const ring of poly) {
          const n = ring.length - 1;
          for (let i = 0; i < n; i++) {
            const [ax, ay] = ring[i];
            const [bx, by] = ring[i + 1];
            for (let j = i + 2; j < n; j++) {
              if (i === 0 && j === n - 1) continue;
              const [cx, cy] = ring[j];
              const [dx, dy] = ring[j + 1];
              if (
                Math.max(ax, bx) < Math.min(cx, dx) ||
                Math.max(cx, dx) < Math.min(ax, bx) ||
                Math.max(ay, by) < Math.min(cy, dy) ||
                Math.max(cy, dy) < Math.min(ay, by)
              ) {
                continue;
              }
              if (segmentsCross(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
                crossings.push(`${f.properties.name} segments ${i}/${j}`);
              }
            }
          }
        }
      }
    }
    expect(crossings).toEqual([]);
  });

  it('no pair of regions overlaps with positive area', () => {
    // Regression: simplifying each ring independently dropped
    // different vertices on the two sides of shared borders,
    // producing 124 proper boundary crossings across 16 region
    // pairs. Shared-arc generation must keep every pair clean:
    // no proper boundary crossing, and no vertex of one region
    // strictly inside another (holes excluded, boundary contact
    // allowed -- enclaves such as Seoul sit in a Gyeonggi hole).
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const properlyCross = (p1, p2, p3, p4) => {
      const signs = [
        orient(p1, p2, p3),
        orient(p1, p2, p4),
        orient(p3, p4, p1),
        orient(p3, p4, p2),
      ];
      return (
        signs.every((s) => s !== 0) &&
        signs[0] !== signs[1] &&
        signs[2] !== signs[3]
      );
    };
    const onSegment = (point, a, b) =>
      orient(a, b, point) === 0 &&
      Math.min(a[0], b[0]) <= point[0] &&
      point[0] <= Math.max(a[0], b[0]) &&
      Math.min(a[1], b[1]) <= point[1] &&
      point[1] <= Math.max(a[1], b[1]);
    const strictlyInside = (point, feature) => {
      for (const polygon of polygonsOf(feature)) {
        let inside = false;
        for (const ring of polygon) {
          for (let i = 0; i < ring.length - 1; i++) {
            const a = ring[i];
            const b = ring[i + 1];
            if (onSegment(point, a, b)) return false;
            if (a[1] > point[1] !== b[1] > point[1]) {
              const xAtY =
                a[0] + ((point[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
              if (point[0] < xAtY) inside = !inside;
            }
          }
        }
        if (inside) return true;
      }
      return false;
    };

    const segmentsOf = (feature) =>
      polygonsOf(feature).flatMap((polygon) =>
        polygon.flatMap((ring) =>
          ring.slice(0, -1).map((point, i) => [point, ring[i + 1]]),
        ),
      );
    const bboxOf = (segments) => [
      Math.min(...segments.flatMap(([a, b]) => [a[0], b[0]])),
      Math.min(...segments.flatMap(([a, b]) => [a[1], b[1]])),
      Math.max(...segments.flatMap(([a, b]) => [a[0], b[0]])),
      Math.max(...segments.flatMap(([a, b]) => [a[1], b[1]])),
    ];

    const features = southKorea.features;
    const allSegments = features.map(segmentsOf);
    const boxes = allSegments.map(bboxOf);
    const overlaps = [];

    for (let i = 0; i < features.length; i++) {
      for (let j = i + 1; j < features.length; j++) {
        if (
          boxes[i][2] < boxes[j][0] ||
          boxes[j][2] < boxes[i][0] ||
          boxes[i][3] < boxes[j][1] ||
          boxes[j][3] < boxes[i][1]
        ) {
          continue;
        }
        const pair = `${features[i].properties.id} x ${features[j].properties.id}`;
        for (const [a, b] of allSegments[i]) {
          for (const [c, d] of allSegments[j]) {
            if (
              Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
              Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
              Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
              Math.max(c[1], d[1]) < Math.min(a[1], b[1])
            ) {
              continue;
            }
            if (properlyCross(a, b, c, d)) {
              overlaps.push(`${pair} boundary crossing`);
            }
          }
        }
        const verticesOf = (segments) => [
          ...new Map(
            segments.flatMap(([a, b]) => [a, b]).map((p) => [p.join(','), p]),
          ).values(),
        ];
        for (const vertex of verticesOf(allSegments[i])) {
          if (
            vertex[0] > boxes[j][0] &&
            vertex[0] < boxes[j][2] &&
            vertex[1] > boxes[j][1] &&
            vertex[1] < boxes[j][3] &&
            strictlyInside(vertex, features[j])
          ) {
            overlaps.push(`${pair} vertex inside other region`);
          }
        }
        for (const vertex of verticesOf(allSegments[j])) {
          if (
            vertex[0] > boxes[i][0] &&
            vertex[0] < boxes[i][2] &&
            vertex[1] > boxes[i][1] &&
            vertex[1] < boxes[i][3] &&
            strictlyInside(vertex, features[i])
          ) {
            overlaps.push(`${pair} vertex inside other region`);
          }
        }
      }
    }
    expect(overlaps).toEqual([]);
  });
});
