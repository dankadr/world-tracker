"""Tests for paywall gate enforcement (#309), flag off by default."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import main
from entitlement import (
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
    assert evaluation["auto_selected"] == ["it"]


def test_flag_off_and_unlimited_plans_unchanged():
    for plan, enabled in [("free", False), ("pro", True),
                          ("grandfathered", True)]:
        evaluation = evaluate_country_additions(
            plan, FIVE, ["it", "es"], now=NOW, paywall_enabled=enabled)
        assert evaluation["allowed"] is True, (plan, enabled)


def test_exempt_trackers_never_consume_a_slot():
    for tracker in ["unesco", "peaks", "capitals", "usparks", "nyc"]:
        assert is_gated_country_id(tracker) is False
    assert is_gated_country_id("it") is True
    evaluation = evaluate_country_additions(
        "free", FIVE, ["unesco", "peaks"], now=NOW)
    assert evaluation["allowed"] is True
    assert evaluation["auto_selected"] == []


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
    mock_db.execute.side_effect = [_result(None), _result(_free_user())]
    resp = await client.patch(
        "/api/visited/it", headers=auth_headers,
        json={"region": "RM", "action": "add"})
    assert resp.status_code == 402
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
