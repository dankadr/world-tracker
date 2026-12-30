"""Payment provider stub (#314): flag-off, test-mode only, no live keys.

Pure core for the future checkout/webhook integration. Nothing here can
charge anyone: checkout creation is not implemented, and the webhook
handler in main.py refuses to run until PAYMENTS_ENABLED is on and
PAYMENT_WEBHOOK_SECRET is set via env (never in the repo).

Entitlement changes happen only from signature-verified webhook events,
deduplicated by event id (idempotency). Provider-specific signature
schemes (Paddle/Polar) replace ``verify_webhook_signature`` when Dan
picks a provider; see docs/payment-provider-research.md.
"""

import hashlib
import hmac
import os

GRANT_EVENTS = {"payment.completed", "subscription.active",
                "subscription.renewed"}
REVOKE_EVENTS = {"payment.refunded", "subscription.cancelled",
                 "subscription.expired"}


def payments_enabled(env=None):
    env = os.environ if env is None else env
    return env.get("PAYMENTS_ENABLED", "").strip().lower() in (
        "1", "true", "yes")


def webhook_secret(env=None):
    env = os.environ if env is None else env
    return env.get("PAYMENT_WEBHOOK_SECRET", "") or None


def verify_webhook_signature(raw_body, signature, secret):
    """Constant-time HMAC-SHA256 check over the raw request body."""
    if not secret or not signature or raw_body is None:
        return False
    expected = hmac.new(
        secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    provided = signature.strip().lower()
    if provided.startswith("sha256="):
        provided = provided[len("sha256="):]
    return hmac.compare_digest(expected, provided)


def plan_for_event(event_type, current_plan):
    """Map a verified provider event to the new plan, or None for no-op.

    Grandfathered users are never downgraded by a payment webhook.
    Unknown events are ignored, never guessed at.
    """
    if event_type in GRANT_EVENTS:
        return "pro"
    if event_type in REVOKE_EVENTS:
        if (current_plan or "").strip().lower() == "grandfathered":
            return None
        return "free"
    return None


class ProcessedEvents:
    """In-memory idempotency set for webhook event ids.

    The real integration persists this (DB table with a unique event-id
    column) so replays across restarts/instances dedupe too; the stub
    keeps the contract explicit and testable.
    """

    def __init__(self):
        self._seen = set()

    def claim(self, event_id):
        """True the first time an event id is seen, False on replay."""
        if not event_id or event_id in self._seen:
            return False
        self._seen.add(event_id)
        return True
