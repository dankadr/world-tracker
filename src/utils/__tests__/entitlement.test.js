import { describe, it, expect } from 'vitest';
import countriesConfig from '../../config/countries.json';
import {
  FREE_COUNTRY_LIMIT,
  canMarkInCountry,
  effectivePlan,
  normalizeSelection,
  remainingSlots,
  validateSelection,
  evaluateCountryAdditions,
  TRACKER_COUNTRY_MAP,
  EXEMPT_TRACKER_IDS,
  canonicalCountryId,
  isGatedCountryId,
  isPaywallLimitError,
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

  it('gate: sixth country blocked, exempt trackers free (#309)', () => {
    const blocked = evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE, targetCountryIds: ['it'], now: NOW,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockedCountryId).toBe('it');
    expect(isGatedCountryId('unesco')).toBe(false);
    expect(isGatedCountryId('peaks')).toBe(false);
    expect(isGatedCountryId('capitals')).toBe(false);
    expect(evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE,
      targetCountryIds: ['unesco', 'peaks', 'capitals'], now: NOW,
    }).allowed).toBe(true);
  });

  it('gate: bulk additions consume slots in order', () => {
    const r = evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE.slice(0, 4),
      targetCountryIds: ['it', 'es'], now: NOW,
    });
    expect(r.allowed).toBe(false);
    expect(r.blockedCountryId).toBe('es');
    // Authoritative persisted selection; hypothetical auto-select separate.
    expect(r.autoSelected).toEqual([]);
    expect(r.wouldAutoSelect).toEqual(['it']);
    expect(r.selectedCountries).toEqual(FIVE.slice(0, 4));
    expect(r.remainingSlots).toBe(1);
  });

  it('gate: city/region/world trackers share one country slot', () => {
    expect(canonicalCountryId('nyc')).toBe('us');
    expect(canonicalCountryId('usparks')).toBe('us');
    expect(canonicalCountryId('unesco')).toBeNull();
    // US chosen: NYC/parks allowed at the limit, no extra slot.
    const chosen = evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE,
      targetCountryIds: ['nyc', 'usparks'], now: NOW,
    });
    expect(chosen.allowed).toBe(true);
    expect(chosen.autoSelected).toEqual([]);
    // US not chosen, no spare slot: NYC blocked as US.
    const blocked = evaluateCountryAdditions({
      plan: 'free', selectedCountries: ['ch', 'jp', 'fr', 'de', 'it'],
      targetCountryIds: ['nyc'], now: NOW,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockedCountryId).toBe('us');
    expect(blocked.blockedTrackerId).toBe('nyc');
    // Spare slot: NYC auto-selects US, world US reuses it.
    // NB: FIVE.slice(0, 4) already contains 'us', so use a 4-country
    // selection without it to exercise the spare-slot auto-select.
    const spare = evaluateCountryAdditions({
      plan: 'free', selectedCountries: ['ch', 'jp', 'fr', 'de'],
      targetCountryIds: ['nyc', 'us'], now: NOW,
    });
    expect(spare.allowed).toBe(true);
    expect(spare.autoSelected).toEqual(['us']);

    // Tel Aviv neighborhoods and the world-map Israel entry share `il`.
    expect(canonicalCountryId('telaviv')).toBe('il');
    expect(evaluateCountryAdditions({
      plan: 'free', selectedCountries: ['ch', 'us', 'jp', 'fr', 'il'],
      targetCountryIds: ['telaviv'], now: NOW,
    }).allowed).toBe(true);
    const blockedTlv = evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE,
      targetCountryIds: ['telaviv'], now: NOW,
    });
    expect(blockedTlv.allowed).toBe(false);
    expect(blockedTlv.blockedCountryId).toBe('il');
    expect(blockedTlv.blockedTrackerId).toBe('telaviv');
    const spareTlv = evaluateCountryAdditions({
      plan: 'free', selectedCountries: FIVE.slice(0, 4),
      targetCountryIds: ['telaviv', 'il'], now: NOW,
    });
    expect(spareTlv.allowed).toBe(true);
    expect(spareTlv.autoSelected).toEqual(['il']);
    expect(spareTlv.selectedCountries).toEqual([...FIVE.slice(0, 4), 'il']);
  });

  it('registry paywall country parity', () => {
    expect(countriesConfig.length).toBeGreaterThan(0);
    for (const entry of countriesConfig) {
      expect(entry, entry.id).toHaveProperty('paywallCountryId');
      expect(canonicalCountryId(entry.id), entry.id).toBe(entry.paywallCountryId);
      if (entry.paywallCountryId === null) {
        expect(EXEMPT_TRACKER_IDS.has(entry.id), entry.id).toBe(true);
      }
    }
    expect(TRACKER_COUNTRY_MAP).toEqual(Object.fromEntries(
      countriesConfig
        .filter((entry) => entry.paywallCountryId !== null
          && entry.paywallCountryId !== entry.id)
        .map((entry) => [entry.id, entry.paywallCountryId]),
    ));
  });

  it('isPaywallLimitError detects server 402 for rollback', () => {
    expect(isPaywallLimitError(402, { detail: { code: 'paywall_country_limit' } })).toBe(true);
    expect(isPaywallLimitError(402, { detail: 'other' })).toBe(false);
    expect(isPaywallLimitError(200, { detail: { code: 'paywall_country_limit' } })).toBe(false);
  });
});
