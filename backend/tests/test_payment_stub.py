"""Tests for the payment stub core (#314): no live payments anywhere."""

import hashlib
import hmac

from payment_stub import (
    ProcessedEvents,
    payments_enabled,
    plan_for_event,
    verify_webhook_signature,
    webhook_secret,
)

SECRET = "test-only-secret"
BODY = b'{"id": "evt_1", "type": "payment.completed", "user_id": 1}'


def _sign(body, secret=SECRET):
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def test_payments_disabled_by_default():
    assert payments_enabled({}) is False
    assert payments_enabled({"PAYMENTS_ENABLED": "false"}) is False
    assert payments_enabled({"PAYMENTS_ENABLED": "true"}) is True
    assert webhook_secret({}) is None


def test_signature_verification():
    assert verify_webhook_signature(BODY, _sign(BODY), SECRET) is True
    assert verify_webhook_signature(
        BODY, "sha256=" + _sign(BODY), SECRET) is True
    assert verify_webhook_signature(BODY, _sign(BODY, "wrong"), SECRET) is False
    assert verify_webhook_signature(BODY, "", SECRET) is False
    assert verify_webhook_signature(BODY, _sign(BODY), None) is False
    assert verify_webhook_signature(b"tampered", _sign(BODY), SECRET) is False


def test_grant_and_revoke_mapping():
    assert plan_for_event("payment.completed", "free") == "pro"
    assert plan_for_event("subscription.active", "free") == "pro"
    assert plan_for_event("payment.refunded", "pro") == "free"
    assert plan_for_event("subscription.cancelled", "pro") == "free"


def test_grandfathered_never_downgraded_by_webhook():
    assert plan_for_event("payment.refunded", "grandfathered") is None
    assert plan_for_event("subscription.expired", "grandfathered") is None


def test_unknown_events_ignored():
    assert plan_for_event("invoice.created", "free") is None
    assert plan_for_event("", "free") is None


def test_idempotency_claim():
    processed = ProcessedEvents()
    assert processed.claim("evt_1") is True
    assert processed.claim("evt_1") is False
    assert processed.claim("evt_2") is True
    assert processed.claim(None) is False
    assert processed.claim("") is False
