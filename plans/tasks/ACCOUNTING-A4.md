# ACCOUNTING-A4 — LIVE/PAPER execution ingestion

**Status:** IMPLEMENTED — PAPER ledger-authority blocker closed in code; acceptance remains blocked on current PostgreSQL re-verification, complete instrument metadata, real LIVE transport and broker reconciliation.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A2.md`, `plans/tasks/ACCOUNTING-A3.md`.  
**Sequence:** A4 only. A5 has not started.  
**Checkout:** `engine/s0-safety-net`; existing dirty and untracked work preserved.

## 1. Scope delivered

- Add migration 038 with a durable, account-scoped LIVE/PAPER execution inbox, source identity uniqueness, payload hash, retry metadata, processing leases and posted-journal reference.
- Enforce mode/source pairing, account-owner matching, immutable source evidence and consistency between POSTED status and its journal reference.
- Add an inbox repository with deterministic enqueue identity, replay conflict detection, bounded `FOR UPDATE SKIP LOCKED` claims, lease recovery, exponential retry and queue statistics.
- Add a provider-neutral execution accounting adapter. It normalizes fills, requires user/account/mode/source execution identity, resolves known FX/crypto instruments or requires explicit metadata, creates deterministic book/journal/idempotency/line IDs, and posts denomination-balanced trade journals.
- Create a PAPER opening balance only from the configured PAPER initial cash. LIVE ingestion never fabricates an opening balance.
- Remove the PAPER driver's competing in-memory cash, position, trade and P&L ledger. The driver now owns execution simulation/order metadata only and receives account state through the Accounting provider.
- Wire PAPER and MetaApi driver fill callbacks through `RuntimeBrokerFactory`; PAPER reports a fill as completed only after the journal and incremental balance projection commit. MetaApi fill callbacks retain durable inbox acknowledgement semantics.
- Start/stop the inbox worker from the engine composition root. Worker shutdown now waits for an in-flight drain.
- Make the MetaApi structural connector fail closed for order execution, liquidation and account snapshots. It no longer reports fabricated successful fills, empty positions or zero equity.
- Add a journal-derived account snapshot and initial-margin evaluation using exact decimal arithmetic. Price/FX observations are validated before use; missing/stale observations make valuation unavailable rather than zero.
- Finish PAPER risk integration: `CoreXPaperDriver.getMarginStatus()` now reads `marginLevel`/`usedMargin`/`equity` directly from the Accounting snapshot (no `(equity / usedMargin) * 100` Number math). `_settle()` execution price slippage/spread and commission (`qty * price * rate`) converted to Decimal arithmetic. `_processProtectionOrders()` trailing-stop math converted to Decimal arithmetic. `_checkMarginGuardrails` already overrides the BaseBroker Number-based version using snapshot `marginLevel` with Decimal.
- Legacy financial settings endpoints redirected: `GET/PATCH /api/settings/account/:mode` and `POST /api/settings/account/:mode/reset` in `settingsController.js` now read financial state (balance, equity, usedMargin, availableMargin, marginLevel) from the account-owned Accounting snapshot via `accountingExecutionService.getAccountSnapshot()`. Broker config fields (commission/slippage/leverage/marginCall/stopOut) remain in pgStore. Cash/initialCash are no longer written through these endpoints — Accounting is the sole financial authority.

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
- `engine/routes/settingsController.js` — legacy `GET/PATCH /account/:mode` and `POST /account/:mode/reset` now read financial state from account-owned Accounting snapshot; broker config fields (commission/slippage/leverage/marginCall/stopOut) remain in pgStore.
- `packages/corex-broker-contract/src/RuntimeBrokerFactory.js`
- `packages/corex-broker-contract/src/drivers/CoreXPaperDriver.js` — `getMarginStatus()` reads snapshot `marginLevel`/`usedMargin`/`equity`; `_settle()` execution price slippage/spread and commission use Decimal arithmetic; `_processProtectionOrders()` trailing-stop math uses Decimal arithmetic; `setCash`/`setInitialCash`/`resetAccount` return `false`.
- `packages/corex-broker-contract/src/drivers/MetaApiDriver.js`
- `packages/corex-broker-contract/src/connectors/MetaApiConnector.js`
- `test/accounting/execution-adapter.test.js`
- `test/accounting/execution-integration.test.js`
- `test/accounting/migration.test.js`
- `packages/corex-broker-contract/test/connectors.test.js`
- `packages/corex-broker-contract/test/modes.test.js`
- `test/paperRiskEquity.test.js` — updated with mock Accounting provider; verifies no immediate drawdown at entry, short-position PnL, and risk-guardrail blocks.
- `test/paperBroker.events.test.js` — updated to assert `setCash`/`setInitialCash`/`resetAccount` return `false` (Accounting owns financial state).

## 4. Verification

- Migration 038 was applied after migrations 001–038 to disposable local PostgreSQL 18.1 database `corex_accounting_a4_test_retry_20261212`; the A3 integration suite used `corex_accounting_a3_test_retry_20261212` with migrations 001–037. The manual `029_verify.sql` script was excluded. Both databases were dropped successfully after verification.
- Real PostgreSQL integration tests cover durable PAPER posting and acknowledgement, duplicate/replay conflict, recovery after journal commit but before inbox acknowledgement (without duplicate journals), concurrent disjoint claims, cross-user ownership rejection, immutable inbox evidence, retry metadata for unresolved instruments, LIVE posting without a fabricated opening balance, and account/mode isolation.
- Focused package/unit/broker verification: **12 suites / 160 tests PASS**. A4 real PostgreSQL integration: **8/8 PASS**. A3 real PostgreSQL integration: **8/8 PASS**. Combined: **14 suites / 176 tests PASS**. When the database URL is absent, the two integration suites intentionally skip; each was run separately against its correctly named disposable database.
- Historical evidence: the original A3/A4 PostgreSQL integration runs were reported as 8/8 PASS each against disposable PostgreSQL 18.1 databases. That evidence predates the 2026-12-13 incremental-projection and PAPER-ledger-removal changes and is not a re-verification of the current code.
- Current checkout verification (2026-12-13): **23 suites / 318 tests PASS** across `packages/corex-accounting/test`, `packages/corex-broker-contract/test`, `test/accounting/execution-adapter.test.js`, `test/accounting/postgres-repository.test.js`, `engine/test/settingsController.test.js` and `engine/test/serverSocketXLifecycle.test.js`. **Additional**: `test/paperRiskEquity.test.js` (3/3 PASS), `test/paperBroker.events.test.js` (4/4 PASS), `packages/corex-broker-contract/test` full suite (11 suites / 176 tests PASS), `packages/corex-accounting/test` full suite (8 suites / 90 tests PASS). Real PostgreSQL integration was not run because `COREX_ACCOUNTING_TEST_DATABASE_URL` is not configured.
- Migrations 037/038 are already applied to normal `corex_engine`; migration 039 remains written but not applied. No migration was applied during this work.
- No production build, engine restart, frontend source change, commit, staging or push was performed.

## 5. Acceptance blockers — do not silently waive

1. **No real LIVE broker transport:** MetaApiConnector is intentionally fail-closed. The LIVE ingestion contract is exercised using synthetic broker-originated fills against real PostgreSQL, not a vendor-confirmed execution event. A real MetaApi transport, broker account mapping, execution-ID semantics and live callback verification are still required.
2. **No broker reconciliation:** No real broker statement/position/cash/equity reconciliation has been performed. A4 is not production-ready for LIVE until this is verified.
3. **Price/FX observations are process-local:** current A4 snapshots use an in-memory cache populated by the market-data/valuation caller. The cache is intentionally not yet a durable valuation history; A6 must persist observations and support restart/replay.
4. **Instrument metadata coverage:** FX/crypto use known instrument metadata; unknown instruments (including symbols such as XAUUSD/equities) remain retryable until explicit validated metadata is supplied. No guessed contract size, precision or settlement currency is accepted.
5. **Current PostgreSQL acceptance is pending:** re-run A3/A4 integration against a correctly named disposable database after the incremental projection, PAPER authority and latest Socket_X-related changes. Do not use `corex_engine` for this verification.
6. **No real LIVE transport or reconciliation:** MetaApi remains fail-closed; real broker fills, statements, cash/position/equity observations and discrepancy handling are not verified.

A4 implementation is delivered, and the PAPER duplicate-ledger blocker is closed in the current code and unit tests. Its production acceptance remains BLOCKED by the evidence and integration gates above. A5 may proceed as the next sequenced implementation stage; LIVE must remain denied until broker conformance and reconciliation pass.

## 6. Safety boundary

- Migrations were applied to disposable A3/A4 integration databases during the original verification. **Correction (2026-12-12):** `corex_engine` currently has migrations 037 and 038 applied (all accounting tables empty); the earlier "remains untouched" statement no longer holds. See `plans/KNOWN_ISSUES.md` §58.
- No credentials or secret values were printed or written into accounting records.
- No dirty files were reset, cleaned, staged, committed or pushed.
- No `npm run build` was run.
