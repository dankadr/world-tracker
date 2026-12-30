"""Paywall entitlement core: free users mark areas in 5 chosen countries.

Pure logic only - no DB, no payment provider, no secrets. Enforcement
(server 402s, client prompts) is wired separately and stays behind the
PAYWALL_ENABLED flag, which defaults OFF: merging this module changes no
user-visible behaviour.

Plans:
- ``free``: may mark areas in up to FREE_COUNTRY_LIMIT chosen countries.
- ``pro``: unlimited while not expired (``plan_expires_at`` None = no expiry).
- ``grandfathered``: unlimited, for users who predate the paywall.

Removing marks and reading data are never gated.
"""

from datetime import datetime, timezone

FREE_COUNTRY_LIMIT = 5
PLAN_FREE = "free"
PLAN_PRO = "pro"
PLAN_GRANDFATHERED = "grandfathered"
KNOWN_PLANS = {PLAN_FREE, PLAN_PRO, PLAN_GRANDFATHERED}


def normalize_country_id(value):
    """Return a canonical country/tracker id (trimmed, lower-case) or None."""
    if not isinstance(value, str):
        return None
    normalized = value.strip().lower()
    return normalized or None


def normalize_selection(values):
    """Dedupe a selection, preserving order and dropping invalid entries."""
    if not isinstance(values, (list, tuple)):
        return []
    seen = set()
    result = []
    for value in values:
        country_id = normalize_country_id(value)
        if country_id and country_id not in seen:
            seen.add(country_id)
            result.append(country_id)
    return result


def validate_selection(values, limit=FREE_COUNTRY_LIMIT):
    """Validate a free user's chosen countries.

    Returns ``{"valid": bool, "errors": [...], "normalized": [...]}``.
    """
    errors = []
    if not isinstance(values, (list, tuple)):
        return {"valid": False, "errors": ["selection must be a list"], "normalized": []}
    normalized = _canonical_selection(values)
    if len(normalized) != len(values):
        errors.append("selection contains duplicates or invalid country ids")
    if len(normalized) > limit:
        errors.append(f"selection exceeds the free limit of {limit} countries")
    return {"valid": not errors, "errors": errors, "normalized": normalized}


def _is_expired(expires_at, now):
    if not isinstance(expires_at, datetime):
        return False
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at <= now


def effective_plan(plan, plan_expires_at=None, now=None):
    """Resolve a stored plan to the plan that applies right now.

    Unknown plans degrade to free; an expired pro plan degrades to free
    (marks already made stay visible, only new-country marking is gated).
    """
    now = now or datetime.now(timezone.utc)
    normalized = plan.strip().lower() if isinstance(plan, str) else PLAN_FREE
    if normalized not in KNOWN_PLANS:
        return PLAN_FREE
    if normalized == PLAN_PRO and _is_expired(plan_expires_at, now):
        return PLAN_FREE
    return normalized


def is_unlimited(plan, plan_expires_at=None, now=None):
    return effective_plan(plan, plan_expires_at, now) in (PLAN_PRO, PLAN_GRANDFATHERED)


def remaining_slots(plan, selected_countries, plan_expires_at=None, now=None,
                    limit=FREE_COUNTRY_LIMIT):
    """Free slots left, or None when the plan is unlimited."""
    if is_unlimited(plan, plan_expires_at, now):
        return None
    return max(0, limit - len(_canonical_selection(selected_countries)))


def can_mark_in_country(plan, selected_countries, country_id, plan_expires_at=None,
                        now=None, paywall_enabled=True, limit=FREE_COUNTRY_LIMIT):
    """Decide whether adding a mark in ``country_id`` is allowed.

    ``auto_select`` is True when a free user with a spare slot marks in a new
    country: the caller should persist that country into the selection.
    """
    selected = _canonical_selection(selected_countries)
    tracker_id = normalize_country_id(country_id)
    target = canonical_country_id(country_id)
    base = {
        "allowed": False,
        "reason": "invalid_country",
        "country_id": target,
        "tracker_id": tracker_id,
        "selected_countries": selected,
        "free_country_limit": limit,
        "remaining_slots": remaining_slots(plan, selected, plan_expires_at, now, limit),
        "auto_select": False,
    }
    if tracker_id in EXEMPT_TRACKER_IDS:
        return {**base, "allowed": True, "reason": "exempt_tracker"}
    if target is None:
        return base
    if not paywall_enabled:
        return {**base, "allowed": True, "reason": "paywall_disabled"}
    if is_unlimited(plan, plan_expires_at, now):
        return {**base, "allowed": True, "reason": "unlimited_plan"}
    if target in selected:
        return {**base, "allowed": True, "reason": "selected_country"}
    if len(selected) < limit:
        return {**base, "allowed": True, "reason": "slot_available", "auto_select": True}
    return {**base, "reason": "country_limit_reached"}


def entitlement_payload(plan, selected_countries, plan_expires_at=None, now=None,
                        paywall_enabled=False, limit=FREE_COUNTRY_LIMIT):
    """JSON-ready entitlement block for ``GET /api/me``."""
    selected = _canonical_selection(selected_countries)
    return {
        "plan": effective_plan(plan, plan_expires_at, now),
        "paywall_enabled": bool(paywall_enabled),
        "unlimited": is_unlimited(plan, plan_expires_at, now),
        "free_country_limit": limit,
        "selected_countries": selected,
        "remaining_slots": remaining_slots(plan, selected, plan_expires_at, now, limit),
        "plan_expires_at": plan_expires_at.isoformat() if isinstance(plan_expires_at, datetime) else None,
    }


# Canonical tracker -> country mapping. A city/region tracker inside one
# country shares that country's slot: marking NYC neighborhoods or US
# national parks is marking in the US, and Tel Aviv neighborhoods are
# marking in Israel, not separate "countries". Every registry tracker
# declares paywallCountryId in src/config/countries.json; backend and
# frontend parity tests fail if a future city tracker (e.g. Paris -> fr)
# is added without classifying it here and in the client mirror. Only
# genuinely cross-country collections are exempt: gating them would
# charge a whole country slot for e.g. UNESCO sites worldwide.
TRACKER_COUNTRY_MAP = {"nyc": "us", "usparks": "us", "telaviv": "il"}
EXEMPT_TRACKER_IDS = {"capitals", "unesco", "peaks"}


def canonical_country_id(value):
    """Canonical country a tracker/country id counts against, or None.

    None means exempt (cross-country collection) or invalid. World-map
    country codes, region trackers and city trackers for the same
    country all canonicalise to one slot.
    """
    normalized = normalize_country_id(value)
    if normalized is None or normalized in EXEMPT_TRACKER_IDS:
        return None
    return TRACKER_COUNTRY_MAP.get(normalized, normalized)


def is_gated_country_id(value):
    """True when marking under this tracker/country id counts vs the limit."""
    return canonical_country_id(value) is not None


def _canonical_selection(values):
    """Selection as canonical countries: deduped, exempt trackers dropped."""
    result = []
    for value in normalize_selection(values):
        country_id = canonical_country_id(value)
        if country_id and country_id not in result:
            result.append(country_id)
    return result


def evaluate_country_additions(plan, selected_countries, target_country_ids,
                               plan_expires_at=None, now=None,
                               paywall_enabled=True,
                               limit=FREE_COUNTRY_LIMIT):
    """Evaluate adding marks in one or more countries, in order.

    Used all-or-nothing by bulk PUT/sync paths (any blocked target rejects
    the whole write, existing data untouched) and one target at a time by
    the batch endpoint (per-action result). Exempt trackers never consume
    a slot; city/region trackers consume their canonical country's slot.
    Removing marks / re-adding an existing mark is the caller's concern:
    only pass targets that are genuinely new marks.

    On a blocked evaluation nothing is persisted, so
    ``selected_countries``/``remaining_slots`` report the authoritative
    persisted selection (not the hypothetical one the rejected write
    would have produced); the countries it would have auto-selected are
    reported separately as ``would_auto_select`` and ``auto_selected``
    is empty. On an allowed evaluation ``selected_countries`` is the
    selection to persist and ``auto_selected`` lists the new entries.
    """
    persisted = _canonical_selection(selected_countries)
    selected = list(persisted)
    would_auto_select = []
    for target in target_country_ids or []:
        if not is_gated_country_id(target):
            continue
        decision = can_mark_in_country(
            plan, selected, target, plan_expires_at=plan_expires_at, now=now,
            paywall_enabled=paywall_enabled, limit=limit,
        )
        if not decision["allowed"]:
            return {
                "allowed": False,
                "reason": decision["reason"],
                "blocked_country_id": decision["country_id"],
                "blocked_tracker_id": normalize_country_id(target),
                "selected_countries": persisted,
                "auto_selected": [],
                "would_auto_select": would_auto_select,
                "free_country_limit": limit,
                "remaining_slots": remaining_slots(
                    plan, persisted, plan_expires_at, now, limit),
            }
        if decision["auto_select"]:
            selected = selected + [decision["country_id"]]
            would_auto_select.append(decision["country_id"])
    return {
        "allowed": True,
        "reason": "allowed",
        "blocked_country_id": None,
        "blocked_tracker_id": None,
        "selected_countries": selected,
        "auto_selected": would_auto_select,
        "would_auto_select": would_auto_select,
        "free_country_limit": limit,
        "remaining_slots": remaining_slots(
            plan, selected, plan_expires_at, now, limit),
    }


def paywall_error_detail(evaluation):
    """Machine-readable HTTP 402 detail for a blocked evaluation.

    ``selected_countries``/``remaining_slots`` are the authoritative
    persisted selection; ``would_auto_select`` is explicitly hypothetical
    (the rejected write persisted nothing).
    """
    return {
        "code": "paywall_country_limit",
        "message": (
            "Free plan covers marking in "
            f"{evaluation['free_country_limit']} chosen countries; "
            "upgrade to mark in more."
        ),
        "blocked_country_id": evaluation.get("blocked_country_id"),
        "blocked_tracker_id": evaluation.get("blocked_tracker_id"),
        "selected_countries": evaluation.get("selected_countries", []),
        "would_auto_select": evaluation.get("would_auto_select", []),
        "free_country_limit": evaluation["free_country_limit"],
        "remaining_slots": evaluation.get("remaining_slots", 0),
    }
