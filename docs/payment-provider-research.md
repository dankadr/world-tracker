# Payment provider research (#314)

Status: research + HARD-DISABLED stub only. No provider account, no
live keys, no real charges, no entitlement mutation, and no env var
can activate billing (see Stub below). Dan decides provider, price,
and one-time vs subscription before anything is activated; no signup
or provider selection without Dan. Paddle/Polar fees and the Lemon
Squeezy wind-down below were re-verified 2026-12-30 against the
providers' own pages (primary sources at the end); the remaining rows
come from the secondary comparisons cited there. Re-verify everything
on the provider's own pages before signing up — fees, eligibility
and terms change often.

Eligibility/tax qualification: "Israel seller: yes" below means only
that secondary comparisons list Israel as supported/payout-eligible;
it is NOT a verified approval for this seller. Merchant-of-record
handling covers buyer-side VAT/sales tax, but it does not settle the
seller's own Israeli obligations (income tax, VAT status/reporting on
payouts, business registration) — confirm eligibility in writing
with the provider and Israeli tax treatment with an accountant
before signup.

## Constraints

- Seller is Israel-based, solo dev; app is Vercel + FastAPI + Neon,
  Google sign-in. Product is a small digital unlock (mark in >5
  countries), likely low price and low volume at first.
- We want entitlement granted/revoked only from verified webhooks,
  idempotently, with secrets in env vars only.

## Comparison

| Provider | Israel seller? | Fee per sale | VAT/sales tax | Notes |
|---|---|---|---|---|
| Stripe | **No** — Israel is not on Stripe's global availability list (checked 2026-12-16) | n/a | n/a | Ruled out as direct processor. Stripe Managed Payments also only covers 37 business locations, not Israel. |
| Paddle | Yes (not on unsupported list) | 5% + $0.50, no monthly fee, no international-card surcharge listed | Merchant of record: Paddle handles VAT/sales tax | Mature MoR for software; monthly payouts (sent 2nd–15th, $100 minimum), wire/Payoneer. Bespoke pricing for products under $10 — ask. |
| Polar | Yes (Israel on payout list, via Stripe Connect Express) | Starter 5% + $0.50 **+1.5% non-US cards**; Pro $20/mo → 3.8% + $0.40 | Merchant of record | Developer-friendly, good webhooks/API. Non-US card surcharge hurts if buyers are mostly outside the US. Payout fees passed through. |
| Creem | Yes (listed) | 3.9% + $0.40, no international surcharge listed | Merchant of record | Cheapest headline; newer/smaller, payout fee 7 EUR/USD or 1% (higher). Verify longevity/support before depending on it. |
| Dodo Payments | Yes (listed) | 4% + $0.40 US cards, +1.5% international, +0.5% subscriptions | Merchant of record | Mid-pack; surcharges stack for non-US subscription buyers. |
| Lemon Squeezy | **Closed to new sellers** 2026-11-16; stops processing 2027-03-31 | was 5% + $0.50 + surcharges | was MoR | Ruled out — do not build on it. |
| Ko-fi / Gumroad | Yes | Gumroad 10% + $0.50; Ko-fi donation-style | Gumroad is MoR; Ko-fi weaker | Simplest, already linked for donations, but entitlement webhooks are weaker and Gumroad's cut is double the MoRs above. Fine for donations, poor fit for an unlock. |

Fee maths at a $10 one-time unlock, non-US card: Paddle $0.50+$0.50 =
$1.00 (net $9.00); Polar Starter 6.5%+$0.50 = $1.15 (net $8.85);
Creem $0.39+$0.40 = $0.79 before payout fee; Gumroad $1.00+$0.50 =
$1.50. At $5, fixed fees dominate everywhere — price at/above ~$10 or
accept ~15–20% fees. (Illustrative; tax-inclusive pricing changes the
base the % applies to.)

## Recommendation

**Paddle first** for the unlock: merchant of record (no VAT registration
burden across buyer countries), flat 5% + $0.50 with no non-US card
surcharge, no monthly fee at low volume, established webhook/refund/
chargeback handling, one-time and subscription both supported.
**Polar** is the close second if Dan prefers its developer experience
and expects mostly US buyers (or volume justifying the $20/mo Pro tier,
break-even vs Starter around ~$1.4k/mo). Creem is cheapest but newest;
revisit once it has a longer track record. Stripe direct and Lemon
Squeezy are out for an Israel-based seller today.

## Stub (this PR): hard-disabled

`backend/payment_stub.py` + two inert endpoints in `backend/main.py`:

- `POST /api/billing/checkout` (authenticated) and
  `POST /api/billing/webhook` (no DB dependency, body never read)
  return 503 `payments_hard_disabled` in **every** environment.
  Setting `PAYMENTS_ENABLED`, `PAYMENT_WEBHOOK_SECRET`,
  `PAYMENT_PRICE_ID`, `PAYMENT_PROVIDER` or `PAYWALL_ENABLED` changes
  nothing; there are deliberately no payment env vars in
  `.env.example`. No DB writes are possible from these endpoints.
- Pure contract kept for the future integration:
  `plan_for_event` grant/revoke mapping with grandfathered users
  preserved through BOTH grant and revoke events, and
  `validate_event` strict schema (rejects bool user ids,
  array/unhashable id/type, non-positive ids).

Activation requires a separate, reviewed provider integration PR
approved by Dan, which must add, at minimum:

1. Provider-specific webhook signature scheme + freshness/replay
   window (not a generic HMAC).
2. Durable, provider-scoped idempotency: unique event-id store
   committed atomically in the same transaction as the entitlement
   change, so restarts/multi-worker replays dedupe, transient commit
   failures stay retryable, and a stale grant arriving after a
   refund cannot re-grant.
3. Authoritative binding of the event to customer/subscription/
   product and to the local user (never a caller-supplied user id),
   with strict payload schema and controlled 4xx on malformed input.
4. Verified provider/price configuration and the entitlement feature
   flag checked together; grandfathered preservation regression
   tests (grant then refund) kept green.

## Decisions for Dan

1. Provider: Paddle (recommended) vs Polar vs other?
2. Price, and one-time unlock vs subscription?
3. Refund policy window to configure at the provider?

## Sources

Primary (provider's own pages, re-verified 2026-12-30):

- Paddle pricing (5% + 50c pay-as-you-go, bespoke under $10):
  https://www.paddle.com/pricing
- Polar pricing/fees (Starter 5% + 50c, Pro $20/mo 3.8% + 40c,
  +1.5% non-US cards, payout fees passed through):
  https://polar.sh/resources/pricing
  https://polar.sh/docs/merchant-of-record/fees
- Lemon Squeezy wind-down (new sign-ups closed 2026-11-16,
  processing stops 2027-03-31, no extension):
  https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy
  https://docs.lemonsqueezy.com/migration

Secondary comparisons (checked 2026-12-16..21; Israel-eligibility and
the Creem/Dodo/Gumroad/Stripe rows rest on these, not on primary
verification):

- https://founderpayouts.com/country/israel/
- https://promptworkhq.com/blog/merchant-of-record-pricing-december-2026-paddle-polar-creem-dodo-stripe-lemon-squeezy/
- https://founderpayouts.com/guides/lemon-squeezy-alternatives/
- https://www.creem.io/blog/paddle-vs-lemon-squeezy-vs-polar
