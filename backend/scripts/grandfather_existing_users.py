#!/usr/bin/env python3
"""Dry-run-first grandfather backfill (#316). Gate stays OFF.

Required always: --policy {full,frozen} --cutoff <ISO8601 with tz>
Dry run prints aggregate report + plan digest, writes nothing.
Apply additionally requires --expected-digest <digest from reviewed
dry run> and GRANDFATHER_APPLY_CONFIRMED=<same digest>. Frozen apply
also requires GRANDFATHER_FROZEN_GATE_READY=yes (gate treats
free+grandfathered_at as fixed selection, no auto-select).
Apply locks users+visited rows FOR UPDATE (id order), recomputes
under lock, aborts on digest mismatch: concurrent pro grants/mark
changes cannot be overwritten by a stale reviewed plan.
"""
import argparse, asyncio, json, os, sys
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

def parse_cutoff(v):
    try: dt=datetime.fromisoformat(v.replace("Z","+00:00"))
    except ValueError: raise argparse.ArgumentTypeError("cutoff must be ISO8601")
    if dt.tzinfo is None: raise argparse.ArgumentTypeError("cutoff must be timezone-aware")
    return dt.astimezone(timezone.utc)

async def load_users(db, lock=False):
    from sqlalchemy import select
    from crypto import dec_json_safe
    from grandfather import EXEMPT_TRACKERS, validate_country_codes, validate_region_marks, validate_tracker_id, InvalidMarks
    from models import User, VisitedRegions, VisitedWorld
    def q(model, order):
        stmt=select(model).order_by(order)
        return stmt.with_for_update() if lock else stmt
    users=(await db.execute(q(User,User.id))).scalars().all()
    marked={u.id:set() for u in users}; bad=0
    for row in (await db.execute(q(VisitedRegions,VisitedRegions.id))).scalars().all():
        try:
            tid=validate_tracker_id(row.country_id)
            regions=validate_region_marks(dec_json_safe(row.user_id,row.regions))
        except InvalidMarks: bad+=1; continue
        if tid not in EXEMPT_TRACKERS and regions:
            if row.user_id not in marked: bad+=1; continue
            marked[row.user_id].add(tid)
    for row in (await db.execute(q(VisitedWorld,VisitedWorld.id))).scalars().all():
        try: codes=validate_country_codes(dec_json_safe(row.user_id,row.countries) or [])
        except InvalidMarks: bad+=1; continue
        if row.user_id not in marked: bad+=1; continue
        marked[row.user_id].update(codes)
    if bad: raise SystemExit(f"Refusing: {bad} row(s) failed canonical mark validation (fail closed, no raw data shown).")
    return users,[{
        "id":u.id,"plan":getattr(u,"plan",None),
        "free_countries":validate_country_codes(getattr(u,"free_countries",None) or []),
        "created_at":getattr(u,"created_at",None),
        "grandfathered_at":getattr(u,"grandfathered_at",None),
        "marked_countries":sorted(marked.get(u.id,set()))} for u in users]

async def main_async(args):
    from database import async_session
    from grandfather import dry_run_report, plan_backfill, plan_digest
    if args.apply:
        if not args.expected_digest: raise SystemExit("Refusing apply: --expected-digest required")
        if os.getenv("GRANDFATHER_APPLY_CONFIRMED")!=args.expected_digest:
            raise SystemExit("Refusing apply: GRANDFATHER_APPLY_CONFIRMED must equal reviewed digest")
        if args.policy=="frozen" and os.getenv("GRANDFATHER_FROZEN_GATE_READY")!="yes":
            raise SystemExit("Refusing frozen apply: gate frozen integration not confirmed")
    async with async_session() as db:
        rows,users=await load_users(db,lock=args.apply)
        report=dry_run_report(users,cutoff=args.cutoff)
        changes=plan_backfill(users,policy=args.policy,cutoff=args.cutoff)
        digest=plan_digest(args.policy,args.cutoff,changes)
        print(json.dumps({"dry_run":not args.apply,"policy":args.policy,
            "cutoff":args.cutoff.isoformat(),"report":report,
            "planned_changes":len(changes),"plan_digest":digest},indent=2))
        if not args.apply:
            await db.rollback(); print("Dry run only - nothing written."); return
        if digest!=args.expected_digest:
            await db.rollback()
            raise SystemExit("Aborting: state changed since reviewed dry run (digest mismatch under lock).")
        by_id={c["user_id"]:c for c in changes}; now=datetime.now(timezone.utc)
        for row in rows:
            c=by_id.get(row.id)
            if c and (row.plan or "free") not in ("pro","grandfathered") and not row.grandfathered_at:
                row.plan=c["plan"]; row.free_countries=c["free_countries"]; row.grandfathered_at=now
        await db.commit(); print(f"Applied {len(changes)} changes (policy={args.policy}).")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--policy",choices=["full","frozen"],required=True)
    p.add_argument("--cutoff",type=parse_cutoff,required=True)
    p.add_argument("--apply",action="store_true")
    p.add_argument("--expected-digest")
    asyncio.run(main_async(p.parse_args()))
if __name__=="__main__": main()
