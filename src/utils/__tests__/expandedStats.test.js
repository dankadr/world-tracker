import { describe, it, expect } from 'vitest';
import {
  computeContinentStats,
  computeLandAreaStats,
  computeYearStats,
  WORLD_LAND_AREA_KM2,
} from '../expandedStats';

const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania'];

describe('computeContinentStats', () => {
  const features = [
    { properties: { id: 'il' } },
    { properties: { id: 'jp' } },
    { properties: { id: 'fr' } },
    { properties: { id: 'de' } },
    { properties: { id: 'aq' } },
  ];
  const map = { il: 'Asia', jp: 'Asia', fr: 'Europe', de: 'Europe', aq: 'Antarctica' };

  it('counts visited, total, remaining and pct per continent', () => {
    const stats = computeContinentStats(features, map, ['il', 'fr', 'de'], CONTINENTS);
    expect(stats.Asia).toEqual({ total: 2, visited: 1, remaining: 1, pct: 50 });
    expect(stats.Europe).toEqual({ total: 2, visited: 2, remaining: 0, pct: 100 });
    expect(stats.Africa).toEqual({ total: 0, visited: 0, remaining: 0, pct: 0 });
  });

  it('ignores uninhabited continents and unknown ids', () => {
    const stats = computeContinentStats(features, map, ['aq', 'xx'], CONTINENTS);
    expect(Object.keys(stats)).toEqual(CONTINENTS);
    expect(stats.Asia.visited).toBe(0);
  });
});

describe('computeLandAreaStats', () => {
  const meta = {
    il: { area: 21937 },
    us: { area: 9525067 },
    mc: { area: 2 },
  };
  const names = { il: 'Israel', us: 'United States', mc: 'Monaco' };

  it('sums area, pct of world land, largest and smallest', () => {
    const stats = computeLandAreaStats(['il', 'us', 'mc'], meta, names);
    expect(stats.totalArea).toBe(21937 + 9525067 + 2);
    expect(stats.areaPct).toBe(Math.round((stats.totalArea / WORLD_LAND_AREA_KM2) * 1000) / 10);
    expect(stats.largest.name).toBe('United States');
    expect(stats.smallest.name).toBe('Monaco');
    expect(stats.remainingArea).toBe(WORLD_LAND_AREA_KM2 - stats.totalArea);
  });

  it('skips codes without metadata and returns null when none counted', () => {
    expect(computeLandAreaStats(['xx'], meta, names)).toBeNull();
    expect(computeLandAreaStats([], meta, names)).toBeNull();
  });
});

describe('computeYearStats', () => {
  const timeline = [
    { date: '2022-05-01' },
    { date: '2023-01-15' },
    { date: '2023-08-20' },
    { date: '2024-03-03' },
    { date: '2026-12-01' },
    { date: 'bad' },
    { date: null },
  ];

  it('groups by year and finds streaks and best year', () => {
    const stats = computeYearStats(timeline);
    expect(stats.years).toEqual([
      { year: 2022, count: 1 },
      { year: 2023, count: 2 },
      { year: 2024, count: 1 },
      { year: 2026, count: 1 },
    ]);
    expect(stats.longestStreak).toBe(3);
    expect(stats.currentStreak).toBe(1);
    expect(stats.bestYear).toEqual({ year: 2023, count: 2 });
    expect(stats.totalDatedVisits).toBe(5);
    expect(stats.activeYears).toBe(4);
  });

  it('counts visits per month for the heatmap', () => {
    const stats = computeYearStats(timeline);
    expect(stats.monthCounts[0]).toBe(1); // January
    expect(stats.monthCounts[11]).toBe(1); // December
    expect(stats.busiestMonthCount).toBe(1);
  });

  it('ignores invalid or partial dates entirely', () => {
    expect(computeYearStats([{ date: '2024-99-01' }])).toBeNull();
    expect(computeYearStats([{ date: '2023-02-30' }])).toBeNull();
    expect(computeYearStats([{ date: '2024-05' }])).toBeNull();
    const stats = computeYearStats([{ date: '2024-99-01' }, { date: '2024-06-15' }]);
    expect(stats.years).toEqual([{ year: 2024, count: 1 }]);
    expect(stats.totalDatedVisits).toBe(1);
    expect(stats.busiestMonthIndex).toBe(5);
    expect(stats.busiestMonthCount).toBe(1);
  });

  it('returns null with no dated visits', () => {
    expect(computeYearStats([])).toBeNull();
    expect(computeYearStats([{ date: 'nope' }])).toBeNull();
  });
});
