"""Grandfathering existing users before the paywall gate (#316).

Pure planning logic: given per-user snapshots (plan, created_at,
marked-country count/list), produce a dry-run report and a backfill
plan. Applying the plan is a separate, explicit step
(backend/scripts/grandfather_existing_users.py --apply) that must only
run after Dan reviews the dry-run numbers and picks a policy:

- ``full``: every pre-existing user becomes ``grandfathered``
  (unlimited forever).
- ``frozen``: pre-existing users keep exactly the countries they have
  already marked as their free selection (plan stays ``free``;
  over-limit marks stay visible, adding in a new country is gated).
  Note frozen with >5 marked countries needs the gate to treat the
  whole frozen list as selected — evaluate_country_additions already
  does (selected countries are always allowed), it just cannot grow.

Pre-existing = ``created_at IS NULL`` (the column did not exist before
#316) or created before an explicit cutoff. Users already on
``pro``/``grandfathered`` are never touched. No data is ever deleted.
"""

from collections import Counter

FREE_COUNTRY_LIMIT = 5
POLICIES = ("full", "frozen")


def is_pre_existing(user, cutoff=None):
    created_at = user.get("created_at")
    if created_at is None:
        return True
    return cutoff is not None and created_at < cutoff


def dry_run_report(users, cutoff=None, limit=FREE_COUNTRY_LIMIT):
    """Aggregate numbers for Dan to review before any backfill."""
    pre_existing = [u for u in users if is_pre_existing(u, cutoff)]
    counts = [len(u.get("marked_countries") or []) for u in pre_existing]
    return {
        "total_users": len(users),
        "pre_existing_users": len(pre_existing),
        "already_unlimited": sum(
            1 for u in pre_existing
            if (u.get("plan") or "free") in ("pro", "grandfathered")),
        "marked_country_distribution": dict(sorted(Counter(counts).items())),
        "over_free_limit": sum(1 for c in counts if c > limit),
        "free_limit": limit,
    }


def plan_backfill(users, policy="full", cutoff=None):
    """Return [{user_id, plan, free_countries}] changes, no side effects."""
    if policy not in POLICIES:
        raise ValueError(f"unknown grandfather policy: {policy!r}")
    changes = []
    for user in users:
        if not is_pre_existing(user, cutoff):
            continue
        if (user.get("plan") or "free") in ("pro", "grandfathered"):
            continue
        if policy == "full":
            changes.append({
                "user_id": user["id"],
                "plan": "grandfathered",
                "free_countries": list(user.get("free_countries") or []),
            })
        else:  # frozen at currently marked countries
            changes.append({
                "user_id": user["id"],
                "plan": "free",
                "free_countries": list(user.get("marked_countries") or []),
            })
    return changes
