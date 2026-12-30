# Grandfathering existing users (#316)

The `users` table had no `created_at`, so pre-paywall users could not
be told apart from new signups. This change adds the column and the
backfill tooling; it does **not** run any backfill and does not enable
the gate.

## What changed

- `backend/models.py`: `users.created_at` (nullable, Python-side
  default `now()` for new signups). The lightweight auto-migrator adds
  it nullable with no server default, so **existing rows stay NULL** —
  NULL is exactly the "pre-existing user" marker the backfill looks
  for.
- `backend/grandfather.py`: pure dry-run report + backfill planning
  for two policies.
- `backend/scripts/grandfather_existing_users.py`: dry-run by default;
  `--policy` and timezone-aware `--cutoff` are always required. Dry run prints a plan digest; `--apply` requires `--expected-digest` and `GRANDFATHER_APPLY_CONFIRMED=<digest>`, locks rows FOR UPDATE, recomputes and aborts on mismatch. `grandfathered_at` marker makes reruns idempotent; frozen = free+marker, fixed selection even if <5, apply blocked until gate frozen integration confirmed (`GRANDFATHER_FROZEN_GATE_READY=yes`). Decrypted marks validated canonical/fail-closed, aggregate report only.

## Policies (Dan decides)

| Policy | Effect on pre-existing free users |
|---|---|
| `full` (default in script) | `plan = grandfathered`, unlimited forever |
| `frozen` | stay `free`, `free_countries` = countries already marked (even if >5; those stay markable, new countries gated) |

Users already `pro`/`grandfathered` are never touched. No marks are
deleted under either policy; over-limit data stays visible.

## Rollout order (do not skip)

1. Merge entitlement core (#300/PR321) and this change, flag off.
   Verify `created_at` column appears and new signups populate it.
2. Run the script **dry-run** against production, send Dan the report
   (user count, marked-country distribution, how many exceed 5).
3. Dan picks policy + cutoff (backfill run date vs announced launch
   date). Run `--apply` with the confirmation env var.
4. Re-run dry-run to verify: `planned_changes` 0 (`full`) and spot-check
   a known existing user shows `grandfathered` on `GET /api/me`.
5. Ship selection UX (#302) + upgrade prompt (#311), payment provider
   (#314), gate enforcement (#309) — still flag off.
6. Only then set `PAYWALL_ENABLED=true`, for new users in effect
   (existing users are grandfathered/frozen by step 3).

## Decisions for Dan

- Full grandfather (unlimited forever) vs frozen at current countries?
- Cutoff = backfill run date, or a launch date announced to users?
