#!/usr/bin/env python3
"""Dry-run-first grandfather backfill for existing users (#316).

Usage (from backend/, with DATABASE_URL set for the target environment):

    python scripts/grandfather_existing_users.py            # dry run
    python scripts/grandfather_existing_users.py --policy frozen
    python scripts/grandfather_existing_users.py --apply --policy full

Dry run is the default and writes nothing: it prints user count,
marked-country distribution, and how many pre-existing users exceed
the free limit. --apply additionally requires the env var
GRANDFATHER_APPLY_CONFIRMED=yes (set only after Dan reviewed the
dry-run numbers and picked the policy). Never run --apply against
production without that review. No data is deleted, ever.

Marked countries per user = distinct visited_regions.country_id rows
with at least one region, plus world-map countries, decrypted with the
app's own crypto helpers. Cross-country trackers (unesco/peaks/...)
are excluded to match the gate's exempt list.
"""

import argparse
import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

EXEMPT_TRACKERS = {"usparks", "nyc", "capitals", "unesco", "peaks"}


async def load_users(db):
    from sqlalchemy import select
    from crypto import dec_json_safe
    from models import User, VisitedRegions, VisitedWorld

    users = (await db.execute(select(User))).scalars().all()
    marked = {u.id: set() for u in users}
    for row in (await db.execute(select(VisitedRegions))).scalars().all():
        if row.country_id in EXEMPT_TRACKERS:
            continue
        if dec_json_safe(row.user_id, row.regions):
            marked.setdefault(row.user_id, set()).add(row.country_id)
    for row in (await db.execute(select(VisitedWorld))).scalars().all():
        for code in dec_json_safe(row.user_id, row.countries) or []:
            marked.setdefault(row.user_id, set()).add(str(code).lower())
    return [{
        "id": u.id,
        "plan": getattr(u, "plan", None),
        "free_countries": getattr(u, "free_countries", None) or [],
        "created_at": getattr(u, "created_at", None),
        "marked_countries": sorted(marked.get(u.id, set())),
    } for u in users]


async def main_async(args):
    from sqlalchemy import select
    from database import async_session
    from grandfather import dry_run_report, plan_backfill
    from models import User

    async with async_session() as db:
        users = await load_users(db)
        report = dry_run_report(users)
        changes = plan_backfill(users, policy=args.policy)
        print(json.dumps({"dry_run": not args.apply, "policy": args.policy,
                          "report": report,
                          "planned_changes": len(changes)}, indent=2))
        if not args.apply:
            print("Dry run only — nothing written. Re-run with --apply "
                  "after Dan reviews these numbers.")
            return
        if os.getenv("GRANDFATHER_APPLY_CONFIRMED") != "yes":
            raise SystemExit(
                "Refusing to apply: set GRANDFATHER_APPLY_CONFIRMED=yes "
                "only after Dan reviewed the dry-run report.")
        by_id = {c["user_id"]: c for c in changes}
        rows = (await db.execute(
            select(User).where(User.id.in_(list(by_id))))).scalars().all()
        for row in rows:
            row.plan = by_id[row.id]["plan"]
            row.free_countries = by_id[row.id]["free_countries"]
        await db.commit()
        print(f"Applied {len(rows)} grandfather changes "
              f"(policy={args.policy}). Verify with a fresh dry run: "
              "planned_changes should drop to 0 for 'full'.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", choices=["full", "frozen"],
                        default="full")
    parser.add_argument("--apply", action="store_true",
                        help="actually write (default: dry run)")
    asyncio.run(main_async(parser.parse_args()))


if __name__ == "__main__":
    main()
