#!/usr/bin/env python3
"""Dry-run-first grandfather backfill (#316). Gate stays OFF.

Required always: --policy {full,frozen} --cutoff <ISO8601 with tz>
Dry run prints aggregate report + snapshot-bound plan digest and
writes nothing. Frozen is dry-run/planning only: frozen apply is
HARD-DISABLED in code (no env override) until grandfathered_at gate
semantics are integrated and reviewed; see docs/paywall-grandfathering.md.

Full apply additionally requires --expected-digest <digest from the
reviewed dry run> and GRANDFATHER_APPLY_CONFIRMED=<same digest>. The
digest binds policy, cutoff, the normalized snapshot of every user
(plan/expiry, created_at, marker, selection, marked countries), the
aggregate report and the exact changes. Apply locks users+visited
rows FOR UPDATE (id order), recomputes under lock and aborts on any
digest mismatch, so a changed source or concurrent pro grant/mark
change cannot be overwritten by a stale reviewed plan.

Stored data is validated strictly and fail-closed: malformed falsy
JSON ({}, false, 0, ""), unknown country/tracker codes, unknown plans
and orphan/duplicate visited rows refuse the whole run. Nothing is
silently treated as empty. Report output is aggregate-only.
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
                dec_json_safe(row.user_id, row.regions))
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
    from database import async_session
    from grandfather import (
        SNAPSHOT_VERSION,
        dry_run_report,
        ensure_apply_allowed,
        plan_backfill,
        plan_digest,
    )

    if args.apply:
        # Frozen refuses here, before any DB connection; no env var
        # can re-enable it.
        try:
            ensure_apply_allowed(args.policy)
        except ValueError as exc:
            raise SystemExit(f"Refusing apply: {exc}")
        if not args.expected_digest:
            raise SystemExit("Refusing apply: --expected-digest required")
        if os.getenv("GRANDFATHER_APPLY_CONFIRMED") != args.expected_digest:
            raise SystemExit(
                "Refusing apply: GRANDFATHER_APPLY_CONFIRMED must equal "
                "the reviewed digest")

    now = datetime.now(timezone.utc)
    async with async_session() as db:
        rows, users = await load_users(db, lock=args.apply)
        report = dry_run_report(users, cutoff=args.cutoff, now=now)
        changes = plan_backfill(
            users, policy=args.policy, cutoff=args.cutoff, now=now)
        digest = plan_digest(
            args.policy, args.cutoff, users, changes, now=now)
        print(json.dumps({
            "dry_run": not args.apply,
            "policy": args.policy,
            "cutoff": args.cutoff.isoformat(),
            "snapshot_version": SNAPSHOT_VERSION,
            "report": report,
            "planned_changes": len(changes),
            "plan_digest": digest,
        }, indent=2))
        if not args.apply:
            await db.rollback()
            print("Dry run only - nothing written.")
            return
        if digest != args.expected_digest:
            await db.rollback()
            raise SystemExit(
                "Aborting: state changed since reviewed dry run "
                "(snapshot digest mismatch under lock).")
        by_id = {c["user_id"]: c for c in changes}
        applied = 0
        for row in rows:
            change = by_id.get(row.id)
            if change is None:
                continue
            if row.grandfathered_at:
                await db.rollback()
                raise SystemExit(
                    "Aborting: planned user already marked under lock.")
            row.plan = change["plan"]
            row.free_countries = change["free_countries"]
            row.grandfathered_at = now
            applied += 1
        if applied != len(changes):
            await db.rollback()
            raise SystemExit(
                "Aborting: applied count does not match reviewed plan.")
        await db.commit()
        print(f"Applied {applied} changes (policy={args.policy}).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--policy", choices=["full", "frozen"], required=True)
    parser.add_argument("--cutoff", type=parse_cutoff, required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--expected-digest")
    asyncio.run(main_async(parser.parse_args()))


if __name__ == "__main__":
    main()
