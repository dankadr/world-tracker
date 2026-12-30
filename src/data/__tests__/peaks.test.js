import { describe, it, expect } from 'vitest';
import peaks from '../peaks.json';

const KNOWN_RANGES = ['Alps', 'Himalayas', 'Andes', 'Israel', 'Other'];

describe('Mountain peaks data', () => {
  it('has a starter set covering Alps, Himalayas, Andes and Israel', () => {
    expect(peaks.length).toBeGreaterThanOrEqual(50);
    for (const range of ['Alps', 'Himalayas', 'Andes', 'Israel']) {
      expect(peaks.filter((p) => p.range === range).length, range).toBeGreaterThanOrEqual(10);
    }
  });

  it('has unique stable slug ids', () => {
    const ids = peaks.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^[a-z0-9-]+$/));
  });

  it('every peak has valid coordinates, elevation and range', () => {
    peaks.forEach((p) => {
      expect(p.name, p.id).toBeTruthy();
      expect(KNOWN_RANGES, p.id).toContain(p.range);
      expect(p.country, p.id).toBeTruthy();
      expect(p.countryCode, p.id).toMatch(/^[a-z]{2}$/);
      expect(p.lat, p.id).toBeGreaterThanOrEqual(-90);
      expect(p.lat, p.id).toBeLessThanOrEqual(90);
      expect(p.lng, p.id).toBeGreaterThanOrEqual(-180);
      expect(p.lng, p.id).toBeLessThanOrEqual(180);
      // Mount Sodom sits below sea level; Everest caps the top end.
      expect(p.elevationM, p.id).toBeGreaterThan(-500);
      expect(p.elevationM, p.id).toBeLessThanOrEqual(8849);
    });
  });

  it('includes the headline summits of each range', () => {
    const names = peaks.map((p) => p.name);
    expect(names).toContain('Mont Blanc');
    expect(names).toContain('Matterhorn');
    expect(names).toContain('Mount Everest');
    expect(names).toContain('K2');
    expect(names).toContain('Aconcagua');
    expect(names).toContain('Mount Hermon');
    const everest = peaks.find((p) => p.id === 'everest');
    expect(everest.elevationM).toBe(Math.max(...peaks.map((p) => p.elevationM)));
  });

  it('Israel peaks are inside Israel bounds', () => {
    peaks
      .filter((p) => p.range === 'Israel')
      .forEach((p) => {
        expect(p.countryCode).toBe('il');
        expect(p.lat).toBeGreaterThan(29);
        expect(p.lat).toBeLessThan(34);
        expect(p.lng).toBeGreaterThan(34);
        expect(p.lng).toBeLessThan(36.5);
      });
  });

  it('Himalayas includes all fourteen eight-thousanders (#304)', () => {
    const himalayas = peaks.filter((p) => p.range === 'Himalayas');
    expect(himalayas.length).toBeGreaterThanOrEqual(19);
    const eightThousanders = himalayas.filter((p) => p.elevationM >= 8000);
    expect(eightThousanders.map((p) => p.id).sort()).toEqual([
      'annapurna-i', 'broad-peak', 'cho-oyu', 'dhaulagiri', 'everest',
      'gasherbrum-i', 'gasherbrum-ii', 'k2', 'kangchenjunga', 'lhotse',
      'makalu', 'manaslu', 'nanga-parbat', 'shishapangma',
    ]);
    // Karakoram summits keep range Himalayas with a subrange label (K2 decision).
    for (const id of ['k2', 'gasherbrum-i', 'broad-peak', 'gasherbrum-ii']) {
      expect(peaks.find((p) => p.id === id).subrange, id).toBe('Karakoram');
    }
    himalayas.forEach((p) => {
      expect(p.lat, p.id).toBeGreaterThan(26);
      expect(p.lat, p.id).toBeLessThan(37);
      expect(p.lng, p.id).toBeGreaterThan(73);
      expect(p.lng, p.id).toBeLessThan(90);
    });
  });
});
