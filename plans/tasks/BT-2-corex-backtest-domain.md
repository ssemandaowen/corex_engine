# BT-2 — corex-backtest domain implementation

- **Status:** DONE — merged PR #97 as `79ac9ed2636df84bbd8f6aeafdb81c6271b74781`
- **Owner:** ChatGPT (delegated review/approval/merge authority recorded in `plans/ROADMAP.md` on 2026-12-24)
- **Branch:** `bt2/domain-implementation-20261225`
- **Worktree:** `C:\Users\SBUM\Desktop\corex-bt2-20261225`
- **Base:** `origin/main` at `4753b00474141d1bc9815260d3129573be6ce25f` (BT-1 merge)
- **Dependencies:** BT-0c DONE; BT-0R DONE; BT-1 DONE (PR #96)
- **Next unblocked workstream:** BT-4 correctness/reliability fixes (BT-0R and BT-2 dependencies satisfied). BT-3 remains blocked by STAGE-4 and Owen approval.

## Objective

Implement the concrete backtest-domain runner and analytics behind the BT-1 public contracts. Establish deterministic parity against BT-0c while applying the already-approved BT-0R profit-factor contract.

## Approved boundary

All changes stay inside `packages/corex-backtest`, its package tests, and the roadmap/task evidence.

The package remains pure domain code. It must not import or own:
- Express routes/controllers, authentication or API orchestration.
- PostgreSQL, SQL repositories, migrations or transaction boundaries.
- Filesystem/report/CSV persistence, upload or dataset registration/storage lifecycle.
- Durable queues, workers, scheduling or worker supervision.
- Broker/provider SDKs, network connections, credentials or application event buses.
- Frontend/UI serialization or engine internals.

The engine remains responsible for resolving/compiling strategies, supplying data and execution adapters, progress delivery, cancellation source, and report/artifact persistence. No engine consumer imports or cutover in BT-2; that is BT-3.

## BT-2 scope

1. Implement `SimulationRunner extends BacktestRunner` using the BT-1 injected ports.
2. Implement a pure in-memory `ArrayBarSource` for deterministic tests/reference use; it performs no I/O.
3. Implement simulation orchestration:
   - stable chronological bar ordering;
   - broker/execution mark update before intra-bar protections and strategy evaluation;
   - signal normalization and execution;
   - opposite-side auto-close and deferred same-bar flip through `consumeDeferredSignal`;
   - per-signal and global stop-loss/take-profit plus trailing-stop behavior;
   - strategy execution quota, batch yielding, cancellation and progress;
   - strategy/execution lifecycle cleanup on success, failure and cancellation.
4. Implement pure backtest analytics/report assembly behind the existing report envelope.
5. Preserve existing report fields and calculations except for the already-approved BT-0R profit-factor correction.
6. Add deterministic tests for the BT-0c synthetic EURUSD 1m run and focused simulation/analytics edge cases.

## Contract and behavior decisions

- Continue using the BT-1 request, StrategyPort, ExecutionPort, BarSource, ExecutionFactory, Clock and ProgressSink contracts. Execution `onBar` is awaited because the existing BacktestDriver exposes it as async.
- `ArrayBarSource` is an in-memory reference source only; provider/dataset-backed BarSource adapters remain engine-owned for BT-3.
- The package sorts bars stably by timestamp and preserves the legacy inclusive date-range and tail-N points selection semantics.
- Preserve legacy simulation ordering: execution mark update; intra-bar protections; synchronous strategy decision; signal execution; deferred flip.
- Preserve legacy protection priority: absolute per-signal SL, absolute per-signal TP, global SL%, global TP%, trailing stop. Preserve existing long/short high/low trigger rules.
- Preserve legacy strategy quota defaults (100 ms per bar, 5 consecutive slow-bar strikes) and batch size (500 bars). These are existing operational defaults, not new financial defaults.
- Preserve legacy analytics defaults: rolling window 20 and periods-per-year 252. Do not introduce a new calendar model in BT-2.
- Use the injected Clock for report metadata, progress timestamps and strategy timing. Use the first bar timestamp for the initial equity-curve point, matching BT-0c; no `Date.now()` inside the package.
- Use the execution port's closed-trade list and supplement metrics. The package computes profit factor from trade profits and ignores any broker-provided PF field.
- Profit-factor contract (BT-0R): gross profit / gross loss when gross loss > 0; no losses or no trades = null; losses with no profit = 0; finite numbers or null only.
- BT-0c's all-winning golden output records `profitFactor: 0`; BT-2's only approved stable-output difference is `profitFactor: null`. All other stable projected fields, trades and equity-curve points must match.
- The package returns full trade data when `includeTrades` is true. UI truncation, CSV generation, report persistence and download URLs remain engine-owned.

## Non-goals

- No edits to `engine/backtestManager.js`, `BacktestDriver`, `utils/analytics.js`, `utils/metrics.js` or other legacy consumers.
- No engine adapter or route changes, report persistence, CSV writing, DB access, migration, job queue, frontend or deployment work.
- No changes to fill pricing, commission, spread, slippage, order sizing or broker/accounting semantics.
- No new calendars/periods-per-year model, no MTM redesign, no performance benchmark and no resource/RSS claims.
- No LIVE execution or real-money order.

## Acceptance criteria

- [x] `SimulationRunner` implements the BT-1 abstract contract and validates all run inputs/ports.
- [x] `ArrayBarSource` is deterministic, in-memory only, range-aware and does not mutate source bars.
- [x] Simulation order, signal normalization, flip handling and SL/TP/trailing protections match the legacy pipeline.
- [x] Cancellation, batch yielding, progress, strategy quota and cleanup behavior have focused regression tests.
- [x] Analytics reproduces the existing report envelope, stable fields, equity curve and trade rows.
- [x] Profit factor satisfies BT-0R for no trades, all wins, all losses and mixed trades; no Infinity/NaN leaks.
- [x] BT-0c golden run is reproduced twice deterministically. Only the approved PF difference (0 → null) is allowed.
- [x] Package source remains free of engine, broker, market-data, database, filesystem, worker, Express, provider and frontend imports.
- [x] Package-config and root-config Jest tests pass; all changed JavaScript passes `node --check`; `git diff --check` passes.
- [x] BT-2 scope and verification evidence were included in the implementation PR; roadmap/task/handoff were closed to DONE immediately after merge.

## Verification results — 2026-12-25

- Package-config Jest: `node ../corex/node_modules/jest/bin/jest.js --runInBand --config packages/corex-backtest/package.json --modulePaths=../corex/node_modules` — **9 suites / 60 tests passed**.
- Root-config Jest selection for all nine `packages/corex-backtest/test` suites — **9 suites / 60 tests passed**.
- GitHub clean-install/full Jest workflow on PR #97 — **112 suites / 1,153 tests passed**; PR #97 squash-merged as `79ac9ed2636df84bbd8f6aeafdb81c6271b74781`.
- The BT-0c synthetic EURUSD 1m fixture ran twice through independent ArrayBarSource/SimulationRunner instances. Stable projected metadata, performance fields, six trade rows and seven equity points matched the golden fixture exactly; the only financial difference is the approved `profitFactor: 0 → null`. The engine-owned `meta.csvUrl` is intentionally excluded because BT-2 cannot own report persistence or API URLs.
- Focused coverage includes stable ordering, points/date range selection, no source mutation, per-signal/global SL/TP, trailing stop, side reversal, deferred signal, bar quota, progress, cancellation between bars and after a 500-bar yield, lifecycle hooks and cleanup failure precedence.
- `node --check` passed for all 12 changed package source/test JavaScript files.
- `git diff --check` passed.
- No database/provider/build/full-engine tests were run. No engine consumer or cutover was added.

## Handoff

### Handoff — 2026-12-25
Owner / agent: ChatGPT
Status: DONE — PR #97 squash-merged as `79ac9ed2636df84bbd8f6aeafdb81c6271b74781`.
Branch: `bt2/domain-implementation-20261225`
Worktree: `C:\\Users\\SBUM\\Desktop\\corex-bt2-20261225`
Base: `4753b00474141d1bc9815260d3129573be6ce25f` (BT-1 merge)
Implementation commit: `359b4ecc3ef86d54681f33aa8bddba70e946e8cf`
PR: [#97 — feat(backtest): implement pure simulation and analytics](https://github.com/ssemandaowen/corex_engine/pull/97)
Files changed: `packages/corex-backtest/src/{BarSource,ArrayBarSource,SimulationRunner,analytics}.js`; package root exports/README/contracts; six package test files; this task, roadmap, and handoff.
Completed: ArrayBarSource, deterministic SimulationRunner, pure analytics and BT-0R profit-factor behavior implemented. BT-0c stable projection and repeat-run parity pass. Legacy engine files remain untouched.
Commands and test results: package Jest 9 suites / 60 tests passed; root Jest selection 9 suites / 60 tests passed; 12 `node --check` checks passed; `git diff --check` passed.
Unverified items / limitations: no engine adapter integration, report persistence, CSV URL, real provider data or end-to-end engine run; BT-3 owns those and remains gated by STAGE-4 and Owen approval.
Decisions needed: none within the approved BT-2 scope.
Blockers: none.
Exact next action: start BT-4 in a separate task/worktree; re-verify only findings still confirmed against the merged implementation baseline. Skip BT-3 until STAGE-4 is confirmed and Owen approves the dataset contract/cutover.
May another agent continue? YES — BT-2 is complete; follow `plans/ROADMAP.md` and start BT-4 in a separate worktree. BT-3 remains blocked by STAGE-4 confirmation and Owen approval.
