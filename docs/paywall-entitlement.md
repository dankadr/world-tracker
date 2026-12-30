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

## Gate enforcement (#309)

Server enforcement lives in `backend/main.py` (`_enforce_paywall_gate`)
on top of `evaluate_country_additions` in `backend/entitlement.py`, and
only runs when `PAYWALL_ENABLED` is on — flag off is byte-for-byte the
old behaviour (no extra DB query).

- Adding a genuinely new mark outside a free user's 5 chosen countries
  returns HTTP 402 with detail
  `{code: "paywall_country_limit", blocked_country_id,
  selected_countries, free_country_limit, remaining_slots}`.
- Gated paths: `PUT/PATCH /api/visited/{country_id}`,
  `PUT/PATCH /api/visited-world`, `POST /api/batch`
  (`region_toggle` / `world_toggle` adds). Removing marks, re-adding an
  existing mark, reading, and wishlist changes are never gated.
- Bulk `PUT` (guest-login sync / import) is all-or-nothing: any blocked
  new country rejects the write and existing data is untouched.
  Re-PUTting an over-limit imported set unchanged is allowed — that
  data stays visible/read-only, never deleted.
- Batch is per-action: a blocked action returns
  `{ok: false, status: 402, error: {...}}` and the other actions apply.
  Gate state evolves within the batch, so it cannot smuggle a 6th
  country; auto-selected countries persist to `users.free_countries`.
- Canonical tracker→country mapping (`TRACKER_COUNTRY_MAP`): a
  city/region tracker inside one country shares that country's slot —
  `nyc` and `usparks` count as `us`, and `telaviv` counts as `il`, the
  same slots as the corresponding world-map countries. Every tracker in
  `src/config/countries.json` declares `paywallCountryId` (`null` only
  for a cross-country collection); backend and frontend registry-parity
  tests fail if a future city tracker (e.g. Paris → `fr`) is added
  without updating both maps. Only genuinely cross-country trackers
  (`unesco`, `peaks`, `capitals`) are exempt.
- Concurrency: gated writes lock the user row (`SELECT ... FOR UPDATE`
  via `_lock_paywall_user`) before reading visited marks, and hold the
  lock until commit, so two concurrent adds cannot both claim the last
  free slot or decide on stale marks. Batch takes the same lock before
  pre-fetching marks. Any future selection-write endpoint must take
  the same lock before writing `users.free_countries`.
- A blocked bulk evaluation persists nothing, so the 402 detail's
  `selected_countries`/`remaining_slots` are the authoritative
  persisted selection; countries the rejected write would have
  auto-selected are reported separately as `would_auto_select`.
- Flag off, the PUT endpoints skip the gate's decrypt/diff of the
  prior list entirely — no new work versus pre-paywall behaviour.
- Client mirror: `evaluateCountryAdditions` / `isPaywallLimitError` in
  `src/utils/entitlement.js` for pre-checks and optimistic-toggle
  rollback on 402; the upgrade prompt itself is #311 and hook wiring
  follows the selection UX (#302), since entitlement state is not yet
  loaded client-side.
