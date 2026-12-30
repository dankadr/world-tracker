import { describe, it, expect } from 'vitest';
import {
  FREE_COUNTRY_LIMIT,
  canMarkInCountry,
  effectivePlan,
  normalizeSelection,
  remainingSlots,
  validateSelection,
} from '../entitlement';

const NOW = new Date('2026-12-30T00:00:00Z');
const FIVE = ['ch', 'us', 'jp', 'fr', 'de'];

describe('entitlement core', () => {
  it('free limit is five', () => {
    expect(FREE_COUNTRY_LIMIT).toBe(5);
  });

  it('flag off allows everything', () => {
    const r = canMarkInCountry({
      plan: 'free', selectedCountries: FIVE, countryId: 'it',
      paywallEnabled: false, now: NOW,
    });
    expect(r.allowed).toBe(true);
    expect(r.reason).toBe('paywall_disabled');
  });

  it('pro and grandfathered are unlimited', () => {
    for (const plan of ['pro', 'grandfathered']) {
      const r = canMarkInCountry({ plan, selectedCountries: FIVE, countryId: 'it', now: NOW });
      expect(r.allowed).toBe(true);
      expect(r.reason).toBe('unlimited_plan');
      expect(r.remainingSlots).toBeNull();
    }
  });

  it('expired pro falls back to free', () => {
    const expired = '2026-12-29T00:00:00Z';
    expect(effectivePlan('pro', expired, NOW)).toBe('free');
    const r = canMarkInCountry({
      plan: 'pro', selectedCountries: FIVE, countryId: 'it',
      planExpiresAt: expired, now: NOW,
    });
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe('country_limit_reached');
  });

  it('unknown plan degrades to free', () => {
    expect(effectivePlan('gold', null, NOW)).toBe('free');
    expect(effectivePlan(undefined, null, NOW)).toBe('free');
  });

  it('selected country always allowed (case-insensitive)', () => {
    const r = canMarkInCountry({ plan: 'free', selectedCountries: FIVE, countryId: 'JP', now: NOW });
    expect(r.allowed).toBe(true);
    expect(r.reason).toBe('selected_country');
    expect(r.autoSelect).toBe(false);
  });

  it('spare slot auto-selects a new country', () => {
    const r = canMarkInCountry({
      plan: 'free', selectedCountries: FIVE.slice(0, 4), countryId: 'it', now: NOW,
    });
    expect(r.allowed).toBe(true);
    expect(r.reason).toBe('slot_available');
    expect(r.autoSelect).toBe(true);
    expect(r.remainingSlots).toBe(1);
  });

  it('sixth country is denied', () => {
    const r = canMarkInCountry({ plan: 'free', selectedCountries: FIVE, countryId: 'it', now: NOW });
    expect(r.allowed).toBe(false);
    expect(r.reason).toBe('country_limit_reached');
    expect(r.remainingSlots).toBe(0);
    expect(r.selectedCountries).toEqual(FIVE);
  });

  it('invalid country is denied', () => {
    for (const bad of ['', '   ', null, 42]) {
      const r = canMarkInCountry({ plan: 'pro', selectedCountries: [], countryId: bad, now: NOW });
      expect(r.allowed).toBe(false);
      expect(r.reason).toBe('invalid_country');
    }
  });

  it('normalizeSelection dedupes and lowercases', () => {
    expect(normalizeSelection(['CH', ' ch ', 'us', '', null, 'US'])).toEqual(['ch', 'us']);
    expect(normalizeSelection('ch')).toEqual([]);
  });

  it('validateSelection', () => {
    expect(validateSelection(FIVE).valid).toBe(true);
    expect(validateSelection([...FIVE, 'it']).valid).toBe(false);
    expect(validateSelection(['ch', 'CH']).valid).toBe(false);
    expect(validateSelection('ch').valid).toBe(false);
  });

  it('remainingSlots', () => {
    expect(remainingSlots('free', [], null, NOW)).toBe(5);
    expect(remainingSlots('free', [...FIVE, 'it'], null, NOW)).toBe(0);
    expect(remainingSlots('grandfathered', FIVE, null, NOW)).toBeNull();
  });
});
