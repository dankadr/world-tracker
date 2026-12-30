"""Tests for the payment stub core (#314): hard-disabled, no live payments.

Covers Sulley's CR on PR #343: grandfathered preservation through
grant+revoke, hard-disable that no env config can lift (endpoints
inert, no DB writes), and strict event schema.
"""

import ast
import os
from pathlib import Path

from payment_stub import (
    BILLING_HARD_DISABLED_DETAIL,
    plan_for_event,
    validate_event,
)

MAIN_PY = Path(__file__).resolve().parents[1] / "main.py"


def test_grant_and_revoke_mapping():
    assert plan_for_event("payment.completed", "free") == "pro"
    assert plan_for_event("subscription.active", "free") == "pro"
    assert plan_for_event("payment.refunded", "pro") == "free"
    assert plan_for_event("subscription.cancelled", "pro") == "free"


def test_grandfathered_preserved_through_grant_and_revoke():
    # Sequence from the CR: grant must not move grandfathered -> pro,
    # or the following refund would drop them to free.
    plan = "grandfathered"
    for event_type in ("payment.completed", "subscription.active",
                       "payment.refunded", "subscription.cancelled",
                       "subscription.expired"):
        assert plan_for_event(event_type, plan) is None
    assert plan_for_event("payment.completed", " Grandfathered ") is None


def test_unknown_and_malformed_events_ignored():
    assert plan_for_event("invoice.created", "free") is None
    assert plan_for_event("", "free") is None
    assert plan_for_event(None, "free") is None
    assert plan_for_event(["payment.completed"], "free") is None
    assert plan_for_event({"type": "payment.completed"}, "free") is None
    assert plan_for_event("payment.completed", None) == "pro"


def test_validate_event_accepts_well_formed():
    event = {"id": "evt_1", "type": "payment.completed", "user_id": 7,
             "extra": "dropped"}
    assert validate_event(event) == {
        "id": "evt_1", "type": "payment.completed", "user_id": 7}


def test_validate_event_rejects_malformed():
    bad = [
        None, [], "evt", 42,
        {"type": "payment.completed", "user_id": 1},
        {"id": "", "type": "payment.completed", "user_id": 1},
        {"id": ["evt_1"], "type": "payment.completed", "user_id": 1},
        {"id": {"x": 1}, "type": "payment.completed", "user_id": 1},
        {"id": "evt_1", "type": ["payment.completed"], "user_id": 1},
        {"id": "evt_1", "type": "", "user_id": 1},
        {"id": "evt_1", "type": "payment.completed", "user_id": True},
        {"id": "evt_1", "type": "payment.completed", "user_id": False},
        {"id": "evt_1", "type": "payment.completed", "user_id": "1"},
        {"id": "evt_1", "type": "payment.completed", "user_id": 1.0},
        {"id": "evt_1", "type": "payment.completed", "user_id": 0},
        {"id": "evt_1", "type": "payment.completed", "user_id": -3},
        {"id": "evt_1", "type": "payment.completed"},
    ]
    for event in bad:
        assert validate_event(event) is None, event


def _billing_functions():
    tree = ast.parse(MAIN_PY.read_text())
    return {node.name: node for node in ast.walk(tree)
            if isinstance(node, ast.AsyncFunctionDef)
            and node.name in ("billing_checkout", "billing_webhook")}


def test_billing_endpoints_hard_disabled_no_db_writes(monkeypatch):
    # Even with every legacy activation env set, endpoints stay inert:
    # they take no DB dependency, perform no writes/commits, read no
    # env, and unconditionally raise the hard-disabled 503 detail.
    for name in ("PAYMENTS_ENABLED", "PAYMENT_WEBHOOK_SECRET",
                 "PAYMENT_PRICE_ID", "PAYMENT_PROVIDER",
                 "PAYWALL_ENABLED"):
        monkeypatch.setenv(name, "true")
    assert os.environ["PAYMENTS_ENABLED"] == "true"
    assert BILLING_HARD_DISABLED_DETAIL["code"] == "payments_hard_disabled"

    functions = _billing_functions()
    assert set(functions) == {"billing_checkout", "billing_webhook"}
    for node in functions.values():
        src = ast.unparse(node)
        assert "BILLING_HARD_DISABLED_DETAIL" in src
        assert "503" in src
        for forbidden in ("get_db", "commit", "execute", "select(",
                          ".plan", "os.getenv", "environ",
                          "payments_enabled", "webhook_secret",
                          "verify_webhook_signature", "ProcessedEvents",
                          "request.body"):
            assert forbidden not in src, (node.name, forbidden)
