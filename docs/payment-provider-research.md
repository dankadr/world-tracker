# Payment provider research (#314)

Status: research + stub only. No provider account, no live keys, no real
charges. Dan decides provider, price, and one-time vs subscription
before anything is activated. Fees/availability below were checked
2026-12-16..21 against provider pages via the comparisons cited at the
end — re-verify on the provider's own pricing page before signing up,
they change often.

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

## Stub (this PR)

`backend/payment_stub.py` + two flag-off endpoints in `backend/main.py`:

- `POST /api/billing/checkout` — authenticated; returns 503
  `payments_not_configured` until `PAYMENTS_ENABLED=true` **and** a
  provider is wired. Never creates a real checkout in the stub.
- `POST /api/billing/webhook` — 503 until `PAYMENT_WEBHOOK_SECRET` is
  set; then verifies an HMAC-SHA256 signature over the raw body
  (constant-time compare), dedupes by event id (idempotency), and maps
  verified events to entitlement changes only:
  `payment.completed`/`subscription.active` → `plan=pro`,
  `payment.refunded`/`subscription.cancelled` → `plan=free`
  (grandfathered users are never downgraded by a webhook).
- Env names only in `.env.example` (`PAYMENTS_ENABLED`,
  `PAYMENT_PROVIDER`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_PRICE_ID`) —
  never values in the repo.

Provider-specific signature schemes (Paddle/Polar headers and payload
shapes) replace the generic HMAC check when Dan picks one; the
grant/revoke + idempotency core stays.

## Decisions for Dan

1. Provider: Paddle (recommended) vs Polar vs other?
2. Price, and one-time unlock vs subscription?
3. Refund policy window to configure at the provider?

## Sources (checked 2026-12-16..21)

- https://founderpayouts.com/country/israel/
- https://promptworkhq.com/blog/merchant-of-record-pricing-december-2026-paddle-polar-creem-dodo-stripe-lemon-squeezy/
- https://founderpayouts.com/guides/lemon-squeezy-alternatives/
- https://www.creem.io/blog/paddle-vs-lemon-squeezy-vs-polar
