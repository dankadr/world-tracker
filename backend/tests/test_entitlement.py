"""Tests for the paywall entitlement core (pure logic, no DB)."""

from datetime import datetime, timedelta, timezone

from entitlement import (
    FREE_COUNTRY_LIMIT,
    can_mark_in_country,
    effective_plan,
    entitlement_payload,
    normalize_selection,
    remaining_slots,
    validate_selection,
)

NOW = datetime(2026, 12, 30, tzinfo=timezone.utc)
FIVE = ["ch", "us", "jp", "fr", "de"]


def test_free_limit_is_five():
    assert FREE_COUNTRY_LIMIT == 5


def test_flag_off_allows_everything():
    result = can_mark_in_country("free", FIVE, "it", paywall_enabled=False, now=NOW)
    assert result["allowed"] is True
    assert result["reason"] == "paywall_disabled"


def test_pro_and_grandfathered_are_unlimited():
    for plan in ("pro", "grandfathered"):
        result = can_mark_in_country(plan, FIVE, "it", now=NOW)
        assert result["allowed"] is True
        assert result["reason"] == "unlimited_plan"
        assert result["remaining_slots"] is None


def test_expired_pro_falls_back_to_free():
    expired = NOW - timedelta(days=1)
    assert effective_plan("pro", expired, NOW) == "free"
    result = can_mark_in_country("pro", FIVE, "it", plan_expires_at=expired, now=NOW)
    assert result["allowed"] is False
    assert result["reason"] == "country_limit_reached"


def test_unknown_plan_degrades_to_free():
    assert effective_plan("gold", None, NOW) == "free"
    assert effective_plan(None, None, NOW) == "free"


def test_selected_country_always_allowed():
    result = can_mark_in_country("free", FIVE, "JP", now=NOW)
    assert result["allowed"] is True
    assert result["reason"] == "selected_country"
    assert result["auto_select"] is False


def test_spare_slot_auto_selects_new_country():
    result = can_mark_in_country("free", FIVE[:4], "it", now=NOW)
    assert result["allowed"] is True
    assert result["reason"] == "slot_available"
    assert result["auto_select"] is True
    assert result["remaining_slots"] == 1


def test_sixth_country_is_denied():
    result = can_mark_in_country("free", FIVE, "it", now=NOW)
    assert result["allowed"] is False
    assert result["reason"] == "country_limit_reached"
    assert result["remaining_slots"] == 0
    assert result["selected_countries"] == FIVE


def test_invalid_country_is_denied():
    for bad in ("", "   ", None, 42):
        result = can_mark_in_country("pro", [], bad, now=NOW)
        assert result["allowed"] is False
        assert result["reason"] == "invalid_country"


def test_normalize_selection_dedupes_and_lowercases():
    assert normalize_selection(["CH", " ch ", "us", "", None, "US"]) == ["ch", "us"]
    assert normalize_selection("ch") == []


def test_validate_selection():
    assert validate_selection(FIVE)["valid"] is True
    assert validate_selection(FIVE + ["it"])["valid"] is False
    assert validate_selection(["ch", "CH"])["valid"] is False
    assert validate_selection("ch")["valid"] is False


def test_remaining_slots():
    assert remaining_slots("free", [], now=NOW) == 5
    assert remaining_slots("free", FIVE + ["it"], now=NOW) == 0
    assert remaining_slots("grandfathered", FIVE, now=NOW) is None


def test_entitlement_payload_defaults_flag_off():
    payload = entitlement_payload("free", ["ch"], now=NOW)
    assert payload == {
        "plan": "free",
        "paywall_enabled": False,
        "unlimited": False,
        "free_country_limit": 5,
        "selected_countries": ["ch"],
        "remaining_slots": 4,
        "plan_expires_at": None,
    }
