"""Payment provider stub (#314): HARD-DISABLED, research only.

No provider account, no live keys, no charges, and no entitlement
mutation. The billing endpoints in main.py return 503 in every
environment: no env var (PAYMENTS_ENABLED, PAYMENT_WEBHOOK_SECRET,
PAYMENT_PRICE_ID, ...) can activate them. Activation requires a
separate, reviewed provider integration PR approved by Dan; flipping
configuration alone must never be enough.

What remains here is the pure, testable contract that integration will
build on:

- ``plan_for_event``: grant/revoke mapping. Grandfathered users are
  preserved through BOTH grant and revoke events (a grant must not
  move them to "pro", or a later refund would drop them to "free").
- ``validate_event``: strict schema for the generic event shape.
  Malformed events (bool user id, array/unhashable id or type, ...)
  are rejected, never guessed at.

Deliberately NOT implemented here, because a stub version would be
unsafe to ship: signature verification (provider-specific scheme and
freshness window), idempotency (needs a durable, provider-scoped
unique event-id store committed atomically with the entitlement
change — an in-memory set loses replays across restarts/workers and
a claim-before-commit loses retries), and customer/subscription/
product binding (the event's user reference must be authoritative,
not caller-supplied). See docs/payment-provider-research.md.
"""

GRANT_EVENTS = {"payment.completed", "subscription.active",
                "subscription.renewed"}
REVOKE_EVENTS = {"payment.refunded", "subscription.cancelled",
                 "subscription.expired"}

# The one and only billing state this stub supports. There is no env
# override; removing this requires the reviewed integration PR.
BILLING_HARD_DISABLED_DETAIL = {
    "code": "payments_hard_disabled",
    "message": "Payments are hard-disabled pending a reviewed "
               "provider integration.",
}


def plan_for_event(event_type, current_plan):
    """Map a verified provider event to the new plan, or None for no-op.

    Grandfathered users keep their plan through grant AND revoke
    events. Unknown or malformed event types are ignored, never
    guessed at.
    """
    if isinstance(current_plan, str) and \
            current_plan.strip().lower() == "grandfathered":
        return None
    if not isinstance(event_type, str):
        return None
    if event_type in GRANT_EVENTS:
        return "pro"
    if event_type in REVOKE_EVENTS:
        return "free"
    return None


def validate_event(event):
    """Strictly validate the generic webhook event shape.

    Returns a normalized {"id", "type", "user_id"} dict, or None if
    the event is malformed in any way. Extra fields are dropped.
    Note bool is a subclass of int in Python, so True/False user ids
    are rejected explicitly.
    """
    if not isinstance(event, dict):
        return None
    event_id = event.get("id")
    event_type = event.get("type")
    user_id = event.get("user_id")
    if not isinstance(event_id, str) or not event_id.strip():
        return None
    if not isinstance(event_type, str) or not event_type.strip():
        return None
    if isinstance(user_id, bool) or not isinstance(user_id, int):
        return None
    if user_id <= 0:
        return None
    return {"id": event_id, "type": event_type, "user_id": user_id}
