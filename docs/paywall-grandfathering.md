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
- `backend/scripts/grandfather_existing_users.py`: dry-run only;
  `--policy` and a timezone-aware `--cutoff` are always required.
  `--apply` always refuses before any DB connection.

## Policies (Dan decides)

| Policy | Effect on pre-existing effectively-free users | Apply status |
|---|---|---|
| `full` | `plan = grandfathered`, unlimited forever | **Hard-disabled** |
| `frozen` | stay `free`, `free_countries` = selection ∪ marked countries | **Hard-disabled, not ready** |

**All apply is hard-disabled; this change is planning-only.** Row
locks (`SELECT ... FOR UPDATE`) on scanned rows cannot stop
concurrent INSERTs — a new user or a new visited row — escaping the
reviewed snapshot, and there is no enforced signup/mark/entitlement
writer quiescence, table/predicate lock, or shared writer protocol
yet. No env var, digest, or flag enables apply. Re-enabling requires
a future reviewed change with an independently approved maintenance
/ writer protocol and real isolated concurrency tests (actual script
and handler races, including concurrent inserts). Frozen is
additionally not ready: the entitlement core does not enforce
`grandfathered_at`, its selection validator rejects selections over
5, and a frozen user under 5 would still get spare auto-select
slots, so frozen also needs integrated gate semantics (fixed
selection under 5, >5 frozen selections accepted) with test
coverage before any frozen apply is even considered.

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
  run — nothing is silently treated as empty. Region marks must be
  exact feature IDs of their own tracker, loaded from the canonical
  repo data (`src/config/countries.json` geoFile mapping plus the
  unesco/peaks list files under `src/data/`): a bogus or
  cross-tracker ID refuses the whole run instead of falsely marking
  a country, and a missing/unparseable taxonomy file fails closed.
  When a new tracker or country launches, extend the taxonomy in
  `grandfather.py` and the gate together before running the script.
- The dry-run digest (snapshot v2) binds policy, cutoff, the
  normalized snapshot of every user (plan/expiry, `created_at`,
  marker, selection, marked countries), the aggregate report and the
  exact changes. A changed source cannot reuse a reviewed digest
  even if the planned output is identical.
- There is no apply path in the script (no write/commit code);
  `--apply` refuses before any DB connection for both policies.
  `grandfathered_at` makes planned reruns idempotent once a future
  reviewed apply protocol exists.
- Report output is aggregate-only; no raw user data is printed.
- The two-session PostgreSQL lock/digest test runs only against a
  disposable isolated database via `TEST_DATABASE_URL` (database
  name must contain `test`); it creates/drops its own schema. Never
  point it at production. It proves scanned-row locks block a
  concurrent update and the digest detects changes — it does not
  prove writer quiescence against concurrent inserts, hence the
  hard-disabled apply.

## Rollout order (do not skip)

1. Merge entitlement core (#300/PR321) and this change, flag off.
   Verify `created_at`/`grandfathered_at` columns appear and new
   signups populate `created_at`.
2. Run the script **dry-run** against production, send Dan the report
   (user count, marked-country distribution, how many exceed 5,
   expired-pro count) and the plan digest.
3. Dan picks policy + cutoff. Then stop: apply is hard-disabled
   until the approved writer-quiescence protocol + real isolated
   concurrency tests land in a reviewed change (frozen additionally
   needs the gate integration above). Do not improvise an apply.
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
