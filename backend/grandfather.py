"""Grandfather planning (#316). Pure logic, fail-closed validation.

Policies (Dan picks, script requires explicit choice + cutoff):
- full: pre-existing free users -> plan=grandfathered (unlimited).
- frozen: plan stays free, free_countries = union(existing selection,
  marked countries) exactly, grandfathered_at marker set. Semantics:
  selection is fixed even if <5 (no spare slots); gate must treat
  plan=free + grandfathered_at as frozen (no auto-select) before
  PAYWALL_ENABLED. Script refuses frozen apply until that gate
  integration is confirmed. Reruns skip marked users (idempotent).
Pre-existing = created_at IS NULL or created_at < explicit cutoff.
pro/grandfathered/already-marked never touched. Nothing deleted.
"""
import hashlib, json, re
from collections import Counter
FREE_COUNTRY_LIMIT=5
POLICIES=("full","frozen")
EXEMPT_TRACKERS={"usparks","nyc","capitals","unesco","peaks"}
_COUNTRY=re.compile(r"^[a-z]{2}$")
class InvalidMarks(ValueError): pass
def validate_country_codes(values):
    """Exact canonical schema: list of lowercase ISO alpha-2, no dupes."""
    if not isinstance(values,list): raise InvalidMarks("countries not a list")
    if any(not isinstance(v,str) or not _COUNTRY.match(v) for v in values):
        raise InvalidMarks("non-canonical country code")
    if len(set(values))!=len(values): raise InvalidMarks("duplicate country code")
    return list(values)
def validate_region_marks(values):
    if not isinstance(values,list): raise InvalidMarks("regions not a list")
    if any(not isinstance(v,str) or not v.strip() for v in values):
        raise InvalidMarks("invalid region id")
    return list(values)
def validate_tracker_id(country_id):
    if country_id in EXEMPT_TRACKERS: return country_id
    if isinstance(country_id,str) and _COUNTRY.match(country_id): return country_id
    raise InvalidMarks("unrecognized tracker id")
def is_pre_existing(user,cutoff=None):
    c=user.get("created_at")
    return c is None or (cutoff is not None and c<cutoff)
def _eligible(u,cutoff):
    return (is_pre_existing(u,cutoff) and not u.get("grandfathered_at")
            and (u.get("plan") or "free") not in ("pro","grandfathered"))
def dry_run_report(users,cutoff=None,limit=FREE_COUNTRY_LIMIT):
    pre=[u for u in users if is_pre_existing(u,cutoff)]
    counts=[len(validate_country_codes(u.get("marked_countries") or [])) for u in pre]
    return {"total_users":len(users),"pre_existing_users":len(pre),
      "already_unlimited":sum(1 for u in pre if (u.get("plan") or "free") in ("pro","grandfathered")),
      "already_grandfathered":sum(1 for u in pre if u.get("grandfathered_at")),
      "marked_country_distribution":dict(sorted(Counter(counts).items())),
      "over_free_limit":sum(1 for c in counts if c>limit),"free_limit":limit}
def plan_backfill(users,policy,cutoff):
    if policy not in POLICIES: raise ValueError(f"unknown grandfather policy: {policy!r}")
    if cutoff is None or cutoff.tzinfo is None: raise ValueError("explicit timezone-aware cutoff required")
    changes=[]
    for u in sorted(users,key=lambda x:x["id"]):
        if not _eligible(u,cutoff): continue
        marked=validate_country_codes(u.get("marked_countries") or [])
        selected=validate_country_codes(u.get("free_countries") or [])
        if policy=="full":
            changes.append({"user_id":u["id"],"plan":"grandfathered","free_countries":selected})
        else:
            frozen=selected+[c for c in marked if c not in selected]
            changes.append({"user_id":u["id"],"plan":"free","free_countries":frozen})
    return changes
def plan_digest(policy,cutoff,changes):
    """Digest binding policy+cutoff+exact changes; apply must match it."""
    payload=json.dumps({"policy":policy,"cutoff":cutoff.isoformat(),
      "changes":sorted(changes,key=lambda c:c["user_id"])},sort_keys=True,separators=(",",":"))
    return hashlib.sha256(payload.encode()).hexdigest()
