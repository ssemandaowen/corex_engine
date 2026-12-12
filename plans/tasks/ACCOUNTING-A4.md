# ACCOUNTING-A4 — LIVE/PAPER execution ingestion

**Status:** IMPLEMENTED — ACCEPTANCE BLOCKED by the explicitly recorded live-transport and PAPER-ledger-authority gaps below.  
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A2.md`, `plans/tasks/ACCOUNTING-A3.md`.  
**Sequence:** A4 only. A5 has not started.  
**Checkout:** `engine/s0-safety-net`; existing dirty and untracked work preserved.

## 1. Scope delivered

- Add migration 038 with a durable, account-scoped LIVE/PAPER execution inbox, source identity uniqueness, payload hash, retry metadata, processing leases and posted-journal reference.
- Enforce mode/source pairing, account-owner matching, immutable source evidence and consistency between POSTED status and its journal reference.
- Add an inbox repository with deterministic enqueue identity, replay conflict detection, bounded `FOR UPDATE SKIP LOCKED` claims, lease recovery, exponential retry and queue statistics.
- Add a provider-neutral execution accounting adapter. It normalizes fills, requires user/account/mode/source execution identity, resolves known FX/crypto instruments or requires explicit metadata, creates deterministic book/journal/idempotency/line IDs, and posts denomination-balanced trade journals.
- Create a PAPER opening balance only from the configured PAPER initial cash. LIVE ingestion never fabricates an opening balance.
- Wire PAPER and MetaApi driver fill callbacks through `RuntimeBrokerFactory`; PAPER waits for durable inbox acknowledgement before changing its local runtime state. MetaApi fill callbacks require a stable broker execution ID and await durable acknowledgement before updating cached broker state.
- Start/stop the inbox worker from the engine composition root. Worker shutdown now waits for an in-flight drain.
- Make the MetaApi structural connector fail closed for order execution, liquidation and account snapshots. It no longer reports fabricated successful fills, empty positions or zero equity.

## 2. Posting and recovery invariants

- A fill is first durably enqueued. The callback acknowledges durable receipt, not successful journal posting; the inbox remains PENDING/FAILED until journal insertion succeeds and is acknowledged POSTED.
- Re-delivery of the same source fill resolves to the same inbox row. Payload comparison excludes local receipt/fallback timestamps but retains source and economic fields; changed fill content under the same source identity is rejected.
- A worker claims rows transactionally with `LIMIT ... FOR UPDATE SKIP LOCKED`; expired PROCESSING leases return to retryable work. Failures retain source evidence and receive bounded exponential backoff.
- Journal posting uses A3's atomic journal/lines/idempotency/outbox transaction. A retry after a committed journal but before inbox acknowledgement resolves through A3 replay and can safely mark the inbox POSTED.
- Every journal line receives a deterministic ID. Multi-currency lines balance independently by denomination.
- Account ownership is checked against `trading_accounts` by the database trigger; source evidence and its identity cannot be updated after enqueue.
- No broker credentials are stored in the inbox or journal.

## 3. Files

- `db/migrations/038_accounting_execution_inbox.sql`
- `engine/adapters/accounting/postgres/executionInboxRepository.js`
- `engine/adapters/accounting/execution/adapter.js`
- `engine/adapters/accounting/postgres/repository.js` — race-safe book ensure configuration check.
- `engine/services/accountingExecutionService.js`
- `engine/server.js`
- `engine/core/runtime/RuntimeLifecycle.js`
- `packages/corex-broker-contract/src/RuntimeBrokerFactory.js`
- `packages/corex-broker-contract/src/drivers/CoreXPaperDriver.js`
- `packages/corex-broker-contract/src/drivers/MetaApiDriver.js`
- `packages/corex-broker-contract/src/connectors/MetaApiConnector.js`
- `test/accounting/execution-adapter.test.js`
- `test/accounting/execution-integration.test.js`
- `test/accounting/migration.test.js`
- `packages/corex-broker-contract/test/connectors.test.js`
- `packages/corex-broker-contract/test/modes.test.js`

## 4. Verification

- Migration 038 was applied after migrations 001–038 to disposable local PostgreSQL 18.1 database `corex_accounting_a4_test_retry_20261212`; the A3 integration suite used `corex_accounting_a3_test_retry_20261212` with migrations 001–037. The manual `029_verify.sql` script was excluded. Both databases were dropped successfully after verification.
- Real PostgreSQL integration tests cover durable PAPER posting and acknowledgement, duplicate/replay conflict, recovery after journal commit but before inbox acknowledgement (without duplicate journals), concurrent disjoint claims, cross-user ownership rejection, immutable inbox evidence, retry metadata for unresolved instruments, LIVE posting without a fabricated opening balance, and account/mode isolation.
- Focused package/unit/broker verification: **12 suites / 160 tests PASS**. A4 real PostgreSQL integration: **8/8 PASS**. A3 real PostgreSQL integration: **8/8 PASS**. Combined: **14 suites / 176 tests PASS**. When the database URL is absent, the two integration suites intentionally skip; each was run separately against its correctly named disposable database.
- The integration suite ran against PostgreSQL 18.1. No normal CoreX database migration or data write was performed.
- No production build, engine restart, frontend change, commit, staging or push was performed.

## 5. Acceptance blockers — do not silently waive

1. **No real LIVE broker transport:** MetaApiConnector is intentionally fail-closed. The LIVE ingestion contract is exercised using synthetic broker-originated fills against real PostgreSQL, not a vendor-confirmed execution event. A real MetaApi transport, broker account mapping, execution-ID semantics and live callback verification are still required.
2. **No broker reconciliation:** No real broker statement/position/cash/equity reconciliation has been performed. A4 is not production-ready for LIVE until this is verified.
3. **PAPER ledger is not yet the sole financial authority:** CoreXPaperDriver still maintains its legacy in-memory cash/position state. It waits until the fill is durably enqueued before mutating that state, while journal posting can remain pending/retryable. The worker does not yet rebuild or drive the PAPER runtime's state from posted journal/projection events. This remains a competing runtime projection and must be reconciled before the architecture's PAPER source-of-truth requirement can be claimed as satisfied.
4. **Instrument metadata coverage:** FX/crypto use known instrument metadata; unknown instruments (including symbols such as XAUUSD/equities) remain retryable until explicit validated metadata is supplied. No guessed contract size, precision or settlement currency is accepted.

A4 implementation is therefore recorded as delivered, but its acceptance gate remains BLOCKED. Do not start A5 or claim accounting production readiness until these blockers are addressed and verified.

## 6. Safety boundary

- Migrations were applied only to disposable A3/A4 integration databases; both were dropped after verification and confirmed absent. The normal `corex_engine` database remains untouched.
- No credentials or secret values were printed or written into accounting records.
- No dirty files were reset, cleaned, staged, committed or pushed.
- No `npm run build` was run.
