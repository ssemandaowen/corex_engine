# ACCOUNTING-A7 — BACKTEST adapter: isolated run-scoped books

**Status:** PARTIAL — production runner now posts run-scoped fills and includes a journal-derived final snapshot; PostgreSQL acceptance and authoritative performance-series migration remain open.  
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` (§1, §2, §3), `plans/tasks/ACCOUNTING-A1.md` through `plans/tasks/ACCOUNTING-A6.md`.  
**Sequence:** A7 depends on A6 (valuation/PnL/margin). A8 depends on A7.  
**Branch / checkout:** `r2/runtime-correctness-and-security`. Preserve all pre-existing dirty/untracked work. No commit, push, build or migration application.

## 1. Problem

BACKTEST currently has no accounting integration. Per the architecture contract, BACKTEST uses the same accounting domain rules with one isolated book per run, and a backtest must never mutate a LIVE or PAPER account book. There is no adapter translating BacktestDriver fills into accounting journal postings.

## 2. A7 scope (this task)

Implement once, in the engine/composition layer:

- **BACKTEST accounting adapter** — consumes BacktestDriver fill events, translates them into accounting fill events, routes them through `accountingExecutionService.handleFill()` (or the A4 inbox path) for durable posting into an isolated run-scoped book keyed by `backtest_run_id`.
- **Run-scoped book isolation** — each backtest run gets its own ledger book; no trading account ID; cannot post into LIVE or PAPER books.
- **Fill-to-journal mapping** — backtest fill (symbol, side, quantity, price, commission, timestamp) → accounting TRADE_FILL journal with denomination-balanced lines.
- **Snapshot read-back** — backtest results read equity, positions, PnL from the journal-derived projection, not from BacktestDriver's local state.
- **No competing implementation** — BacktestDriver's local cash/position/equity tracking is deprecated in favor of the accounting projection; no duplicate financial ledger.
- **Unit/integration tests** — isolated book creation, fill posting, projection read-back, cross-run isolation, no LIVE/PAPER mutation.

## 3. Non-goals (explicit)

- No changes to BacktestDriver's core simulation logic (fill prices, slippage, spread remain in SharedFillSim).
- No LIVE/PAPER accounting changes (A4 owns those).
- No broker reconciliation (A8).
- No HTTP routes or UI changes.
- No production build, no database writes, no runtime restart.

## 4. Required invariants

- A backtest book has `backtest_run_id` and no `trading_account_id`.
- Backtest journals cannot reference LIVE or PAPER trading accounts.
- Equity/PnL read from the accounting projection, not from driver-local state.
- Idempotent: same backtest run + same source fill = no duplicate journal.

## 5. Acceptance

- New adapter file under `engine/adapters/accounting/backtest/` or equivalent.
- Tests in `test/accounting/` or `packages/corex-backtest/test/` (package to be created or existing).
- All existing backtest tests continue to pass.
- Node `--check` passes on all new/modified files.
- Task record updated with evidence.

## 6. Files (tentative)

- `engine/adapters/accounting/backtest/adapter.js` (new)
- `test/accounting/backtest-adapter.test.js` (new)
- `plans/tasks/ACCOUNTING-A7.md` (this file, updated on completion)

## 7. Implementation verification — 2026-12-14

- Added `engine/adapters/accounting/backtest/adapter.js` with run-scoped normalization and no trading-account identity.
- Added BACKTEST mode support to the accounting execution normalizer and run-scoped ledger-book lookup.
- Added `findBookByBacktestRun`, `getBacktestSnapshot`, and journal-derived lot replay to the PostgreSQL repository surface; no migration or schema change was made.
- **SUPERSEDED BY SECTION 8:** production runner wiring, awaited strategy/protection fill posting and final journal snapshot read-back have since been added.
- Exposed `getBacktestSnapshot` through `accountingExecutionService`.

### Tests
- `test/accounting/backtest-adapter.test.js` — **1 suite / 3 tests PASS**.
- `test/accounting/backtest-broker-integration.test.js` — **1 suite / 1 test PASS**.
- Combined A7: **2 suites / 4 tests PASS**.
- Node syntax checks passed for adapter, repository composition, broker port and tests.

### Remaining verification — superseded by section 8
- The production composition and synthetic verification described below have since been updated. PostgreSQL-backed acceptance and replacing legacy driver-derived performance series with projection-derived metrics remain open.

## 8. Production runner integration and fill durability — source implementation — 2026-12-20

- `engine/services/backtestRunner.js` now constructs `createBacktestAccountingAdapter({ accounting: accountingExecutionService })` and injects it into the production `createEngineBrokerPort`.
- Every run initializes its own BACKTEST ledger book with `backtest_run_id`, `trading_account_id = NULL`, functional/reporting currency and an opening-balance journal. Repeated initialization reuses the same run book.
- BACKTEST fill events bypass the A4 execution inbox because migration 038 deliberately constrains that inbox to LIVE/PAPER account fills. BACKTEST fills post synchronously through the accounting journal repository into the run book; book/source-event idempotency prevents duplicate journals on replay.
- `corex-backtest` `ExecutionAdapter` now accepts an awaited `onFill` callback. It emits strategy entries, explicit exits, reversal closes and package-owned SL/TP/trailing protection exits. `BacktestDriver` exit records now include the exit commission. Fill IDs are deterministic per run (`backtestRunId:sequence`). A posting failure fails the simulation instead of silently completing a report with a missing journal.
- Before report commit, the broker port applies the final bar close as a BACKTEST mark, reads the run's journal-derived accounting snapshot, and attaches it as `report.accounting` and `report.metrics.accountingSnapshot`.
- **IMPORTANT REMAINING LIMITATION:** legacy `report.performance`, equity curve and per-bar simulation metrics are still produced by the package SimulationRunner/BacktestDriver path. The final journal snapshot is now persisted alongside them, but it does not yet replace the driver's full performance series. Do not claim the accounting projection is the sole authoritative source for all backtest performance metrics until that series is migrated.

### Focused verification
- Accounting adapter + BACKTEST adapter + broker integration: **3 suites / 20 tests PASS**.
- `corex-backtest` ExecutionAdapter + SimulationRunner: **2 suites / 15 tests PASS**.
- Runner identity, provider guard and cancellation: **3 suites / 10 tests PASS**.
- Combined: **8 suites / 45 tests PASS**.
- The integration tests cover run-book initialization, direct BACKTEST journal posting without the A4 inbox, strategy fills, protection exits, deterministic IDs, final mark and projection read-back. No PostgreSQL test database was used.

### Remaining acceptance
- Verify `findBookByBacktestRun`, run-scoped opening balance, fills, projection read-back and idempotent replay against disposable PostgreSQL using `COREX_ACCOUNTING_TEST_DATABASE_URL`.
- Add a multi-fill, multi-run PostgreSQL integration proving run A cannot read or mutate run B, PAPER or LIVE books.
- Replace legacy driver-derived final equity/PnL and equity-curve generation with the journal-derived projection and persisted valuation observations; this likely requires a per-bar projection/valuation event strategy rather than only a final snapshot.
- No migration, normal database write, production backtest, build, commit or push was performed in this implementation pass.
