"""Tests for paywall gate enforcement (#309), flag off by default."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import main
from entitlement import (
    EXEMPT_TRACKER_IDS,
    TRACKER_COUNTRY_MAP,
    canonical_country_id,
    evaluate_country_additions,
    is_gated_country_id,
    paywall_error_detail,
)

NOW = datetime(2026, 12, 30, tzinfo=timezone.utc)
FIVE = ["ch", "us", "jp", "fr", "de"]


def _result(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    result.scalars.return_value.all.return_value = []
    return result


def _free_user(selected=FIVE, plan="free"):
    return SimpleNamespace(
        id=1, plan=plan, free_countries=list(selected), plan_expires_at=None)


# --- pure logic -----------------------------------------------------------

def test_sixth_country_blocked_with_machine_readable_detail():
    evaluation = evaluate_country_additions("free", FIVE, ["it"], now=NOW)
    assert evaluation["allowed"] is False
    assert evaluation["blocked_country_id"] == "it"
    detail = paywall_error_detail(evaluation)
    assert detail["code"] == "paywall_country_limit"
    assert detail["selected_countries"] == FIVE
    assert detail["free_country_limit"] == 5
    assert detail["remaining_slots"] == 0


def test_bulk_additions_consume_slots_in_order_all_or_nothing():
    # 4 chosen + 2 new in one bulk write: second new country is the 6th.
    evaluation = evaluate_country_additions(
        "free", FIVE[:4], ["it", "es"], now=NOW)
    assert evaluation["allowed"] is False
    assert evaluation["blocked_country_id"] == "es"
    # Nothing persisted: authoritative selection is the original 4, the
    # hypothetical auto-select is reported separately.
    assert evaluation["auto_selected"] == []
    assert evaluation["would_auto_select"] == ["it"]
    assert evaluation["selected_countries"] == FIVE[:4]
    assert evaluation["remaining_slots"] == 1
    detail = paywall_error_detail(evaluation)
    assert detail["selected_countries"] == FIVE[:4]
    assert detail["would_auto_select"] == ["it"]
    assert detail["remaining_slots"] == 1


def test_flag_off_and_unlimited_plans_unchanged():
    for plan, enabled in [("free", False), ("pro", True),
                          ("grandfathered", True)]:
        evaluation = evaluate_country_additions(
            plan, FIVE, ["it", "es"], now=NOW, paywall_enabled=enabled)
        assert evaluation["allowed"] is True, (plan, enabled)


def test_exempt_trackers_never_consume_a_slot():
    for tracker in ["unesco", "peaks", "capitals"]:
        assert is_gated_country_id(tracker) is False
        assert canonical_country_id(tracker) is None
    assert is_gated_country_id("it") is True
    evaluation = evaluate_country_additions(
        "free", FIVE, ["unesco", "peaks", "capitals"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == []


def test_city_region_and_world_trackers_share_one_country_slot():
    # NYC neighborhoods, US national parks, US states and the world-map
    # US entry are all the same country: one slot, not four.
    for tracker in ["nyc", "usparks", "us"]:
        assert canonical_country_id(tracker) == "us"
        assert is_gated_country_id(tracker) is True
    # US already chosen: city/region adds are allowed at the limit.
    evaluation = evaluate_country_additions(
        "free", FIVE, ["nyc", "usparks"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == []
    # US not chosen and no spare slot: NYC is blocked as the US.
    evaluation = evaluate_country_additions(
        "free", ["ch", "jp", "fr", "de", "it"], ["nyc"], now=NOW)
    assert evaluation["allowed"] is False
    assert evaluation["blocked_country_id"] == "us"
    assert evaluation["blocked_tracker_id"] == "nyc"
    # Spare slot: NYC auto-selects the canonical country, and a later
    # world-map US add in the same call reuses that slot.
    # NB: FIVE[:4] already contains "us", so use a 4-country selection
    # without it to exercise the spare-slot auto-select.
    evaluation = evaluate_country_additions(
        "free", ["ch", "jp", "fr", "de"], ["nyc", "us"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == ["us"]
    assert evaluation["selected_countries"] == ["ch", "jp", "fr", "de", "us"]

    # Tel Aviv neighborhoods and the world-map Israel entry share `il`.
    assert canonical_country_id("telaviv") == "il"
    evaluation = evaluate_country_additions(
        "free", ["ch", "us", "jp", "fr", "il"], ["telaviv"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == []
    evaluation = evaluate_country_additions(
        "free", FIVE, ["telaviv"], now=NOW)
    assert evaluation["allowed"] is False
    assert evaluation["blocked_country_id"] == "il"
    assert evaluation["blocked_tracker_id"] == "telaviv"
    evaluation = evaluate_country_additions(
        "free", FIVE[:4], ["telaviv", "il"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == ["il"]
    assert evaluation["selected_countries"] == FIVE[:4] + ["il"]


def test_registry_paywall_country_parity():
    """Every frontend tracker must declare its paywall country.

    A new city tracker without paywallCountryId, or with a country that
    differs from the backend canonical mapping, fails here instead of
    silently consuming its own free slot after launch.
    """
    import json
    from pathlib import Path

    registry = (
        Path(__file__).resolve().parents[2] / "src" / "config" / "countries.json"
    )
    entries = json.loads(registry.read_text())
    assert entries
    for entry in entries:
        assert "paywallCountryId" in entry, entry["id"]
        assert canonical_country_id(entry["id"]) == entry["paywallCountryId"], entry
    assert TRACKER_COUNTRY_MAP == {
        entry["id"]: entry["paywallCountryId"]
        for entry in entries
        if entry["paywallCountryId"] is not None
        and entry["paywallCountryId"] != entry["id"]
    }
    assert {
        entry["id"] for entry in entries if entry["paywallCountryId"] is None
    } <= EXEMPT_TRACKER_IDS


def test_selected_country_and_spare_slot_auto_select():
    assert evaluate_country_additions(
        "free", FIVE, ["jp"], now=NOW)["allowed"] is True
    evaluation = evaluate_country_additions("free", FIVE[:4], ["it"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["selected_countries"] == FIVE[:4] + ["it"]


# --- endpoints (mock DB, flag monkeypatched on) ---------------------------

async def test_patch_sixth_country_add_is_402(client, auth_headers, mock_db,
                                              monkeypatch):
    monkeypatch.setattr(main, "PAYWALL_ENABLED", True)
    # User row is locked first (FOR UPDATE), marks are read after.
    mock_db.execute.side_effect = [_result(_free_user()), _result(None)]
    resp = await client.patch(
        "/api/visited/it", headers=auth_headers,
        json={"region": "RM", "action": "add"})
    assert resp.status_code == 402
    lock_stmt = str(mock_db.execute.call_args_list[0].args[0])
    assert "FOR UPDATE" in lock_stmt
    detail = resp.json()["detail"]
    assert detail["code"] == "paywall_country_limit"
    assert detail["blocked_country_id"] == "it"
    assert detail["selected_countries"] == FIVE


async def test_patch_remove_in_locked_country_is_200(client, auth_headers,
                                                     mock_db, monkeypatch):
    monkeypatch.setattr(main, "PAYWALL_ENABLED", True)
    mock_db.execute.side_effect = [_result(None)]
    resp = await client.patch(
        "/api/visited/it", headers=auth_headers,
        json={"region": "RM", "action": "remove"})
    assert resp.status_code == 200


async def test_patch_flag_off_add_is_unchanged(client, auth_headers, mock_db,
                                               monkeypatch):
    monkeypatch.setattr(main, "PAYWALL_ENABLED", False)
    mock_db.execute.side_effect = [_result(None)]
    resp = await client.patch(
        "/api/visited/it", headers=auth_headers,
        json={"region": "RM", "action": "add"})
    assert resp.status_code == 200
    assert resp.json()["regions"] == ["RM"]


async def test_batch_per_action_402_others_apply(client, auth_headers,
                                                 mock_db, monkeypatch):
    monkeypatch.setattr(main, "PAYWALL_ENABLED", True)
    # gate user load, then bulk region pre-fetch
    mock_db.execute.side_effect = [_result(_free_user()), _result(None)]
    resp = await client.post("/api/batch", headers=auth_headers, json={
        "actions": [
            {"action": "region_toggle", "payload": {
                "country_id": "it", "region": "RM", "action": "add"}},
            {"action": "region_toggle", "payload": {
                "country_id": "jp", "region": "13", "action": "add"}},
        ]})
    assert resp.status_code == 200
    results = resp.json()["results"]
    assert results[0]["ok"] is False
    assert results[0]["status"] == 402
    assert results[0]["error"]["code"] == "paywall_country_limit"
    assert results[1]["ok"] is True


async def test_put_flag_off_does_not_decrypt_or_diff(client, auth_headers,
                                                    mock_db, monkeypatch):
    # Flag-off parity: PUT must not decrypt/diff the prior list for a
    # gate that cannot run.
    monkeypatch.setattr(main, "PAYWALL_ENABLED", False)
    dec = MagicMock(side_effect=AssertionError("decrypt called flag-off"))
    monkeypatch.setattr(main, "dec_json_safe", dec)
    record = SimpleNamespace(
        regions=["old"], dates={}, notes={}, wishlist=[],
        updated_at=None)
    mock_db.execute.side_effect = [_result(record)]
    resp = await client.put(
        "/api/visited/it", headers=auth_headers, json={"regions": ["RM"]})
    assert resp.status_code == 200
    dec.assert_not_called()


async def test_put_world_flag_off_does_not_decrypt_or_diff(
        client, auth_headers, mock_db, monkeypatch):
    monkeypatch.setattr(main, "PAYWALL_ENABLED", False)
    dec = MagicMock(side_effect=AssertionError("decrypt called flag-off"))
    monkeypatch.setattr(main, "dec_json_safe", dec)
    record = SimpleNamespace(countries=["old"], updated_at=None)
    mock_db.execute.side_effect = [_result(record)]
    resp = await client.put(
        "/api/visited-world", headers=auth_headers,
        json={"countries": ["it"]})
    assert resp.status_code == 200
    dec.assert_not_called()


# --- two-session PostgreSQL regression (isolated schema) ------------------
# Set PAYWALL_TEST_DATABASE_URL to an asyncpg URL for a throwaway database
# to run this; skipped otherwise. Two concurrent gated adds competing for
# the last free slot: exactly one may succeed.

import os

import pytest


@pytest.mark.skipif(
    not os.getenv("PAYWALL_TEST_DATABASE_URL"),
    reason="PAYWALL_TEST_DATABASE_URL not set")
async def test_concurrent_adds_cannot_both_claim_last_slot(monkeypatch):
    import asyncio
    import uuid

    from fastapi import HTTPException
    from sqlalchemy import select, text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from database import Base
    from models import User, VisitedRegions

    monkeypatch.setattr(main, "PAYWALL_ENABLED", True)
    schema = f"paywall_test_{uuid.uuid4().hex[:12]}"
    engine = create_async_engine(
        os.environ["PAYWALL_TEST_DATABASE_URL"],
        execution_options={"schema_translate_map": {None: schema}})
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
            await conn.run_sync(
                lambda sync_conn: Base.metadata.create_all(
                    sync_conn,
                    tables=[User.__table__, VisitedRegions.__table__]))
        async with sessions() as db:
            user = User(google_id="paywall-race", email="race@example.com",
                        plan="free", free_countries=FIVE[:4])
            db.add(user)
            await db.commit()
            uid = user.id

        async def add_country(country_id):
            async with sessions() as db:
                try:
                    await main._enforce_paywall_gate(db, uid, [country_id])
                    db.add(VisitedRegions(
                        user_id=uid, country_id=country_id,
                        regions=[], dates={}, notes={}, wishlist=[]))
                    await db.commit()
                    return "ok"
                except HTTPException as exc:
                    await db.rollback()
                    assert exc.status_code == 402
                    return "blocked"

        outcomes = await asyncio.gather(
            add_country("it"), add_country("es"))
        assert sorted(outcomes) == ["blocked", "ok"]
        async with sessions() as db:
            stored = (await db.execute(
                select(User).where(User.id == uid))).scalar_one()
            assert len(stored.free_countries) == 5
            visited = (await db.execute(
                select(VisitedRegions).where(
                    VisitedRegions.user_id == uid))).scalars().all()
            assert len(visited) == 1
    finally:
        async with engine.begin() as conn:
            await conn.execute(
                text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        await engine.dispose()
