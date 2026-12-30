# MIG-01 — Atomic migration runner and explicit migration discovery

**Status:** IN VERIFICATION — runner-owned atomic transaction, lock-before-ledger-check and explicit migration discovery implemented; mocked tests and offline migration inventory pass. Disposable-PostgreSQL concurrency/rollback verification pending.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-17

## Confirmed defects

1. `applyMigrations()` wraps every SQL file in `db.withTransaction()`, but many migration files contain their own top-level `BEGIN;` / `COMMIT;`. An inner COMMIT ends the runner's transaction before the `schema_migrations` ledger insert, so schema changes can commit without their ledger row.
2. The runner includes every `.sql` file, including `029_verify.sql`, which is a manual verification script and must not be auto-applied.
3. The migration existence check currently occurs outside the transaction, so two app instances can both observe a migration as pending and race to apply it.

## Implementation scope

- Add a focused SQL statement tokenizer that recognizes transaction-control statements only at top level, respecting single/double-quoted strings, line/block comments and PostgreSQL dollar-quoted blocks.
- Strip only top-level `BEGIN`, `COMMIT`, `END` and `ROLLBACK` control statements from migration bodies; preserve other SQL statements and their semicolons.
- Wrap the normalized SQL and `schema_migrations` ledger insert in one runner-owned transaction.
- Serialize migration runners using a transaction-scoped PostgreSQL advisory lock; perform the migration-exists check after acquiring the lock.
- Explicitly discover numeric/timestamp-prefixed migration filenames and exclude `*_verify.sql` and non-migration files.
- Add mocked regression tests for tokenizer edge cases, file discovery, transaction/ledger ordering, already-applied migrations and lock-before-check behavior.

## Non-goals / safety gates

- Do not edit historical migration SQL files in this slice.
- Do not run `db:migrate`, apply migrations 042/043, mutate any database, or bootstrap any user.
- Do not change migration contents, schema, or data backfills.
- Do not assume a migration can be safely retried if it has non-transactional operations; inventory and reject those before application.
- Real PostgreSQL rollback and concurrent-runner tests remain required before the runner can be used in a deployment.

## Acceptance

- Every discovered migration has a stable filename/version and manual verification SQL is excluded.
- Top-level transaction controls cannot prematurely commit the runner transaction.
- SQL inside strings, quoted identifiers, comments and dollar-quoted procedural blocks remains unchanged.
- The ledger insert is in the same transaction as the migration SQL.
- Concurrent runner processes serialize and re-check the ledger after locking.
- Mocked tests pass; a disposable PostgreSQL test is prepared but not executed unless a safe test DB URL is explicitly verified.

## Current evidence — 2026-12-20

- `db/test/migrationRunner.test.js`: **1 suite / 9 tests PASS**. Covers migration filename discovery, manual verify exclusion, top-level transaction-control stripping, string/dollar-quote/comment preservation, unsupported non-transactional SQL rejection, lock-before-ledger-check ordering, same-transaction ledger insert and already-applied skip.
- Offline normalization of all current migration files: **46 migration files / 244 SQL statements** parsed; every normalized file remained non-empty; `029_verify.sql` excluded. No database connection or migration execution occurred.
- `node --check db/migrate.js` and `node --check db/migrationSql.js` PASS.
- Real PostgreSQL atomic rollback and two-runner contention are not yet verified. The implementation remains IN VERIFICATION, not deployment-ready.
