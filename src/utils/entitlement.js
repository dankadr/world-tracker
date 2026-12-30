/**
 * Paywall entitlement core (client mirror of backend/entitlement.py).
 *
 * Free users may mark areas in up to FREE_COUNTRY_LIMIT chosen countries;
 * pro / grandfathered plans are unlimited. Pure logic only - enforcement
 * and upgrade prompts are wired separately, behind a flag that defaults
 * off. Removing marks and reading data are never gated.
 */

export const FREE_COUNTRY_LIMIT = 5;
export const PLAN_FREE = 'free';
export const PLAN_PRO = 'pro';
export const PLAN_GRANDFATHERED = 'grandfathered';
const KNOWN_PLANS = new Set([PLAN_FREE, PLAN_PRO, PLAN_GRANDFATHERED]);

export function normalizeCountryId(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

export function normalizeSelection(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const countryId = normalizeCountryId(value);
    if (countryId && !seen.has(countryId)) {
      seen.add(countryId);
      result.push(countryId);
    }
  }
  return result;
}

export function validateSelection(values, limit = FREE_COUNTRY_LIMIT) {
  if (!Array.isArray(values)) {
    return { valid: false, errors: ['selection must be a list'], normalized: [] };
  }
  const errors = [];
  const normalized = canonicalSelection(values);
  if (normalized.length !== values.length) {
    errors.push('selection contains duplicates or invalid country ids');
  }
  if (normalized.length > limit) {
    errors.push(`selection exceeds the free limit of ${limit} countries`);
  }
  return { valid: errors.length === 0, errors, normalized };
}

function toTime(value) {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

export function effectivePlan(plan, planExpiresAt = null, now = new Date()) {
  const normalized = typeof plan === 'string' ? plan.trim().toLowerCase() : PLAN_FREE;
  if (!KNOWN_PLANS.has(normalized)) return PLAN_FREE;
  if (normalized === PLAN_PRO) {
    const expires = toTime(planExpiresAt);
    if (expires !== null && expires <= toTime(now)) return PLAN_FREE;
  }
  return normalized;
}

export function isUnlimited(plan, planExpiresAt = null, now = new Date()) {
  const effective = effectivePlan(plan, planExpiresAt, now);
  return effective === PLAN_PRO || effective === PLAN_GRANDFATHERED;
}

export function remainingSlots(plan, selectedCountries, planExpiresAt = null,
  now = new Date(), limit = FREE_COUNTRY_LIMIT) {
  if (isUnlimited(plan, planExpiresAt, now)) return null;
  return Math.max(0, limit - canonicalSelection(selectedCountries).length);
}

/**
 * Decide whether adding a mark in `countryId` is allowed. `autoSelect`
 * is true when a free user with a spare slot marks in a new country: the
 * caller should persist that country into the selection.
 */
export function canMarkInCountry({
  plan,
  selectedCountries = [],
  countryId,
  planExpiresAt = null,
  now = new Date(),
  paywallEnabled = true,
  limit = FREE_COUNTRY_LIMIT,
} = {}) {
  const selected = canonicalSelection(selectedCountries);
  const trackerId = normalizeCountryId(countryId);
  const target = canonicalCountryId(countryId);
  const base = {
    allowed: false,
    reason: 'invalid_country',
    countryId: target,
    trackerId,
    selectedCountries: selected,
    freeCountryLimit: limit,
    remainingSlots: remainingSlots(plan, selected, planExpiresAt, now, limit),
    autoSelect: false,
  };
  if (EXEMPT_TRACKER_IDS.has(trackerId)) {
    return { ...base, allowed: true, reason: 'exempt_tracker' };
  }
  if (target === null) return base;
  if (!paywallEnabled) return { ...base, allowed: true, reason: 'paywall_disabled' };
  if (isUnlimited(plan, planExpiresAt, now)) {
    return { ...base, allowed: true, reason: 'unlimited_plan' };
  }
  if (selected.includes(target)) {
    return { ...base, allowed: true, reason: 'selected_country' };
  }
  if (selected.length < limit) {
    return { ...base, allowed: true, reason: 'slot_available', autoSelect: true };
  }
  return { ...base, reason: 'country_limit_reached' };
}

// Canonical tracker -> country mapping (mirror of backend): a city/region
// tracker inside one country shares that country's slot (NYC/US parks =
// US, Tel Aviv = IL). Every registry tracker declares paywallCountryId;
// parity tests fail if a future city tracker is added without classifying
// it here and in the backend. Only cross-country collections are exempt.
export const TRACKER_COUNTRY_MAP = { nyc: 'us', usparks: 'us', telaviv: 'il' };
export const EXEMPT_TRACKER_IDS = new Set(['capitals', 'unesco', 'peaks']);

/** Canonical country a tracker/country id counts against, or null. */
export function canonicalCountryId(value) {
  const normalized = normalizeCountryId(value);
  if (normalized === null || EXEMPT_TRACKER_IDS.has(normalized)) return null;
  return TRACKER_COUNTRY_MAP[normalized] || normalized;
}

export function isGatedCountryId(value) {
  return canonicalCountryId(value) !== null;
}

function canonicalSelection(values) {
  const result = [];
  for (const value of normalizeSelection(values)) {
    const countryId = canonicalCountryId(value);
    if (countryId && !result.includes(countryId)) result.push(countryId);
  }
  return result;
}

/**
 * Client pre-check mirror of evaluate_country_additions: evaluate adding
 * marks in `targetCountryIds` in order. When `allowed` is false the caller
 * should not apply the optimistic toggle (or roll it back) and show the
 * upgrade prompt (#311); `selectedCountries`/`remainingSlots` then report
 * the authoritative persisted selection and `wouldAutoSelect` is explicitly
 * hypothetical. Server remains the source of truth (HTTP 402).
 */
export function evaluateCountryAdditions({
  plan,
  selectedCountries = [],
  targetCountryIds = [],
  planExpiresAt = null,
  now = new Date(),
  paywallEnabled = true,
  limit = FREE_COUNTRY_LIMIT,
} = {}) {
  const persisted = canonicalSelection(selectedCountries);
  let selected = [...persisted];
  const wouldAutoSelect = [];
  for (const target of targetCountryIds) {
    if (!isGatedCountryId(target)) continue;
    const decision = canMarkInCountry({
      plan, selectedCountries: selected, countryId: target,
      planExpiresAt, now, paywallEnabled, limit,
    });
    if (!decision.allowed) {
      return {
        allowed: false,
        reason: decision.reason,
        blockedCountryId: decision.countryId,
        blockedTrackerId: normalizeCountryId(target),
        selectedCountries: persisted,
        autoSelected: [],
        wouldAutoSelect,
        freeCountryLimit: limit,
        remainingSlots: remainingSlots(plan, persisted, planExpiresAt, now, limit),
      };
    }
    if (decision.autoSelect) {
      selected = [...selected, decision.countryId];
      wouldAutoSelect.push(decision.countryId);
    }
  }
  return {
    allowed: true,
    reason: 'allowed',
    blockedCountryId: null,
    blockedTrackerId: null,
    selectedCountries: selected,
    autoSelected: wouldAutoSelect,
    wouldAutoSelect,
    freeCountryLimit: limit,
    remainingSlots: remainingSlots(plan, selected, planExpiresAt, now, limit),
  };
}

/** True for a server 402 paywall response: roll back the optimistic toggle. */
export function isPaywallLimitError(status, body) {
  if (status !== 402) return false;
  const detail = body && typeof body === 'object' ? body.detail : null;
  return Boolean(detail && typeof detail === 'object'
    && detail.code === 'paywall_country_limit');
}
