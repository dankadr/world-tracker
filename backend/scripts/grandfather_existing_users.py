#!/usr/bin/env python3
"""Dry-run-only grandfather planning (#316). Gate stays OFF.

Required always: --policy {full,frozen} --cutoff <ISO8601 with tz>
Dry run prints aggregate report + snapshot-bound plan digest and
writes nothing. ALL apply is HARD-DISABLED in code (planning-only
PR): --apply refuses before any DB connection, for both policies,
and no env var, digest, or flag re-enables it. Row locks on scanned
rows cannot stop concurrent INSERTs (new user / visited row)
escaping the reviewed snapshot, and no enforced writer-quiescence /
table-or-predicate-lock / shared writer protocol exists yet.
Re-enabling apply requires a future reviewed change with an
independently approved maintenance / writer protocol and real
isolated concurrency tests (actual script/handler races including
concurrent inserts); frozen additionally needs integrated
grandfathered_at gate semantics. See docs/paywall-grandfathering.md.

The digest binds policy, cutoff, the normalized snapshot of every
user (plan/expiry, created_at, marker, selection, marked countries),
the aggregate report and the exact changes, so a reviewed plan can
be compared against a later snapshot.

Stored data is validated strictly and fail-closed: malformed falsy
JSON ({}, false, 0, ""), unknown country/tracker codes, region marks
that are not exact feature IDs of their tracker (from the canonical
src/ data files), unknown plans and orphan/duplicate visited rows
refuse the whole run. Nothing is silently treated as empty and no
bogus ID can falsely mark a country. Report output is
aggregate-only.
"""
import argparse
import asyncio
import json
import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def parse_cutoff(value):
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise argparse.ArgumentTypeError("cutoff must be ISO8601")
    if dt.tzinfo is None:
        raise argparse.ArgumentTypeError("cutoff must be timezone-aware")
    return dt.astimezone(timezone.utc)


async def load_users(db, lock=False):
    """Load and strictly validate every user + marked country.

    Returns (orm_rows, user_dicts). Raises SystemExit (fail closed,
    aggregate count only, no raw data) on any malformed row.
    """
    from sqlalchemy import select

    from crypto import dec_json_safe
    from grandfather import (
        InvalidMarks,
        canonical_tracker_country,
        validate_country_codes,
        validate_region_marks,
        validate_selection_codes,
    )
    from models import User, VisitedRegions, VisitedWorld

    def query(model, order):
        stmt = select(model).order_by(order)
        return stmt.with_for_update() if lock else stmt

    users = (await db.execute(query(User, User.id))).scalars().all()
    marked = {u.id: set() for u in users}
    bad = 0

    seen_region_rows = set()
    region_rows = (await db.execute(
        query(VisitedRegions, VisitedRegions.id))).scalars().all()
    for row in region_rows:
        try:
            country = canonical_tracker_country(row.country_id)
            # No `or []`: falsy malformed JSON must refuse, not empty.
            regions = validate_region_marks(
                dec_json_safe(row.user_id, row.regions), row.country_id)
            if row.user_id not in marked:
                raise InvalidMarks("orphan visited_regions row")
            key = (row.user_id, row.country_id)
            if key in seen_region_rows:
                raise InvalidMarks("duplicate visited_regions row")
            seen_region_rows.add(key)
        except Exception:
            bad += 1
            continue
        if country is not None and regions:
            marked[row.user_id].add(country)

    seen_world_users = set()
    world_rows = (await db.execute(
        query(VisitedWorld, VisitedWorld.id))).scalars().all()
    for row in world_rows:
        try:
            codes = validate_country_codes(
                dec_json_safe(row.user_id, row.countries))
            if row.user_id not in marked:
                raise InvalidMarks("orphan visited_world row")
            if row.user_id in seen_world_users:
                raise InvalidMarks("duplicate visited_world row")
            seen_world_users.add(row.user_id)
        except Exception:
            bad += 1
            continue
        marked[row.user_id].update(codes)

    user_dicts = []
    for u in users:
        try:
            # No `or []` / `or "free"`: None or falsy malformed values
            # are rejected here or by normalize_users, never coerced.
            selection = validate_selection_codes(
                getattr(u, "free_countries", None))
        except Exception:
            bad += 1
            continue
        user_dicts.append({
            "id": u.id,
            "plan": getattr(u, "plan", None),
            "plan_expires_at": getattr(u, "plan_expires_at", None),
            "free_countries": selection,
            "created_at": getattr(u, "created_at", None),
            "grandfathered_at": getattr(u, "grandfathered_at", None),
            "marked_countries": sorted(marked.get(u.id, set())),
        })

    if bad:
        raise SystemExit(
            f"Refusing: {bad} row(s) failed strict canonical validation "
            "(fail closed, no raw data shown).")
    return users, user_dicts


async def main_async(args):
    from grandfather import (
        SNAPSHOT_VERSION,
        dry_run_report,
        ensure_apply_allowed,
        plan_backfill,
        plan_digest,
    )

    if args.apply:
        # ALL apply refuses here, before any DB import/connection;
        # no env var or digest can re-enable it (planning-only PR).
        try:
            ensure_apply_allowed(args.policy)
        except ValueError as exc:
            raise SystemExit(f"Refusing apply: {exc}")

    from database import async_session

    now = datetime.now(timezone.utc)
    async with async_session() as db:
        _rows, users = await load_users(db)
        report = dry_run_report(users, cutoff=args.cutoff, now=now)
        changes = plan_backfill(
            users, policy=args.policy, cutoff=args.cutoff, now=now)
        digest = plan_digest(
            args.policy, args.cutoff, users, changes, now=now)
        print(json.dumps({
            "dry_run": True,
            "policy": args.policy,
            "cutoff": args.cutoff.isoformat(),
            "snapshot_version": SNAPSHOT_VERSION,
            "report": report,
            "planned_changes": len(changes),
            "plan_digest": digest,
        }, indent=2))
        await db.rollback()
        print("Dry run only - nothing written (apply hard-disabled).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", choices=["full", "frozen"], required=True)
    parser.add_argument("--cutoff", type=parse_cutoff, required=True)
    parser.add_argument(
        "--apply", action="store_true",
        help="hard-disabled (planning-only); always refuses")
    parser.add_argument(
        "--expected-digest",
        help="ignored: apply is hard-disabled, no digest enables it")
    asyncio.run(main_async(parser.parse_args()))


if __name__ == "__main__":
    main()
