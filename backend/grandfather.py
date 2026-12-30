"""Grandfather planning (#316). Pure logic, fail-closed validation.

PLANNING ONLY: every apply path is HARD-DISABLED (see
ensure_apply_allowed). Row locks on scanned rows do not stop
concurrent INSERTs (new user / new visited row) escaping the reviewed
snapshot, and there is no enforced signup/mark/entitlement writer
quiescence, table/predicate lock, or shared writer protocol yet.
Re-enabling apply requires an independently approved maintenance /
writer protocol plus real isolated concurrency tests (actual script
and handler races, including concurrent inserts) in a future
reviewed change. No env var, digest, or flag re-enables it here.

Policies (Dan picks; script requires explicit policy + cutoff):
- full: pre-existing effectively-free users -> plan=grandfathered
  (unlimited).
- frozen: plan stays free, free_countries = union(existing selection,
  marked countries), grandfathered_at marker set, selection fixed even
  if <5. Additionally blocked on gate integration: the entitlement
  core has no grandfathered_at enforcement and its selection
  validator rejects >5 selections while auto-selecting spare slots
  under 5.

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
which the app uses for Kosovo). Region marks must additionally be
exact feature IDs of their own tracker, loaded from the canonical
data files in this repo (src/config/countries.json geoFile mapping
plus the unesco/peaks list files): a bogus or cross-tracker ID
rejects the whole run instead of falsely marking a country, and a
missing/unparseable taxonomy file fails closed. Unrecognized codes
(e.g. "zz", a trailing-newline code) reject the whole run before
planning. When a new tracker or country launches, extend the
taxonomy here and in the gate together.
"""
import hashlib
import json
import os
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


# Trackers whose feature IDs live in a plain list file under
# src/data/ instead of a countries.json geoFile (GeoJSON).
_LIST_TRACKER_FILES = {
    "unesco": "unesco-sites.json",
    "peaks": "peaks.json",
}

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_taxonomy_cache = {}


def _feature_ids_from_data(data):
    """Exact feature IDs (as stored strings) from a tracker data file.

    GeoJSON FeatureCollection: features[].properties.id. Plain list:
    entries[].id (unesco/peaks; numeric IDs are stored as strings by
    the app). Anything else, duplicate IDs, or an empty set is
    malformed taxonomy and fails closed.
    """
    if isinstance(data, dict) and data.get("type") == "FeatureCollection":
        features = data.get("features")
        if not isinstance(features, list):
            raise InvalidMarks("tracker taxonomy malformed")
        raw_ids = []
        for feature in features:
            props = feature.get("properties") if isinstance(
                feature, dict) else None
            if not isinstance(props, dict) or "id" not in props:
                raise InvalidMarks("tracker taxonomy malformed")
            raw_ids.append(props["id"])
    elif isinstance(data, list):
        raw_ids = []
        for entry in data:
            if not isinstance(entry, dict) or "id" not in entry:
                raise InvalidMarks("tracker taxonomy malformed")
            raw_ids.append(entry["id"])
    else:
        raise InvalidMarks("tracker taxonomy malformed")
    ids = set()
    for raw in raw_ids:
        if isinstance(raw, bool) or not isinstance(raw, (str, int)):
            raise InvalidMarks("tracker taxonomy malformed")
        text = str(raw)
        if not text or text != text.strip() or text in ids:
            raise InvalidMarks("tracker taxonomy malformed")
        ids.add(text)
    if not ids:
        raise InvalidMarks("tracker taxonomy empty")
    return frozenset(ids)


def tracker_feature_ids(tracker_id, root=None):
    """Exact known feature IDs for one tracker, from repo data files.

    Single source of truth: src/config/countries.json maps tracker
    IDs to geoFiles under src/data/; unesco/peaks use their list
    files. A known tracker with no mapping, a missing file, or
    unparseable/malformed data fails closed (InvalidMarks) rather
    than accepting arbitrary IDs.
    """
    validate_tracker_id(tracker_id)
    root = os.path.abspath(root) if root is not None else _REPO_ROOT
    cache_key = (root, tracker_id)
    if cache_key in _taxonomy_cache:
        return _taxonomy_cache[cache_key]
    try:
        if tracker_id in _LIST_TRACKER_FILES:
            filename = _LIST_TRACKER_FILES[tracker_id]
        else:
            config_path = os.path.join(
                root, "src", "config", "countries.json")
            with open(config_path, encoding="utf-8") as fh:
                config = json.load(fh)
            filename = None
            if isinstance(config, list):
                for entry in config:
                    if isinstance(entry, dict) and entry.get(
                            "id") == tracker_id:
                        filename = entry.get("geoFile")
                        break
            if not isinstance(filename, str) or not filename:
                raise InvalidMarks(
                    "tracker taxonomy unavailable (no geoFile mapping)")
        # Plain filename only: never follow paths out of src/data/.
        if os.path.basename(filename) != filename:
            raise InvalidMarks("tracker taxonomy malformed")
        data_path = os.path.join(root, "src", "data", filename)
        with open(data_path, encoding="utf-8") as fh:
            ids = _feature_ids_from_data(json.load(fh))
    except InvalidMarks:
        raise
    except (OSError, ValueError) as exc:
        raise InvalidMarks(
            "tracker taxonomy unavailable (fail closed)") from exc
    _taxonomy_cache[cache_key] = ids
    return ids


def validate_region_marks(values, tracker_id, root=None):
    """Region marks for one tracker: exact feature IDs only.

    Arbitrary strings are malformed legacy data: they refuse the
    whole run instead of falsely marking the tracker's country.
    An empty list marks nothing and needs no taxonomy lookup.
    """
    validate_tracker_id(tracker_id)
    if not isinstance(values, list):
        raise InvalidMarks("regions not a list")
    if any(not isinstance(v, str) or not v or v != v.strip() for v in values):
        raise InvalidMarks("invalid region id")
    if len(set(values)) != len(values):
        raise InvalidMarks("duplicate region id")
    if values:
        known = tracker_feature_ids(tracker_id, root=root)
        if any(v not in known for v in values):
            raise InvalidMarks("unknown region id for tracker")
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
    """ALL apply is hard-disabled; this PR is planning-only.

    SELECT ... FOR UPDATE on scanned rows cannot stop concurrent
    INSERTs (a new user or visited row) escaping the reviewed
    snapshot, and no writer-quiescence / table-or-predicate-lock /
    shared writer protocol exists yet. Re-enable only in a future
    reviewed change with an independently approved maintenance /
    writer protocol, real isolated concurrency tests (actual script
    and handler races including concurrent inserts), and — for
    frozen — integrated grandfathered_at gate semantics. No env
    var, digest, or flag overrides this.
    """
    if policy not in POLICIES:
        raise ValueError(f"unknown grandfather policy: {policy!r}")
    raise ValueError(
        "apply is hard-disabled (planning-only) until an approved "
        "writer-quiescence protocol and real isolated concurrency "
        "tests land in a reviewed change"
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
    A future apply protocol must recompute this under its writer
    protocol and abort on mismatch; apply itself is hard-disabled
    in this planning-only change.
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
