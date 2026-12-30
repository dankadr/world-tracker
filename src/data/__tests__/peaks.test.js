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

  it('Andes includes the next-highest Puna and Peruvian summits (#307)', () => {
    const andes = peaks.filter((p) => p.range === 'Andes');
    expect(andes.length).toBeGreaterThanOrEqual(19);
    const ids = andes.map((p) => p.id);
    for (const id of ['monte-pissis', 'cerro-bonete', 'nevado-tres-cruces',
      'llullaillaco', 'mercedario', 'yerupaja', 'coropuna', 'alpamayo']) {
      expect(ids, id).toContain(id);
    }
    // Aconcagua stays the highest Andes entry; the top-8 are all >= 6700 m.
    const sorted = [...andes].sort((a, b) => b.elevationM - a.elevationM);
    expect(sorted[0].id).toBe('aconcagua');
    expect(sorted[7].elevationM).toBeGreaterThanOrEqual(6700);
    andes.forEach((p) => {
      expect(p.lat, p.id).toBeLessThan(0);
      expect(p.lat, p.id).toBeGreaterThan(-56);
      expect(p.lng, p.id).toBeGreaterThan(-82);
      expect(p.lng, p.id).toBeLessThan(-65);
    });
    // Source accuracy (Sulley CR): IGN / INAIGEM surveyed summits, each
    // new record carries its source.
    const byId = Object.fromEntries(andes.map((p) => [p.id, p]));
    expect(byId['monte-pissis'].elevationM).toBe(6788);
    expect(byId['cerro-bonete'].name).toBe('Cerro Bonete Chico');
    expect(byId['nevado-tres-cruces'].elevationM).toBe(6749);
    expect(byId['nevado-tres-cruces'].lat).toBeCloseTo(-27.098889, 6);
    expect(byId['nevado-tres-cruces'].lng).toBeCloseTo(-68.777778, 6);
    expect(byId['mercedario'].elevationM).toBe(6715);
    expect(byId['coropuna'].elevationM).toBe(6424);
    expect(byId['coropuna'].lat).toBeCloseTo(-15.546083, 6);
    expect(byId['coropuna'].lng).toBeCloseTo(-72.660175, 6);
    for (const id of ['monte-pissis', 'cerro-bonete', 'nevado-tres-cruces',
      'llullaillaco', 'mercedario', 'yerupaja', 'coropuna', 'alpamayo']) {
      expect(byId[id].source, id).toMatch(/^https:\/\//);
    }
  });
});
