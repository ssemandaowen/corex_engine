# ACCOUNTING-A3 — PostgreSQL journal persistence adapter

**Status:** COMPLETE — migration 037 executed successfully on an isolated PostgreSQL test database; real persistence, replay, concurrency, rollback, immutability, book isolation and projection rebuild verified.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A2.md`.
**Scope owner:** Owen Ssemanda. Sequence A1–A8 is owner-directed 2026-12-11.
**Branch / checkout:** `engine/s0-safety-net` (existing dirty checkout; all pre-existing work preserved).
**Change boundary:** Migration 037 was applied only to the disposable database `corex_accounting_a3_test_20261212`; no migration was applied to the normal CoreX database and no existing user/account rows were changed.

## 1. Problem

A1 and A2 provide immutable journal contracts and deterministic posting semantics, but no transactional persistence or replay-safe database enforcement. A3 persists the journal and rebuildable projections without embedding accounting logic in SQL.

## 2. A3 scope

- Add additive migration 037 after migration 036.
- Persist ledger books, ledger accounts/chart, journal headers, journal lines, idempotency/source identity, balance projections and projection versions.
- Enforce exact `NUMERIC(38,18)` money/quantity values.
- Enforce immutable posted journal history, immutable ledger-account economic identity after first use, and unique idempotency by ledger book, source system and source event identity.
- Use a PostgreSQL transaction with account/book serialization and atomic journal + lines + idempotency + outbox commit; balance projections are rebuilt separately from immutable history.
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
- No migration to the normal CoreX/shared/production database and no legacy row backfill.
- No runtime restart.

## 4. Required invariants

- A BACKTEST book has no trading account ID and only a backtest run ID.
- LIVE/PAPER books require a `trading_account_id` and cannot use a backtest run ID.
- Posted journals and lines are append-only.
- Idempotency reuse is replay-safe and conflict-safe.
- Journal and line data are exact decimal strings; no SQL FLOAT/DOUBLE or JavaScript Number arithmetic.
- A single transaction commits header, lines, idempotency record and transactional outbox event.
- Projection rebuild is a separate, explicit operation and does not change immutable journal history.
- If idempotency key and source-event identity resolve to different persisted journals, posting rejects the ambiguous replay rather than selecting an arbitrary row.
- A ledger account's ID and book identity are immutable; after first use, its type/category/denomination/instrument/normal-side identity cannot be changed. Display name may be corrected.

## 5. Acceptance

- Migration is additive and independently reviewable.
- Static migration tests cover tables, constraints, indexes, uniqueness and immutability.
- Mocked repository tests cover write sequencing, identical replay, ambiguous replay, error propagation, book-scoped lookup and decimal mapping.
- After migration 037 is applied to the disposable test database, real PostgreSQL integration tests verify NUMERIC precision, persisted replay, conflicting replay rejection, concurrent duplicate serialization, full rollback after outbox failure, posted journal/line immutability, used-account identity immutability, allowed display-name correction, projection rebuild, and cross-book idempotency isolation.
- The complete accounting test set passes: 10 suites / 104 tests, including the real PostgreSQL integration suite.
- Migration 037 is proven against the isolated test database only; the normal CoreX database remains untouched.
- Roadmap/status/task/known-issues records reflect actual evidence.

## 6. Implemented evidence

- Migration draft: `db/migrations/037_accounting_journal_persistence.sql`.
- PostgreSQL adapter: `engine/adapters/accounting/postgres/` (`repository.js`, `mapping.js`, `errors.js`).
- Compatibility import: `engine/services/AccountingPostgresRepository.js` forwards to the adapter.
- Focused tests: `test/accounting/migration.test.js`, `test/accounting/postgres-repository.test.js`, and `test/accounting/postgres-integration.test.js` (environment-gated against `COREX_ACCOUNTING_TEST_DATABASE_URL`).
- A2 posting port now uses explicit `(ledgerBookId, idempotencyKey)` lookup and canonical economic-content hashing. The PostgreSQL adapter locks persisted ledger accounts and verifies each journal line's currency/asset denomination against the stored account before inserting any lines.
- The pure accounting package remains free of PostgreSQL, SQL, Express, WebSocket, broker, environment and filesystem imports.
- Projection persistence is rebuildable cache only; no authoritative balance API or frontend exposure is included.
- The journal-posted transactional outbox is included in the migration and insert transaction; dispatcher/retry delivery is deferred.

## 7. Verification

**COMPLETE**

- Disposable database: `corex_accounting_a3_test_20261212` on local PostgreSQL 18.1; dropped after verification and confirmed absent.
- Applied SQL migrations 001–037 plus the two later SQL migrations in filename order; excluded the manual `029_verify.sql` data-verification script. All migrations completed successfully.
- Real PostgreSQL integration: 8 tests PASS, covering exact NUMERIC persistence, replay/conflict behavior, concurrent duplicate serialization, rollback of all posting rows after outbox failure, immutable posted history and used-account identity, projection rebuild, and cross-book isolation.
- Static/mocked A3 tests: 16 tests PASS.
- A2 pure package tests: 80 tests PASS.
- Combined accounting verification: 10 suites / 104 tests PASS.
- No production build, normal database migration, normal database row write, engine restart, commit, or push was performed.

Known phase boundaries (not A3 blockers):
- Posting does not rebuild projections in the journal transaction; projection refresh is explicit through `rebuildProjection()`.
- Outbox dispatcher/retry delivery is deferred; A3 guarantees atomic outbox insertion only.
- LIVE/PAPER event adapters, lots/settlement, valuation/margin, BACKTEST posting and reconciliation belong to A4–A8.

## 8. Handoff

**Owner / agent:** OpenAI
**Date:** 2026-12-12
**Last verified commit:** working tree on `engine/s0-safety-net`; existing dirty/untracked work preserved
**Verified:** PostgreSQL 18.1 migration execution and eight integration scenarios on the disposable database; 10 suites / 104 accounting tests PASS.
**Not in A3 scope:** A4–A8 adapters and accounting capabilities listed above.
**May another agent continue:** YES — A3 is closed; proceed to A4 under the approved architecture.
