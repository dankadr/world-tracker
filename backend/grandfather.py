"""Grandfather planning (#316). Pure logic, fail-closed validation.

Policies (Dan picks; script requires explicit policy + cutoff):
- full: pre-existing effectively-free users -> plan=grandfathered
  (unlimited). This is the only apply path.
- frozen: plan stays free, free_countries = union(existing selection,
  marked countries), grandfathered_at marker set, selection fixed even
  if <5. Planning/dry-run only: frozen apply is HARD-DISABLED (see
  ensure_apply_allowed) until a reviewed gate integration enforces
  free+grandfathered_at semantics. The stacked entitlement core has no
  grandfathered_at enforcement and its selection validator rejects >5
  selections while auto-selecting spare slots under 5, so a frozen
  apply today would be unsafe. No env var re-enables it.

Pre-existing = created_at IS NULL or created_at < explicit cutoff.
Effective plan follows entitlement.py: an expired pro is effectively
free, so a pre-existing expired-pro user IS eligible (full overwrites
plan to grandfathered; plan_expires_at is left in place and ignored
for grandfathered). Active pro / grandfathered / already-marked users
are never touched. Unknown plans and any malformed data fail closed:
nothing is silently coerced to empty/free. Nothing is deleted.

Taxonomy agrees with gate PR #339: nyc/usparks marks count as "us",
capitals/unesco/peaks are exempt cross-country trackers, region
trackers are the known VALID_COUNTRIES set, and world/selection codes
must be known canonical country codes (ISO 3166-1 alpha-2 + "xk",
which the app uses for Kosovo). Unrecognized codes (e.g. "zz", a
trailing-newline code) reject the whole run before planning. When a
new tracker or country launches, extend the taxonomy here and in the
gate together.
"""
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone

FREE_COUNTRY_LIMIT = 5
POLICIES = ("full", "frozen")
SNAPSHOT_VERSION = 2
KNOWN_PLANS = ("free", "pro", "grandfathered")

# Gate #339 mapping: city/region trackers inside one country share
# that country's slot; only cross-country collections are exempt.
TRACKER_COUNTRY_MAP = {"nyc": "us", "usparks": "us"}
EXEMPT_TRACKERS = {"capitals", "unesco", "peaks"}
# Region trackers known at this head: main.py VALID_COUNTRIES plus
# "peaks" (exempt in the gate). Anything else fails closed.
KNOWN_TRACKERS = {
    "ch", "us", "no", "ca", "jp", "au", "ph", "br", "fr", "de", "it",
    "es", "mx", "gb", "in", "nz", "ar",
} | set(TRACKER_COUNTRY_MAP) | EXEMPT_TRACKERS

# ISO 3166-1 alpha-2 assigned codes, plus user-assigned "xk" (Kosovo)
# used by the app's country data. Membership test is exact: no
# stripping, no case folding, no trailing newline.
KNOWN_COUNTRIES = frozenset(
    "ad ae af ag ai al am ao aq ar as at au aw ax az "
    "ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz "
    "ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz "
    "de dj dk dm do dz "
    "ec ee eg eh er es et "
    "fi fj fk fm fo fr "
    "ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy "
    "hk hm hn hr ht hu "
    "id ie il im in io iq ir is it "
    "je jm jo jp "
    "ke kg kh ki km kn kp kr kw ky kz "
    "la lb lc li lk lr ls lt lu lv ly "
    "ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz "
    "na nc ne nf ng ni nl no np nr nu nz "
    "om "
    "pa pe pf pg ph pk pl pm pn pr ps pt pw py "
    "qa "
    "re ro rs ru rw "
    "sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz "
    "tc td tf tg th tj tk tl tm tn to tr tt tv tw tz "
    "ua ug um us uy uz "
    "va vc ve vg vi vn vu "
    "wf ws xk "
    "ye yt "
    "za zm zw".split()
)


class InvalidMarks(ValueError):
    """Malformed stored data; the run must refuse, never coerce."""


def validate_country_codes(values):
    """Exact schema: list of known canonical country codes, no dupes.

    Falsy non-lists ({}, False, 0, "", None) are malformed, not empty.
    """
    if not isinstance(values, list):
        raise InvalidMarks("countries not a list")
    if any(not isinstance(v, str) or v not in KNOWN_COUNTRIES for v in values):
        raise InvalidMarks("unknown or non-canonical country code")
    if len(set(values)) != len(values):
        raise InvalidMarks("duplicate country code")
    return list(values)


def validate_selection_codes(values):
    """Selection schema: known countries, nyc/usparks canonicalise to us.

    Exempt trackers and unknown codes are malformed in a selection
    (never silently dropped); duplicates after canonicalisation reject.
    """
    if not isinstance(values, list):
        raise InvalidMarks("selection not a list")
    result = []
    for v in values:
        if not isinstance(v, str):
            raise InvalidMarks("non-canonical selection code")
        if v in TRACKER_COUNTRY_MAP:
            v = TRACKER_COUNTRY_MAP[v]
        elif v not in KNOWN_COUNTRIES:
            raise InvalidMarks("unknown or non-canonical selection code")
        if v in result:
            raise InvalidMarks("duplicate selection code")
        result.append(v)
    return result


def validate_region_marks(values):
    if not isinstance(values, list):
        raise InvalidMarks("regions not a list")
    if any(not isinstance(v, str) or not v or v != v.strip() for v in values):
        raise InvalidMarks("invalid region id")
    if len(set(values)) != len(values):
        raise InvalidMarks("duplicate region id")
    return list(values)


def validate_tracker_id(country_id):
    if isinstance(country_id, str) and country_id in KNOWN_TRACKERS:
        return country_id
    raise InvalidMarks("unrecognized tracker id")


def canonical_tracker_country(country_id):
    """Country a tracker counts against, or None when exempt."""
    validate_tracker_id(country_id)
    if country_id in EXEMPT_TRACKERS:
        return None
    return TRACKER_COUNTRY_MAP.get(country_id, country_id)


def ensure_apply_allowed(policy):
    """Frozen apply is hard-disabled; no env override exists.

    Re-enable only in a future reviewed change that integrates
    grandfathered_at into the gate/core (fixed selection under 5,
    >5 frozen selections accepted) with test coverage.
    """
    if policy not in POLICIES:
        raise ValueError(f"unknown grandfather policy: {policy!r}")
    if policy == "frozen":
        raise ValueError(
            "frozen apply is hard-disabled until grandfathered_at gate "
            "semantics are integrated and reviewed"
        )


def _aware_or_none(value, field):
    if value is None:
        return None
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise InvalidMarks(f"{field} must be a timezone-aware datetime or None")
    return value.astimezone(timezone.utc)


def _require_cutoff(cutoff):
    if not isinstance(cutoff, datetime) or cutoff.tzinfo is None:
        raise ValueError("explicit timezone-aware cutoff required")
    return cutoff.astimezone(timezone.utc)


def _require_now(now):
    if now is None:
        return datetime.now(timezone.utc)
    if not isinstance(now, datetime) or now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    return now.astimezone(timezone.utc)


def effective_plan(plan, plan_expires_at, now):
    """Entitlement semantics, strict: unknown plan fails closed."""
    if plan not in KNOWN_PLANS:
        raise InvalidMarks("unknown plan")
    expires = _aware_or_none(plan_expires_at, "plan_expires_at")
    if plan == "pro" and expires is not None and expires <= now:
        return "free"
    return plan


def is_pre_existing(user, cutoff):
    created = _aware_or_none(user.get("created_at"), "created_at")
    return created is None or created < _require_cutoff(cutoff)


def normalize_users(users, cutoff, now=None):
    """Validated, canonical snapshot rows sorted by user id.

    Every field that can affect the report/plan is required and
    type-checked; missing or malformed values raise InvalidMarks.
    """
    cutoff = _require_cutoff(cutoff)
    now = _require_now(now)
    rows = []
    seen_ids = set()
    for u in users:
        try:
            uid = u["id"]
            plan = u["plan"]
            expires_raw = u["plan_expires_at"]
            created_raw = u["created_at"]
            marked_raw = u["marked_countries"]
            selected_raw = u["free_countries"]
            marker_raw = u["grandfathered_at"]
        except (KeyError, TypeError) as exc:
            raise InvalidMarks("user row missing required field") from exc
        if not isinstance(uid, int) or isinstance(uid, bool) or uid <= 0:
            raise InvalidMarks("invalid user id")
        if uid in seen_ids:
            raise InvalidMarks("duplicate user id")
        seen_ids.add(uid)
        created = _aware_or_none(created_raw, "created_at")
        expires = _aware_or_none(expires_raw, "plan_expires_at")
        marker = _aware_or_none(marker_raw, "grandfathered_at")
        eff = effective_plan(plan, expires, now)
        pre_existing = created is None or created < cutoff
        rows.append({
            "id": uid,
            "plan": plan,
            "plan_expires_at": expires.isoformat() if expires else None,
            "effective_plan": eff,
            "created_at": created.isoformat() if created else None,
            "grandfathered_at": marker.isoformat() if marker else None,
            "free_countries": validate_selection_codes(selected_raw),
            "marked_countries": sorted(validate_country_codes(marked_raw)),
            "pre_existing": pre_existing,
            "eligible": pre_existing and marker is None and eff == "free",
        })
    return sorted(rows, key=lambda r: r["id"])


def _report(rows, limit):
    pre = [r for r in rows if r["pre_existing"]]
    counts = [len(r["marked_countries"]) for r in pre]
    return {
        "total_users": len(rows),
        "pre_existing_users": len(pre),
        "already_unlimited": sum(
            1 for r in pre if r["effective_plan"] in ("pro", "grandfathered")),
        "already_grandfathered": sum(1 for r in pre if r["grandfathered_at"]),
        "expired_pro_pre_existing": sum(
            1 for r in pre
            if r["plan"] == "pro" and r["effective_plan"] == "free"),
        "eligible_users": sum(1 for r in rows if r["eligible"]),
        "marked_country_distribution": dict(sorted(Counter(counts).items())),
        "over_free_limit": sum(1 for c in counts if c > limit),
        "free_limit": limit,
    }


def dry_run_report(users, cutoff, now=None, limit=FREE_COUNTRY_LIMIT):
    return _report(normalize_users(users, cutoff, now), limit)


def _plan(rows, policy):
    changes = []
    for r in rows:
        if not r["eligible"]:
            continue
        if policy == "full":
            changes.append({
                "user_id": r["id"],
                "plan": "grandfathered",
                "free_countries": list(r["free_countries"]),
            })
        else:
            frozen = list(r["free_countries"]) + [
                c for c in r["marked_countries"]
                if c not in r["free_countries"]
            ]
            changes.append({
                "user_id": r["id"],
                "plan": "free",
                "free_countries": frozen,
            })
    return changes


def plan_backfill(users, policy, cutoff, now=None):
    if policy not in POLICIES:
        raise ValueError(f"unknown grandfather policy: {policy!r}")
    return _plan(normalize_users(users, cutoff, now), policy)


def plan_digest(policy, cutoff, users, changes, now=None):
    """Digest binding policy + cutoff + normalized input snapshot +
    aggregate report + exact changes (snapshot v2).

    A materially changed source cannot reuse a reviewed digest even
    when the planned output happens to be identical: marks, selection,
    plan/expiry, created_at and marker of every user are bound.
    Apply recomputes this under row locks and aborts on mismatch.
    """
    if policy not in POLICIES:
        raise ValueError(f"unknown grandfather policy: {policy!r}")
    cutoff = _require_cutoff(cutoff)
    rows = normalize_users(users, cutoff, now)
    payload = {
        "snapshot_version": SNAPSHOT_VERSION,
        "policy": policy,
        "cutoff": cutoff.isoformat(),
        "snapshot": rows,
        "report": _report(rows, FREE_COUNTRY_LIMIT),
        "changes": sorted(changes, key=lambda c: c["user_id"]),
    }
    canonical = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode()).hexdigest()
