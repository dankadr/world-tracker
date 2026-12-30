"""Tests for grandfather planning (#316).

Pure tests need no DB. The two-session race test at the bottom runs
only against a disposable isolated PostgreSQL named via
TEST_DATABASE_URL (database name must contain "test"); it creates
and drops its own schema and never touches production.
"""
import asyncio
import copy
import os
from datetime import datetime, timezone

import pytest

from grandfather import (
    InvalidMarks,
    canonical_tracker_country,
    dry_run_report,
    ensure_apply_allowed,
    is_pre_existing,
    plan_backfill,
    plan_digest,
    tracker_feature_ids,
    validate_country_codes,
    validate_region_marks,
    validate_selection_codes,
    validate_tracker_id,
)

CUTOFF = datetime(2027, 1, 1, tzinfo=timezone.utc)
BEFORE = datetime(2026, 12, 1, tzinfo=timezone.utc)
AFTER = datetime(2027, 2, 1, tzinfo=timezone.utc)
NOW = datetime(2027, 1, 15, tzinfo=timezone.utc)


def user(uid, **overrides):
    base = {
        "id": uid,
        "plan": "free",
        "plan_expires_at": None,
        "created_at": None,
        "grandfathered_at": None,
        "marked_countries": [],
        "free_countries": [],
    }
    base.update(overrides)
    return base


USERS = [
    user(1, marked_countries=["ch", "us", "jp", "fr", "de", "it", "es"]),
    user(2, marked_countries=["ch", "fr"]),
    user(3, plan="pro", marked_countries=["ch"]),
    user(4, created_at=AFTER),
    user(5, created_at=BEFORE, marked_countries=["jp"]),
]


def test_pre_existing_detection():
    assert is_pre_existing({"created_at": None}, CUTOFF) is True
    assert is_pre_existing({"created_at": BEFORE}, CUTOFF) is True
    assert is_pre_existing({"created_at": AFTER}, CUTOFF) is False
    with pytest.raises(ValueError):
        is_pre_existing({"created_at": BEFORE}, None)


def test_dry_run_report_numbers():
    report = dry_run_report(USERS, cutoff=CUTOFF, now=NOW)
    assert report["total_users"] == 5
    assert report["pre_existing_users"] == 4
    assert report["already_unlimited"] == 1
    assert report["eligible_users"] == 3
    assert report["expired_pro_pre_existing"] == 0
    assert report["over_free_limit"] == 1
    assert report["marked_country_distribution"] == {1: 2, 2: 1, 7: 1}


def test_full_policy_grandfathers_pre_existing_free_users():
    changes = plan_backfill(USERS, policy="full", cutoff=CUTOFF, now=NOW)
    assert [c["user_id"] for c in changes] == [1, 2, 5]
    assert all(c["plan"] == "grandfathered" for c in changes)


def test_frozen_policy_keeps_marked_countries_as_selection():
    changes = plan_backfill(USERS, policy="frozen", cutoff=CUTOFF, now=NOW)
    by_id = {c["user_id"]: c for c in changes}
    assert by_id[1]["plan"] == "free"
    # Deterministic: selection order, then sorted marked countries.
    assert by_id[1]["free_countries"] == [
        "ch", "de", "es", "fr", "it", "jp", "us"]
    assert by_id[2]["free_countries"] == ["ch", "fr"]


def test_unknown_policy_and_cutoff_rejected():
    with pytest.raises(ValueError):
        plan_backfill(USERS, policy="everyone-pro", cutoff=CUTOFF, now=NOW)
    with pytest.raises(ValueError):
        plan_backfill(USERS, "full", None, now=NOW)
    with pytest.raises(ValueError):
        plan_backfill(USERS, "full", datetime(2027, 1, 1), now=NOW)


def test_frozen_union_and_idempotent_marker():
    users = [user(9, marked_countries=["ch"], free_countries=["fr"])]
    assert plan_backfill(users, "frozen", CUTOFF, now=NOW)[0][
        "free_countries"] == ["fr", "ch"]
    users[0]["grandfathered_at"] = BEFORE
    assert plan_backfill(users, "frozen", CUTOFF, now=NOW) == []
    assert plan_backfill(users, "full", CUTOFF, now=NOW) == []


# --- Review regression #1: falsy malformed JSON / strict taxonomy ---

@pytest.mark.parametrize("bad", [{}, False, 0, "", None, "ch", {"ch": 1}])
def test_falsy_malformed_countries_rejected_not_emptied(bad):
    with pytest.raises(InvalidMarks):
        validate_country_codes(bad)
    with pytest.raises(InvalidMarks):
        validate_selection_codes(bad)
    with pytest.raises(InvalidMarks):
        validate_region_marks(bad, "ch")


@pytest.mark.parametrize("field", ["marked_countries", "free_countries"])
@pytest.mark.parametrize("bad", [{}, False, 0, "", None])
def test_falsy_malformed_user_fields_refuse_planning(field, bad):
    users = [user(1, **{field: bad})]
    with pytest.raises(InvalidMarks):
        plan_backfill(users, "full", CUTOFF, now=NOW)
    with pytest.raises(InvalidMarks):
        dry_run_report(users, cutoff=CUTOFF, now=NOW)


def test_missing_user_fields_refuse_planning():
    for field in ("plan", "plan_expires_at", "created_at",
                  "grandfathered_at", "marked_countries", "free_countries"):
        broken = user(1)
        del broken[field]
        with pytest.raises(InvalidMarks):
            plan_backfill([broken], "full", CUTOFF, now=NOW)


@pytest.mark.parametrize("bad", ["zz", "us\n", "US", "us ", "che", "u", 1])
def test_unknown_or_noncanonical_country_codes_rejected(bad):
    with pytest.raises(InvalidMarks):
        validate_country_codes([bad])
    with pytest.raises(InvalidMarks):
        validate_selection_codes([bad])


def test_known_country_codes_accepted_incl_xk():
    assert validate_country_codes(["il", "xk", "eh", "us"]) == [
        "il", "xk", "eh", "us"]
    with pytest.raises(InvalidMarks):
        validate_country_codes(["ch", "ch"])


def test_tracker_taxonomy_agrees_with_gate():
    # nyc/usparks count as us; capitals/unesco/peaks exempt (#339).
    assert canonical_tracker_country("nyc") == "us"
    assert canonical_tracker_country("usparks") == "us"
    assert canonical_tracker_country("ch") == "ch"
    for exempt in ("capitals", "unesco", "peaks"):
        assert canonical_tracker_country(exempt) is None
        assert validate_tracker_id(exempt) == exempt
    for bad in ("zz", "us\n", "XX", "gr", "", None, 1):
        with pytest.raises(InvalidMarks):
            validate_tracker_id(bad)


def test_selection_canonicalises_nyc_usparks_and_rejects_exempt():
    assert validate_selection_codes(["nyc", "ch"]) == ["us", "ch"]
    assert validate_selection_codes(["usparks"]) == ["us"]
    with pytest.raises(InvalidMarks):
        validate_selection_codes(["us", "nyc"])  # duplicate after mapping
    for exempt in ("capitals", "unesco", "peaks"):
        with pytest.raises(InvalidMarks):
            validate_selection_codes([exempt])


def test_region_marks_strict():
    # Exact feature IDs of the tracker, from canonical repo data.
    assert validate_region_marks(["ZH", "BE"], "ch") == ["ZH", "BE"]
    assert validate_region_marks(["1"], "nyc") == ["1"]
    assert validate_region_marks(["1"], "unesco") == ["1"]
    assert validate_region_marks([], "ch") == []
    for bad in ([""], [" ZH"], ["ZH", "ZH"], [1], "ch"):
        with pytest.raises(InvalidMarks):
            validate_region_marks(bad, "ch")


def test_region_marks_bogus_or_cross_tracker_ids_refuse():
    # Arbitrary strings must not falsely mark a country (review #344):
    # bogus, legacy-style, and another tracker's real ID all refuse.
    for values, tracker in (
            (["bogus"], "ch"), (["ch-zh"], "ch"), (["ZH"], "fr"),
            (["manhattan"], "nyc"), (["site-1"], "unesco"),
            (["999999"], "unesco"), (["AK"], "ch")):
        with pytest.raises(InvalidMarks):
            validate_region_marks(values, tracker)
    with pytest.raises(InvalidMarks):
        validate_region_marks(["ZH"], "zz")


def test_tracker_taxonomy_missing_file_fails_closed(tmp_path):
    # No src/ data under root: non-empty marks refuse, never accept
    # arbitrary IDs; empty marks still mark nothing.
    with pytest.raises(InvalidMarks):
        tracker_feature_ids("ch", root=str(tmp_path))
    with pytest.raises(InvalidMarks):
        validate_region_marks(["ZH"], "ch", root=str(tmp_path))
    assert validate_region_marks([], "ch", root=str(tmp_path)) == []


def test_tracker_taxonomy_malformed_data_fails_closed(tmp_path):
    import json as _json
    config_dir = tmp_path / "src" / "config"
    data_dir = tmp_path / "src" / "data"
    config_dir.mkdir(parents=True)
    data_dir.mkdir(parents=True)
    (config_dir / "countries.json").write_text(_json.dumps(
        [{"id": "ch", "geoFile": "cantons.json"}]))
    for payload in (
            {"type": "FeatureCollection", "features": [
                {"properties": {"id": "ZH"}},
                {"properties": {"id": "ZH"}}]},  # duplicate IDs
            {"type": "FeatureCollection", "features": [
                {"properties": {}}]},  # missing id
            {"nope": True},
            [],
    ):
        (data_dir / "cantons.json").write_text(_json.dumps(payload))
        with pytest.raises(InvalidMarks):
            tracker_feature_ids("ch", root=str(tmp_path))
    # Path escape in geoFile is malformed taxonomy, not followed.
    (config_dir / "countries.json").write_text(_json.dumps(
        [{"id": "ch", "geoFile": "../secret.json"}]))
    with pytest.raises(InvalidMarks):
        tracker_feature_ids("ch", root=str(tmp_path))


def test_expired_pro_is_effectively_free_and_eligible():
    expired = user(1, plan="pro", plan_expires_at=BEFORE,
                   marked_countries=["ch"])
    active = user(2, plan="pro", plan_expires_at=AFTER,
                  marked_countries=["ch"])
    no_expiry = user(3, plan="pro", marked_countries=["ch"])
    at_now = user(4, plan="pro", plan_expires_at=NOW,
                  marked_countries=["ch"])
    users = [expired, active, no_expiry, at_now]
    changes = plan_backfill(users, "full", CUTOFF, now=NOW)
    assert [c["user_id"] for c in changes] == [1, 4]
    report = dry_run_report(users, cutoff=CUTOFF, now=NOW)
    assert report["expired_pro_pre_existing"] == 2
    assert report["already_unlimited"] == 2


def test_unknown_plan_and_naive_datetimes_fail_closed():
    for bad_plan in (None, "", "premium", "Pro", 1):
        with pytest.raises(InvalidMarks):
            plan_backfill([user(1, plan=bad_plan)], "full", CUTOFF, now=NOW)
    with pytest.raises(InvalidMarks):
        plan_backfill([user(1, created_at=datetime(2026, 1, 1))],
                      "full", CUTOFF, now=NOW)
    with pytest.raises(InvalidMarks):
        plan_backfill(
            [user(1, plan="pro", plan_expires_at=datetime(2026, 1, 1))],
            "full", CUTOFF, now=NOW)
    with pytest.raises(InvalidMarks):
        plan_backfill([user(1, grandfathered_at="yes")],
                      "full", CUTOFF, now=NOW)


# --- Review regression #2: ALL apply hard-disabled (planning-only) ---

def test_all_apply_hard_disabled_no_env_or_digest_override(monkeypatch):
    # No readiness/confirmation env var re-enables any policy: row
    # locks cannot stop concurrent INSERTs escaping the snapshot.
    monkeypatch.setenv("GRANDFATHER_FROZEN_GATE_READY", "yes")
    monkeypatch.setenv("GRANDFATHER_APPLY_CONFIRMED", "any-digest")
    for policy in ("full", "frozen"):
        with pytest.raises(ValueError):
            ensure_apply_allowed(policy)
    with pytest.raises(ValueError):
        ensure_apply_allowed("bogus")
    # Regression: the script has no apply write path at all — no
    # confirmation env, no commit — and refuses via the shared guard.
    script = os.path.join(
        os.path.dirname(__file__), "..", "scripts",
        "grandfather_existing_users.py")
    with open(script, encoding="utf-8") as fh:
        source = fh.read()
    assert "GRANDFATHER_FROZEN_GATE_READY" not in source
    assert "GRANDFATHER_APPLY_CONFIRMED" not in source
    assert ".commit(" not in source
    assert "ensure_apply_allowed" in source


@pytest.mark.parametrize("policy", ["full", "frozen"])
def test_script_apply_refuses_before_any_db(policy):
    # main_async must refuse --apply before importing/connecting to
    # the database, even with a digest supplied.
    from types import SimpleNamespace
    script = _load_script_module()
    args = SimpleNamespace(
        apply=True, policy=policy, cutoff=CUTOFF,
        expected_digest="any-digest")
    with pytest.raises(SystemExit):
        asyncio.run(script.main_async(args))


# --- Review regression #3: digest binds snapshot, not output only ---

def _digest(users, policy="full"):
    changes = plan_backfill(users, policy, CUTOFF, now=NOW)
    return plan_digest(policy, CUTOFF, users, changes, now=NOW), changes


def test_digest_binds_policy_cutoff_and_changes():
    digest, changes = _digest(USERS)
    assert digest != plan_digest("frozen", CUTOFF, USERS, changes, now=NOW)
    assert digest != plan_digest("full", BEFORE, USERS, changes, now=NOW)
    tampered = copy.deepcopy(changes)
    tampered[0]["plan"] = "free"
    assert digest != plan_digest("full", CUTOFF, USERS, tampered, now=NOW)


def test_digest_changes_when_marks_change_but_full_plan_identical():
    before = [user(1, marked_countries=["ch"])]
    after = [user(1, marked_countries=["ch", "fr"])]
    digest_before, changes_before = _digest(before)
    digest_after, changes_after = _digest(after)
    assert changes_before == changes_after  # full output identical
    assert digest_before != digest_after


def test_digest_changes_when_frozen_union_same_but_source_differs():
    selected = [user(1, free_countries=["ch", "fr"], marked_countries=[])]
    marked = [user(1, free_countries=["ch"], marked_countries=["fr"])]
    digest_a, changes_a = _digest(selected, policy="frozen")
    digest_b, changes_b = _digest(marked, policy="frozen")
    assert changes_a == changes_b  # same frozen union output
    assert digest_a != digest_b


@pytest.mark.parametrize("mutate", [
    lambda u: u[0].update(plan_expires_at=AFTER),
    lambda u: u[0].update(created_at=BEFORE),
    lambda u: u[0].update(free_countries=["de"]),
    lambda u: u.append(user(99, created_at=AFTER,
                            marked_countries=["ch"])),  # ineligible user
    lambda u: u[2].update(plan="grandfathered"),  # untouched pro user
])
def test_digest_binds_whole_snapshot(mutate):
    digest_before, _ = _digest(copy.deepcopy(USERS))
    mutated = copy.deepcopy(USERS)
    mutate(mutated)
    digest_after, _ = _digest(mutated)
    assert digest_before != digest_after


# --- load_users strictness with a fake session (no DB needed) ---

def _load_script_module():
    import importlib.util
    path = os.path.join(
        os.path.dirname(__file__), "..", "scripts",
        "grandfather_existing_users.py")
    spec = importlib.util.spec_from_file_location(
        "grandfather_existing_users", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class _FakeDb:
    def __init__(self, *row_groups):
        self._groups = list(row_groups)

    async def execute(self, _stmt):
        return _FakeResult(self._groups.pop(0))


def _orm_user(**overrides):
    from types import SimpleNamespace
    base = dict(id=1, plan="free", plan_expires_at=None,
                free_countries=[], created_at=None, grandfathered_at=None)
    base.update(overrides)
    return SimpleNamespace(**base)


@pytest.mark.parametrize("bad_world", [{}, False, 0, "", None, ["zz"]])
def test_load_users_refuses_falsy_malformed_world_json(bad_world):
    pytest.importorskip("sqlalchemy")
    pytest.importorskip("cryptography")
    from types import SimpleNamespace
    script = _load_script_module()
    world = SimpleNamespace(id=1, user_id=1, countries=bad_world)
    db = _FakeDb([_orm_user()], [], [world])
    with pytest.raises(SystemExit):
        asyncio.run(script.load_users(db))


@pytest.mark.parametrize("bad_selection", [{}, False, 0, "", None, ["zz"]])
def test_load_users_refuses_falsy_malformed_selection(bad_selection):
    pytest.importorskip("sqlalchemy")
    pytest.importorskip("cryptography")
    script = _load_script_module()
    db = _FakeDb([_orm_user(free_countries=bad_selection)], [], [])
    with pytest.raises(SystemExit):
        asyncio.run(script.load_users(db))


def test_load_users_maps_nyc_usparks_to_us_and_skips_exempt():
    pytest.importorskip("sqlalchemy")
    pytest.importorskip("cryptography")
    from types import SimpleNamespace
    script = _load_script_module()
    regions = [
        SimpleNamespace(id=1, user_id=1, country_id="nyc",
                        regions=["1"]),
        SimpleNamespace(id=2, user_id=1, country_id="unesco",
                        regions=["1"]),
        SimpleNamespace(id=3, user_id=1, country_id="ch", regions=[]),
    ]
    db = _FakeDb([_orm_user()], regions, [])
    _rows, users = asyncio.run(script.load_users(db))
    assert users[0]["marked_countries"] == ["us"]


@pytest.mark.parametrize("country_id,regions", [
    ("ch", ["bogus"]),       # bogus ID must not mark Switzerland
    ("ch", ["ch-zh"]),       # legacy-style ID is not a feature ID
    ("unesco", ["site-1"]),  # exempt trackers validated too
    ("nyc", ["manhattan"]),
])
def test_load_users_refuses_bogus_region_ids(country_id, regions):
    pytest.importorskip("sqlalchemy")
    pytest.importorskip("cryptography")
    from types import SimpleNamespace
    script = _load_script_module()
    row = SimpleNamespace(
        id=1, user_id=1, country_id=country_id, regions=regions)
    db = _FakeDb([_orm_user()], [row], [])
    with pytest.raises(SystemExit):
        asyncio.run(script.load_users(db))


# --- Two-session PostgreSQL lock/digest evidence (disposable DB) ---
# Scope honesty: this proves FOR UPDATE row locks block a concurrent
# update of a scanned row and the digest detects post-review changes.
# It does NOT prove writer quiescence: concurrent INSERTs can still
# escape scanned-row locks, which is exactly why ALL apply is
# hard-disabled above until an approved writer protocol with real
# script/handler race tests (including inserts) lands.

@pytest.mark.skipif(
    not os.getenv("TEST_DATABASE_URL"),
    reason="needs disposable isolated PostgreSQL via TEST_DATABASE_URL "
           "(database name must contain 'test')")
def test_two_session_postgres_lock_and_digest_race():
    asyncio.run(_two_session_race())


async def _two_session_race():
    import uuid
    from urllib.parse import urlparse, urlunparse

    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    raw_url = os.environ["TEST_DATABASE_URL"]
    parsed = urlparse(raw_url)
    db_name = parsed.path.lstrip("/")
    # Safety: refuse anything that does not look like a disposable
    # test database, before connecting. Never production.
    assert "test" in db_name, (
        "TEST_DATABASE_URL database name must contain 'test'")
    url = urlunparse(parsed._replace(scheme="postgresql+asyncpg"))
    schema = f"gf_test_{uuid.uuid4().hex[:12]}"
    engine = create_async_engine(
        url, connect_args={"server_settings": {"search_path": schema}})
    script = _load_script_module()
    try:
        from models import User, VisitedRegions, VisitedWorld
        async with engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
            await conn.run_sync(lambda sync_conn: User.__table__.create(
                sync_conn, checkfirst=False))
            await conn.run_sync(
                lambda sync_conn: VisitedRegions.__table__.create(
                    sync_conn, checkfirst=False))
            await conn.run_sync(
                lambda sync_conn: VisitedWorld.__table__.create(
                    sync_conn, checkfirst=False))
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions() as db:
            db.add(User(id=1, google_id="gf-race-1",
                        email="gf-race@example.invalid", plan="free",
                        free_countries=[], created_at=None))
            db.add(VisitedWorld(user_id=1, countries=["ch", "fr"]))
            await db.commit()

        # Reviewed dry-run snapshot/digest.
        async with sessions() as db:
            _rows, users = await script.load_users(db)
            await db.rollback()
        reviewed_changes = plan_backfill(users, "full", CUTOFF, now=NOW)
        reviewed_digest = plan_digest(
            "full", CUTOFF, users, reviewed_changes, now=NOW)

        # Concurrent mark change after review: recomputed digest under
        # lock must differ, so a future apply protocol would abort.
        async with sessions() as db:
            await db.execute(text(
                "UPDATE visited_world SET countries = "
                "'[\"ch\", \"fr\", \"de\"]'::jsonb WHERE user_id = 1"))
            await db.commit()
        async with sessions() as db:
            _rows, changed_users = await script.load_users(db, lock=True)
            changed_changes = plan_backfill(
                changed_users, "full", CUTOFF, now=NOW)
            changed_digest = plan_digest(
                "full", CUTOFF, changed_users, changed_changes, now=NOW)
            await db.rollback()
        assert changed_digest != reviewed_digest

        # Two sessions: A holds FOR UPDATE locks; B concurrent grant
        # concurrent pro grant must block/time out, not slip through.
        async with sessions() as db_a, sessions() as db_b:
            rows_a, users_a = await script.load_users(db_a, lock=True)
            changes_a = plan_backfill(users_a, "full", CUTOFF, now=NOW)
            assert plan_digest(
                "full", CUTOFF, users_a, changes_a, now=NOW
            ) == changed_digest
            await db_b.execute(text("SET LOCAL lock_timeout = '500ms'"))
            with pytest.raises(DBAPIError):
                await db_b.execute(text(
                    "UPDATE users SET plan = 'pro' WHERE id = 1"))
            await db_b.rollback()
            # A manually writes the reviewed plan (simulated future apply)
            for row in rows_a:
                change = {c["user_id"]: c for c in changes_a}.get(row.id)
                if change:
                    row.plan = change["plan"]
                    row.free_countries = change["free_countries"]
                    row.grandfathered_at = NOW
            await db_a.commit()

        # After A commits, a later pro grant stands and a rerun plans
        # nothing (marker idempotency, no overwrite).
        async with sessions() as db:
            await db.execute(text(
                "UPDATE users SET plan = 'pro' WHERE id = 1"))
            await db.commit()
        async with sessions() as db:
            _rows, users_after = await script.load_users(db)
            await db.rollback()
        assert users_after[0]["plan"] == "pro"
        assert plan_backfill(users_after, "full", CUTOFF, now=NOW) == []
    finally:
        async with engine.begin() as conn:
            await conn.execute(
                text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        await engine.dispose()
