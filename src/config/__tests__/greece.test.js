import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import countriesConfig from '../countries.json';
import greece from '../../data/greece.json';
import buildGreeceScript from '../../../scripts/build-greece.cjs';

const { EXPECTED_OUTPUT_SHA256, simplifySharedArcs } = buildGreeceScript;

describe('Greece regions', () => {
  it('is registered in countries config', () => {
    const entry = countriesConfig.find((c) => c.id === 'gr');
    expect(entry).toBeDefined();
    expect(entry.name).toBe('Greece');
    expect(entry.regionLabel).toBe('Regions');
    expect(entry.geoFile).toBe('greece.json');
  });

  it('has all 13 regions with unique ISO ids', () => {
    expect(greece.features).toHaveLength(13);
    const ids = greece.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(13);
    expect([...ids].sort()).toEqual([
      'A',
      'A1',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'J',
      'K',
      'L',
      'M',
    ]);
    const names = greece.features.map((f) => f.properties.name);
    expect(names).toContain('Attica');
    expect(names).toContain('Crete');
    expect(names).toContain('Central Macedonia');
    expect(names).toContain('Peloponnese');
    expect(names).toContain('South Aegean');
    expect(names).toContain('Ionian Islands');
  });

  it('all region rings are closed', () => {
    for (const f of greece.features) {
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

  it('region rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of greece.features) {
      const polys =
        f.geometry.type === 'MultiPolygon'
          ? f.geometry.coordinates
          : [f.geometry.coordinates];
      for (const poly of polys) {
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

  // Regression: the first Greece file was simplified ring-by-ring, so the
  // two sides of a shared border diverged and crossed each other 60 times
  // across 6 region pairs (positive-area overlaps). Shared-arc generation
  // (scripts/build-greece.cjs) must keep every pair of regions disjoint:
  // no proper boundary crossings, and no vertex strictly inside another
  // region (which would also be a positive-area overlap).
  it('regions do not overlap each other', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const properlyCross = (p1, p2, p3, p4) => {
      const o = [
        orient(p1, p2, p3),
        orient(p1, p2, p4),
        orient(p3, p4, p1),
        orient(p3, p4, p2),
      ];
      return o.every((v) => v !== 0) && o[0] !== o[1] && o[2] !== o[3];
    };
    const polygonsOf = (f) =>
      f.geometry.type === 'MultiPolygon'
        ? f.geometry.coordinates
        : [f.geometry.coordinates];
    const segmentsOf = (f) =>
      polygonsOf(f).flatMap((poly) =>
        poly.flatMap((ring) =>
          ring.slice(0, -1).map((pt, i) => [pt, ring[i + 1]])
        )
      );
    const bboxOf = (ring) => [
      Math.min(...ring.map((p) => p[0])),
      Math.min(...ring.map((p) => p[1])),
      Math.max(...ring.map((p) => p[0])),
      Math.max(...ring.map((p) => p[1])),
    ];
    // 'boundary' | 'inside' | 'outside' for a point vs one ring.
    const ringStatus = (pt, ring) => {
      let inside = false;
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const b = ring[i + 1];
        if (
          orient(a, b, pt) === 0 &&
          pt[0] >= Math.min(a[0], b[0]) - 1e-12 &&
          pt[0] <= Math.max(a[0], b[0]) + 1e-12 &&
          pt[1] >= Math.min(a[1], b[1]) - 1e-12 &&
          pt[1] <= Math.max(a[1], b[1]) + 1e-12
        ) {
          return 'boundary';
        }
        if (a[1] > pt[1] !== b[1] > pt[1]) {
          const x = a[0] + ((pt[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
          if (x > pt[0]) inside = !inside;
        }
      }
      return inside ? 'inside' : 'outside';
    };
    const strictlyInsideFeature = (pt, f) =>
      polygonsOf(f).some((poly) => {
        const [minX, minY, maxX, maxY] = bboxOf(poly[0]);
        if (pt[0] < minX || pt[0] > maxX || pt[1] < minY || pt[1] > maxY) {
          return false;
        }
        return (
          ringStatus(pt, poly[0]) === 'inside' &&
          poly.slice(1).every((hole) => ringStatus(pt, hole) === 'outside')
        );
      });

    const problems = [];
    const features = greece.features;
    const segments = features.map(segmentsOf);
    for (let i = 0; i < features.length; i++) {
      for (let j = i + 1; j < features.length; j++) {
        for (const [a, b] of segments[i]) {
          for (const [c, d] of segments[j]) {
            if (
              Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
              Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
              Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
              Math.max(c[1], d[1]) < Math.min(a[1], b[1])
            ) {
              continue;
            }
            if (properlyCross(a, b, c, d)) {
              problems.push(
                `${features[i].properties.id}/${features[j].properties.id} crossing`
              );
            }
          }
        }
        for (const [owner, other] of [
          [features[i], features[j]],
          [features[j], features[i]],
        ]) {
          for (const poly of polygonsOf(owner)) {
            for (const ring of poly) {
              for (const pt of ring.slice(0, -1)) {
                if (strictlyInsideFeature(pt, other)) {
                  problems.push(
                    `${owner.properties.id} vertex ${pt} inside ${other.properties.id}`
                  );
                }
              }
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  // Parity: the checked-in data file must be exactly what the pinned
  // generator produces. Regenerating from the pinned Natural Earth source
  // (node scripts/build-greece.cjs --check) verifies the same hash.
  it('matches the pinned generator output hash', () => {
    const digest = createHash('sha256')
      .update(JSON.stringify(greece))
      .digest('hex');
    expect(digest).toBe(EXPECTED_OUTPUT_SHA256);
  });

  it('generator simplifies a shared border arc once for both neighbours', () => {
    const border = [
      [1, 0],
      [1.2, 0.5],
      [0.8, 1],
      [1.1, 1.5],
      [1, 2],
    ];
    const left = {
      type: 'Feature',
      properties: { id: 'L', name: 'Left' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[0, 0], ...border, [0, 2], [0, 0]]],
      },
    };
    const right = {
      type: 'Feature',
      properties: { id: 'R', name: 'Right' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[1, 0], [2, 0], [2, 2], ...border.slice().reverse(), [1, 0]],
        ],
      },
    };
    const [simplifiedLeft, simplifiedRight] = simplifySharedArcs(
      [left, right],
      0.3
    );
    const arcBetween = (ring, from, to) => {
      const start = ring.findIndex((p) => p[0] === from[0] && p[1] === from[1]);
      const arc = [];
      for (let i = start; ; i = (i + 1) % (ring.length - 1)) {
        arc.push(ring[i]);
        if (ring[i][0] === to[0] && ring[i][1] === to[1]) break;
      }
      return arc;
    };
    const leftBorder = arcBetween(
      simplifiedLeft.geometry.coordinates[0],
      [1, 0],
      [1, 2]
    );
    const rightBorder = arcBetween(
      simplifiedRight.geometry.coordinates[0],
      [1, 2],
      [1, 0]
    );
    expect(leftBorder.length).toBeLessThan(border.length);
    expect(rightBorder).toEqual(leftBorder.slice().reverse());
  });
});
