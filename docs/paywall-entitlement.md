# Paywall entitlement (core)

Rule (2026-12-30): free users may mark areas in only **5 chosen
countries**; marking in more requires payment.

This PR is the entitlement/gating core only. It does **not** charge anyone,
does not integrate a payment provider, and does not change behaviour:
enforcement stays behind `PAYWALL_ENABLED` (default off).

## Plans

| Plan | Marking |
|---|---|
| `free` | Up to 5 chosen countries (`users.free_countries`) |
| `pro` | Unlimited until `users.plan_expires_at` (null = no expiry) |
| `grandfathered` | Unlimited; for users who predate the paywall |

Removing marks and reading data are never gated. An expired `pro` plan
degrades to `free`; existing marks stay visible.

## Where the logic lives

- `backend/entitlement.py` — pure server logic (source of truth).
- `src/utils/entitlement.js` — client mirror for pre-checks/prompts.
- `GET /api/me` returns an `entitlement` block (plan, limit, selected
  countries, remaining slots, `paywall_enabled`).

When a free user with a spare slot marks in a new country, the decision is
`slot_available` with `auto_select`/`autoSelect` true: the caller persists
that country into the selection. A 6th country returns
`country_limit_reached`.

## Rollout order (do not skip)

1. Merge this core (flag off, no behaviour change).
2. Grandfather existing users — `users` has no `created_at`, so existing
   users must be backfilled to `grandfathered` (or the chosen policy)
   **before** the flag is enabled, or they would default to `free`.
3. Ship the 5-country selection UX and upgrade prompt.
4. Integrate a payment provider (research/stub first; secrets via env only).
5. Enable server + client enforcement (`PAYWALL_ENABLED=true`) for new
   users, with HTTP 402 `country_limit_reached` on blocked adds.

## Open product decisions

- Does "5 countries" mean 5 of the 20 sub-trackers in `VALID_COUNTRIES`
  (including `nyc`, `usparks`, `capitals`, `unesco`), world-map countries,
  or both?
- Anonymous (localStorage-only) users: same limit, or unlimited until login?
- Can a free user swap a chosen country, and how often?
- Price, and one-time unlock vs subscription?
- Grandfather policy: unlimited forever vs frozen at current countries?
