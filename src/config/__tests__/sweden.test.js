import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import countriesConfig from '../countries.json';
import sweden from '../../data/sweden.json';

describe('Sweden counties', () => {
  it('is registered in countries config', () => {
    const entry = countriesConfig.find((c) => c.id === 'se');
    expect(entry).toBeDefined();
    expect(entry.name).toBe('Sweden');
    expect(entry.regionLabel).toBe('Counties');
    expect(entry.geoFile).toBe('sweden.json');
  });

  it('has all 21 counties with unique ISO ids', () => {
    expect(sweden.features).toHaveLength(21);
    const ids = sweden.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(21);
    expect([...ids].sort()).toEqual([
      'AB',
      'AC',
      'BD',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
      'K',
      'M',
      'N',
      'O',
      'S',
      'T',
      'U',
      'W',
      'X',
      'Y',
      'Z',
    ]);
    const names = sweden.features.map((f) => f.properties.name);
    expect(names).toContain('Stockholm');
    expect(names).toContain('Norrbotten');
    expect(names).toContain('Skåne');
    expect(names).toContain('Gotland');
    expect(names).toContain('Västra Götaland');
    expect(names).toContain('Örebro');
  });

  it('all county rings are closed', () => {
    for (const f of sweden.features) {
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

  it('county rings have no self-intersections', () => {
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const segmentsCross = (p1, p2, p3, p4) =>
      orient(p1, p2, p3) !== orient(p1, p2, p4) &&
      orient(p3, p4, p1) !== orient(p3, p4, p2);
    const crossings = [];
    for (const f of sweden.features) {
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

  it('matches the pinned generated-artifact hash', () => {
    // Regenerate with: node scripts/process-geodata.cjs se
    // (pinned Natural Earth v5.1.2 source; see SWEDEN_SOURCE in that script).
    // If this fails, the checked-in data no longer matches the generator —
    // regenerate rather than updating the hash by hand.
    // Vitest runs from the repo root (see package.json "test" script).
    const bytes = readFileSync(join(process.cwd(), 'src/data/sweden.json'));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      '667b2b7fc3714e45d627d96a3d0b5b046ca0f6ec9cdffe290b70f2e05319aa32',
    );
  });

  it('counties have no pairwise positive-area overlap', () => {
    // Regression: per-feature simplification made neighbouring county
    // boundaries cross each other (362 proper crossings), so the polygons
    // overlapped with positive area. Adjacent counties must share their
    // boundary exactly: no proper segment crossings between features, and
    // no vertex or segment midpoint of one county strictly inside another
    // (the latter also catches containment without boundary crossings).
    const polysOf = (f) =>
      f.geometry.type === 'MultiPolygon'
        ? f.geometry.coordinates
        : [f.geometry.coordinates];
    const orient = (a, b, c) => {
      const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      return Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
    };
    const properlyCross = ([a, b], [c, d]) =>
      orient(a, b, c) * orient(a, b, d) < 0 &&
      orient(c, d, a) * orient(c, d, b) < 0;
    const pointOnSegment = (pt, [a, b]) =>
      orient(a, b, pt) === 0 &&
      pt[0] >= Math.min(a[0], b[0]) - 1e-12 &&
      pt[0] <= Math.max(a[0], b[0]) + 1e-12 &&
      pt[1] >= Math.min(a[1], b[1]) - 1e-12 &&
      pt[1] <= Math.max(a[1], b[1]) + 1e-12;
    const pointInRing = (pt, ring) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (
          yi > pt[1] !== yj > pt[1] &&
          pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi
        ) {
          inside = !inside;
        }
      }
      return inside;
    };

    const counties = sweden.features.map((f) => {
      const segments = [];
      const probePoints = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const poly of polysOf(f)) {
        for (const ring of poly) {
          for (let i = 0; i + 1 < ring.length; i++) {
            const a = ring[i];
            const b = ring[i + 1];
            segments.push([a, b]);
            probePoints.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
            minX = Math.min(minX, a[0]);
            minY = Math.min(minY, a[1]);
            maxX = Math.max(maxX, a[0]);
            maxY = Math.max(maxY, a[1]);
          }
        }
      }
      return {
        id: f.properties.id,
        polys: polysOf(f),
        segments,
        probePoints,
        bbox: { minX, minY, maxX, maxY },
      };
    });

    const strictlyInside = (pt, county) => {
      if (county.segments.some((seg) => pointOnSegment(pt, seg))) return false;
      return county.polys.some(
        (poly) =>
          pointInRing(pt, poly[0]) &&
          poly.slice(1).every((hole) => !pointInRing(pt, hole)),
      );
    };
    const inBbox = (pt, bbox) =>
      pt[0] > bbox.minX && pt[0] < bbox.maxX && pt[1] > bbox.minY && pt[1] < bbox.maxY;

    const overlaps = [];
    for (let i = 0; i < counties.length; i++) {
      for (let j = i + 1; j < counties.length; j++) {
        const a = counties[i];
        const b = counties[j];
        if (
          a.bbox.maxX < b.bbox.minX ||
          b.bbox.maxX < a.bbox.minX ||
          a.bbox.maxY < b.bbox.minY ||
          b.bbox.maxY < a.bbox.minY
        ) {
          continue;
        }
        for (const segA of a.segments) {
          for (const segB of b.segments) {
            if (
              Math.max(segA[0][0], segA[1][0]) < Math.min(segB[0][0], segB[1][0]) ||
              Math.max(segB[0][0], segB[1][0]) < Math.min(segA[0][0], segA[1][0]) ||
              Math.max(segA[0][1], segA[1][1]) < Math.min(segB[0][1], segB[1][1]) ||
              Math.max(segB[0][1], segB[1][1]) < Math.min(segA[0][1], segA[1][1])
            ) {
              continue;
            }
            if (properlyCross(segA, segB)) {
              overlaps.push(`${a.id}/${b.id} boundary crossing`);
            }
          }
        }
        for (const [from, into] of [
          [a, b],
          [b, a],
        ]) {
          for (const pt of from.probePoints) {
            if (inBbox(pt, into.bbox) && strictlyInside(pt, into)) {
              overlaps.push(`${from.id} point strictly inside ${into.id}`);
            }
          }
        }
      }
    }
    expect(overlaps).toEqual([]);
  });
});
