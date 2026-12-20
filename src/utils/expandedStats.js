// Expanded travel stats: pure calculations, no storage access.
// Data sources: country area/population from src/config/countryMeta.json,
// continent assignment from src/config/continents.json, country list from
// src/data/world.json (238 features). Dated visits come from the per-tracker
// `dates-<tracker>` records; world countries have no per-country dates and
// the data model stores no repeat-visit counts.

export const WORLD_LAND_AREA_KM2 = 148940000;

export function computeContinentStats(features, continentMap, visitedIds, continents) {
  const visited = new Set(visitedIds);
  const stats = {};
  continents.forEach((c) => { stats[c] = { total: 0, visited: 0, remaining: 0, pct: 0 }; });
  for (const f of features) {
    const continent = continentMap[f.properties.id];
    if (!continent || !stats[continent]) continue;
    stats[continent].total++;
    if (visited.has(f.properties.id)) stats[continent].visited++;
  }
  for (const s of Object.values(stats)) {
    s.remaining = s.total - s.visited;
    s.pct = s.total > 0 ? Math.round((s.visited / s.total) * 100) : 0;
  }
  return stats;
}

export function computeLandAreaStats(visitedIds, countryMeta, nameById = {}) {
  let totalArea = 0;
  let counted = 0;
  let largest = null;
  let smallest = null;
  for (const code of visitedIds) {
    const meta = countryMeta[code];
    if (!meta || typeof meta.area !== 'number') continue;
    counted++;
    totalArea += meta.area;
    const name = nameById[code] || code;
    if (!largest || meta.area > largest.area) largest = { code, name, area: meta.area };
    if (!smallest || meta.area < smallest.area) smallest = { code, name, area: meta.area };
  }
  if (counted === 0) return null;
  return {
    totalArea,
    counted,
    areaPct: Math.round((totalArea / WORLD_LAND_AREA_KM2) * 1000) / 10,
    remainingArea: WORLD_LAND_AREA_KM2 - totalArea,
    averageArea: Math.round(totalArea / counted),
    largest,
    smallest,
  };
}

// timeline: [{ date: 'YYYY-MM-DD', ... }] dated region visits.
export function computeYearStats(timeline) {
  const byYear = new Map();
  const monthCounts = new Array(12).fill(0);
  for (const entry of timeline) {
    const date = entry?.date;
    if (!date || typeof date !== 'string' || date.length < 7) continue;
    const year = parseInt(date.substring(0, 4), 10);
    const month = parseInt(date.substring(5, 7), 10) - 1;
    if (!(year >= 2000 && year <= 2100)) continue;
    byYear.set(year, (byYear.get(year) || 0) + 1);
    if (month >= 0 && month < 12) monthCounts[month]++;
  }
  if (byYear.size === 0) return null;

  const years = [...byYear.entries()]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year - b.year);

  // Longest run of consecutive years with at least one dated visit.
  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < years.length; i++) {
    run = years[i].year === years[i - 1].year + 1 ? run + 1 : 1;
    if (run > longestStreak) longestStreak = run;
  }
  // Current streak: consecutive years ending at the most recent active year.
  let currentStreak = 1;
  for (let i = years.length - 1; i > 0; i--) {
    if (years[i].year === years[i - 1].year + 1) currentStreak++;
    else break;
  }

  const bestYear = years.reduce((a, b) => (b.count > a.count ? b : a));
  const busiestMonthIndex = monthCounts.indexOf(Math.max(...monthCounts));

  return {
    years,
    activeYears: years.length,
    firstYear: years[0].year,
    lastYear: years[years.length - 1].year,
    totalDatedVisits: years.reduce((s, y) => s + y.count, 0),
    longestStreak,
    currentStreak,
    bestYear,
    monthCounts,
    busiestMonthIndex,
    busiestMonthCount: monthCounts[busiestMonthIndex],
  };
}
