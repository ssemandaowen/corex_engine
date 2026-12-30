# ACCOUNTING-A3 — PostgreSQL journal persistence adapter

**Status:** IMPLEMENTED; current code has incremental projection updates in the journal transaction plus full rebuild support. Focused unit/static tests pass; current real PostgreSQL re-verification remains pending. Migrations 037 and 038 are already applied to the normal `corex_engine` database; migration 039 is written but **not applied**.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A2.md`.
**Scope owner:** Owen Ssemanda. Sequence A1–A8 is owner-directed 2026-12-11.
**Branch / checkout:** `r2/runtime-correctness-and-security`. No branch switch, worktree creation, commit or push was performed during this review; all pre-existing dirty/untracked work was preserved.
**Change boundary:** No migration was applied and no accounting/user/account row was written during this review. Migration 037 was not edited. A new additive migration 039 was added for defense-in-depth only.

## 1. Problem

A1 and A2 provide immutable journal contracts and deterministic posting semantics, but no transactional persistence or replay-safe database enforcement. A3 persists the journal and rebuildable projections without embedding accounting logic in SQL.

## 2. A3 scope

- Add additive migration 037 after migration 036.
- Persist ledger books, ledger accounts/chart, journal headers, journal lines, idempotency/source identity, balance projections and projection versions.
- Enforce exact `NUMERIC(38,18)` money/quantity values.
- Enforce immutable posted journal history, immutable ledger-account economic identity after first use, and unique idempotency by ledger book, source system and source event identity.
- Use a PostgreSQL transaction with account/book serialization and atomic journal + lines + idempotency + outbox + incremental balance-projection update. Retain an explicit full projection rebuild from immutable history for recovery and verification.
- Implement an engine-side PostgreSQL repository adapter that satisfies the A2 posting port.
- Preserve reporting/functional currency and original currency/asset denomination.
- Add migration/static and repository unit/integration tests as the local environment permits.
- Reconcile A2 status and evidence in roadmap, decisions and known issues.

## 3. Non-goals

- No HTTP routes or Funds & Risk UI changes.
- No LIVE/PAPER fill ingestion (A4).
- No lots, settlement, valuation snapshots or margin implementation (A5/A6).
- No BACKTEST posting (A7).
- No legacy fill/order backfill or ambiguous account ownership inference.
- No legacy row backfill.
- No runtime restart.

## 4. Required invariants

- A BACKTEST book has no trading account ID and only a backtest run ID.
- LIVE/PAPER books require a `trading_account_id` and cannot use a backtest run ID.
- Posted journals and lines are append-only.
- Idempotency is book-scoped and replay-safe; a key or source event reused for different economic content is rejected.
- If idempotency key and source-event identity resolve to different persisted journals, posting rejects the ambiguous replay rather than selecting an arbitrary row.
- Journal and line data are exact decimal strings; no SQL FLOAT/DOUBLE or JavaScript Number arithmetic.
- A single transaction commits header, lines, idempotency record and transactional outbox event.
- Incremental projection update commits in the same transaction as the journal; full rebuild is a separate, explicit recovery operation and never changes immutable journal history.
- A ledger account's ID and book identity are immutable; after first use, its type/category/denomination/instrument/normal-side identity cannot be changed. Display name may be corrected.
- A line's currency/asset denomination must match the ledger account it names (adapter check plus migration 039 database guard).

## 5. Acceptance

- Migration is additive and independently reviewable.
- Static migration tests cover tables, constraints, indexes, uniqueness and immutability.
- Mocked repository tests cover write sequencing, identical replay, ambiguous replay, conflicting replay, book-scoped lookup, decimal mapping, cross-book accounts, missing accounts, denomination mismatch, serialization retry, outbox rollback and error classification.
- After the migrations are applied to a disposable test database, real PostgreSQL integration must verify NUMERIC precision, persisted replay, conflicting replay rejection, concurrent duplicate serialization, full rollback after outbox failure, posted journal/line immutability, used-account identity immutability, allowed display-name correction, projection rebuild, cross-book idempotency isolation and the migration-039 denomination guard.
- The pure accounting package remains free of PostgreSQL, SQL, Express, WebSocket, broker, environment and filesystem imports.
- Roadmap/status/task/known-issues records reflect actual evidence and do not claim unverified database behavior.

## 6. Implemented evidence

- Migrations: `db/migrations/037_accounting_journal_persistence.sql` (applied), `db/migrations/038_accounting_execution_inbox.sql` (applied), `db/migrations/039_accounting_line_denomination_guard.sql` (written, **not applied**).
- PostgreSQL adapter: `engine/adapters/accounting/postgres/` (`repository.js`, `mapping.js`, `errors.js`, `executionInboxRepository.js`).
- Execution adapter: `engine/adapters/accounting/execution/adapter.js` (A4 ingestion).
- Compatibility import: `engine/services/AccountingPostgresRepository.js` forwards to the adapter.
- Focused tests: `test/accounting/migration.test.js`, `test/accounting/postgres-repository.test.js`, `test/accounting/execution-adapter.test.js`, and environment-gated `test/accounting/postgres-integration.test.js`.
- A2 posting port uses explicit `(ledgerBookId, idempotencyKey)` lookup and canonical economic-content hashing.
- The adapter locks the persisted book row `FOR UPDATE`, asserts the journal's book identity matches the persisted book, rejects ambiguous key/source resolution, verifies every line's currency/asset against the persisted account, and inserts lines, header, idempotency and outbox in one transaction.
- Serialization failures (`40001`) and deadlocks (`40P01`) are retried up to three attempts; after rollback, a replay-constraint race is resolved on the outer connection and the original journal is returned only when the economic hash matches.
- Projection persistence is rebuildable cache only; no authoritative balance API or frontend exposure is included.
- The journal-posted transactional outbox is inserted atomically with the journal; dispatcher/retry delivery is deferred.

## 7. Verification (2026-12-12 review)

Commands actually run and results:

- `npx jest test/accounting --runInBand`
  - **3 suites passed, 2 skipped; 39 tests passed, 17 skipped, 56 total.**
  - The 2 skipped suites are the real-PostgreSQL suites (`postgres-integration.test.js`, `execution-integration.test.js`) because `COREX_ACCOUNTING_TEST_DATABASE_URL` was not set.
- `npm --prefix packages/corex-accounting test -- --runInBand`
  - **7 suites passed, 80 tests passed.**

Not run in this review:

- No disposable test database was created, migrated or dropped. Real PostgreSQL concurrency, transaction rollback and migration-039 behavior are **unverified in this review**.
- No production build, no migration against `corex_engine`, no engine restart, no commit, no push.

## 8. Known limitations / deferred work

- **Unverified real PostgreSQL behavior in this review:** exact NUMERIC round-trip, concurrent duplicate serialization, rollback after outbox failure, immutability triggers, projection rebuild and the migration-039 denomination guard must be re-run on a disposable database before claiming A3 fully re-verified.
- **Migration 039 is written but not applied.** It adds a `BEFORE INSERT` denomination guard on `accounting_journal_lines` (constraint name `accounting_journal_lines_denomination_check`, SQLSTATE `23514`) and a `(ledger_book_id, journal_id, line_index)` index. Apply through the normal `npm run db:migrate` only when authorized.
- **Projection path requires real-DB re-verification:** posting now applies `applyJournalToProjection()` and updates `accounting_balance_projections` inside the same book-locked transaction as the journal. `rebuildProjection()` remains available as a full-history recovery path. The new transaction path has unit/mock coverage, but current PostgreSQL integration was not re-run after the 2026-12-13 change.
- **Outbox delivery is deferred:** A3 guarantees atomic outbox insertion only; dispatch/retry is infrastructure follow-up.
- **Persistence stores POSTED journals only:** the `DRAFT`/`REJECTED` domain states are not persisted by A3. Reversals/adjustments are new POSTED journals.
- **LIVE/PAPER ingestion, lots/settlement, valuation/margin, BACKTEST posting and reconciliation** belong to A4–A8.

## 9. Review correction — 2026-12-12

The previous A3 closeout text claimed "the normal CoreX database was not migrated or modified." Current evidence contradicts that statement:

- `corex_engine` `schema_migrations` contains `037_accounting_journal_persistence` (applied 2026-12-12T05:04:24Z) and `038_accounting_execution_inbox` (applied 2026-12-12T12:13:00Z).
- All accounting tables (`ledger_books`, `ledger_accounts`, `accounting_journals`, `accounting_journal_lines`, `accounting_idempotency`, `accounting_outbox`, `accounting_balance_projections`, `accounting_execution_inbox`) contain **zero rows**, so no accounting data was written.
- Migration 037 was therefore **not rewritten**; the schema is corrected only through new additive migration 039.

Corrections made in this review:

1. Posting now loads and locks the real persisted book row and asserts the journal's book identity (user, trading account, mode, backtest run, reporting/functional currency) before any write.
2. Idempotency replay lookup joins the idempotency registry by `journal_id`; if the key and source event resolve to different journals, posting raises `IDEMPOTENCY_CONFLICT` instead of choosing an arbitrary row.
3. Conflicting content under the same key/source is detected by canonical economic-content hash; identical replay returns the original persisted journal.
4. All posting writes use the transaction connection. Serialization/deadlock errors retry (bounded); replay races are resolved only after rollback on the outer connection.
5. Missing account and cross-book account are now distinguished (`ACCOUNT_NOT_FOUND` vs `ACCOUNT_BOOK_MISMATCH`).
6. Persistence errors have precise, non-overlapping classifications (duplicate key vs duplicate source event vs FK vs check vs denomination vs immutability vs connection vs serialization vs deadlock vs transaction). `23503` is never mapped to an idempotency conflict.
7. `findByIdempotencyKey` rejects an empty book or key with `DATA_INVALID`; there is no global idempotency search.
8. `ensureBook` race handling recognizes translated duplicate errors as well as raw `23505`.
9. Migration 039 adds a database-level denomination guard and projection/replay index without touching existing data.
10. Focused mocked/static accounting tests increased from 16 to 39 passing; the real-PostgreSQL suite gained a direct-SQL denomination-rejection test (skipped without a database URL).

## 10. Current-checkout correction — 2026-12-13

- `engine/adapters/accounting/postgres/repository.js` now applies `applyJournalToProjection()` and writes the new projection row/version within the journal's existing PostgreSQL transaction. This removes the earlier documented gap where normal posting left the cached projection stale.
- `getBookSnapshot()` reads book identity, chart and projection for an owner-scoped trading account in one query. A4 uses this to build its account snapshot.
- Current focused verification on 2026-12-13: **23 suites / 318 tests PASS** across the Accounting package, broker-contract package, A4 execution/repository tests, account settings tests and Socket_X lifecycle test. These are not a substitute for PostgreSQL integration.
- `COREX_ACCOUNTING_TEST_DATABASE_URL` was not configured. No disposable DB was created, no migrations were applied, and no real PostgreSQL integration was run during the current-checkout verification. Migration 039 remains unapplied.
- Do not claim A3 database concurrency, projection-transaction or migration-039 behavior re-verified until the disposable PostgreSQL suite runs against migrations 001–039.

## 11. Handoff

**Owner / agent:** OpenAI (implementation) + review correction 2026-12-12.
**Date:** 2026-12-12.
**Last verified commit:** working tree on `r2/runtime-correctness-and-security`; pre-existing dirty/untracked work preserved.
**Verified in this review:** pure package 7 suites / 80 tests PASS; focused accounting 3 suites / 39 tests PASS (2 real-DB suites skipped).
**Not verified in this review:** any real PostgreSQL behavior, including migration 039. Historical claims of 8 real integration tests and 10 suites / 104 tests were not re-run.
**Next action:** create a disposable local PostgreSQL database when authorized, apply migrations 001–039 (excluding the manual `029_verify.sql` script), run `COREX_ACCOUNTING_TEST_DATABASE_URL=... npx jest test/accounting --runInBand`, then record the result here. Do not claim DB concurrency/transaction guarantees until that passes.
**May another agent continue:** YES, but A3 should be treated as "implemented, real-DB re-verification pending" rather than "closed".
