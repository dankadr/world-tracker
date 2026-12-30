# Grandfathering existing users (#316)

The `users` table had no `created_at`, so pre-paywall users could not
be told apart from new signups. This change adds the column and the
backfill tooling; it does **not** run any backfill and does not enable
the gate.

## What changed

- `backend/models.py`: `users.created_at` (nullable, Python-side
  default `now()` for new signups) and `users.grandfathered_at`
  marker. The lightweight auto-migrator adds them nullable with no
  server default, so **existing rows stay NULL** — NULL `created_at`
  is exactly the "pre-existing user" marker the backfill looks for.
- `backend/grandfather.py`: pure dry-run report + backfill planning,
  strict fail-closed validation, snapshot-bound plan digest.
- `backend/scripts/grandfather_existing_users.py`: dry-run by default;
  `--policy` and a timezone-aware `--cutoff` are always required.

## Policies (Dan decides)

| Policy | Effect on pre-existing effectively-free users | Apply status |
|---|---|---|
| `full` | `plan = grandfathered`, unlimited forever | Only apply path |
| `frozen` | stay `free`, `free_countries` = selection ∪ marked countries | **Hard-disabled, not ready** |

Frozen is planning/dry-run only. It is **not** ready to apply: the
stacked entitlement core does not enforce `grandfathered_at`, its
selection validator rejects selections over 5, and a frozen user
under 5 would still get spare auto-select slots. There is no env var
that enables frozen apply. Re-enabling requires a future reviewed
change integrating frozen semantics into the gate/core (fixed
selection under 5, >5 frozen selections accepted) with test coverage,
merged before any frozen apply is even considered.

Effective plan: an expired `pro` is effectively free (entitlement
semantics), so a pre-existing expired-pro user is eligible and `full`
overwrites `plan` to `grandfathered` (`plan_expires_at` stays, ignored
for grandfathered). Active `pro`/`grandfathered` and already-marked
users are never touched. No marks are deleted under either policy.

## Safety properties

- Strict taxonomy agreeing with gate PR #339: `nyc`/`usparks` marks
  count as `us`; `capitals`/`unesco`/`peaks` are exempt; region
  trackers must be known `VALID_COUNTRIES`; world/selection codes
  must be known canonical country codes (ISO alpha-2 + `xk`).
  Unknown codes, malformed falsy JSON (`{}`, `false`, `0`, `""`),
  unknown plans and orphan/duplicate visited rows refuse the whole
  run — nothing is silently treated as empty. When a new tracker or
  country launches, extend the taxonomy in `grandfather.py` and the
  gate together before running the script.
- The dry-run digest (snapshot v2) binds policy, cutoff, the
  normalized snapshot of every user (plan/expiry, `created_at`,
  marker, selection, marked countries), the aggregate report and the
  exact changes. A changed source cannot reuse a reviewed digest
  even if the planned output is identical.
- Full apply requires `--expected-digest` and
  `GRANDFATHER_APPLY_CONFIRMED=<same digest>`, locks rows
  `FOR UPDATE`, recomputes under lock and aborts on mismatch.
  `grandfathered_at` makes reruns idempotent.
- Report output is aggregate-only; no raw user data is printed.
- The two-session PostgreSQL race test runs only against a disposable
  isolated database via `TEST_DATABASE_URL` (database name must
  contain `test`); it creates/drops its own schema. Never point it
  at production.

## Rollout order (do not skip)

1. Merge entitlement core (#300/PR321) and this change, flag off.
   Verify `created_at`/`grandfathered_at` columns appear and new
   signups populate `created_at`.
2. Run the script **dry-run** against production, send Dan the report
   (user count, marked-country distribution, how many exceed 5,
   expired-pro count) and the plan digest.
3. Dan picks policy + cutoff. If `full`: run `--apply` with
   `--expected-digest` and `GRANDFATHER_APPLY_CONFIRMED=<digest>`.
   If `frozen`: stop — frozen apply is hard-disabled until the gate
   integration above lands and is reviewed.
4. Re-run dry-run to verify `planned_changes` 0 and spot-check a
   known existing user shows `grandfathered` on `GET /api/me`.
5. Ship selection UX (#302) + upgrade prompt (#311), payment provider
   (#314), gate enforcement (#309) — still flag off.
6. Only then set `PAYWALL_ENABLED=true`, for new users in effect
   (existing users are grandfathered by step 3).

## Decisions for Dan

- Full grandfather (unlimited forever) vs frozen at current countries
  (frozen needs the gate integration first)?
- Cutoff = backfill run date, or a launch date announced to users?
