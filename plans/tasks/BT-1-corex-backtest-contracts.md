# BT-1 — corex-backtest package contracts and skeleton

- **Status:** DONE — PR #96 merged as `4753b00474141d1bc9815260d3129573be6ce25f`
- **Owner:** ChatGPT (delegated review/approval/merge authority recorded in `plans/ROADMAP.md` on 2026-12-24)
- **Branch:** `bt1/package-contracts-20261225`
- **Worktree:** `C:\Users\SBUM\Desktop\corex-bt1-20261225`
- **Base:** `origin/main` at `a5c57e16b3c0c2c2afce6320a55bcb24c4244e6f` (PAPER-01 merge)
- **Dependencies:** BT-0R DONE; PAPER-01 DONE (PR #95)
- **Next dependency:** BT-2 domain implementation

## Objective

Create the public contract and minimal package skeleton for `packages/corex-backtest`. Define the injected ports and dependency direction that BT-2 will implement. Keep the package independently testable and free of application infrastructure.

## Approved boundary

The package owns backtest-domain contracts and, in later BT-2 work, simulation and analytics logic.

The package must not own or import:
- Express routes/controllers, authentication or API orchestration.
- PostgreSQL, SQL repositories, migrations or transaction boundaries.
- Upload, dataset registration/storage lifecycle, filesystem artifacts or report persistence.
- Durable job queues, worker processes, worker supervision or scheduling.
- Broker SDKs, provider SDKs, network connections, credentials or application event buses.
- Frontend code or UI serialization adapters.
- Engine internals or private files from other CoreX packages.

The engine supplies the package's collaborators through explicit ports. The engine remains responsible for compiling/resolving the strategy instance, data access, execution adapter construction, progress delivery, cancellation source and persistence.

## BT-1 scope

1. Create `packages/corex-backtest` with CommonJS package metadata and a deliberate root public entry point.
2. Define the request, bar, report-envelope and progress-event contracts.
3. Define injected ports:
   - `BarSource.loadBars({ symbol, timeframe, range, signal })`
   - `ExecutionFactory.create({ request, signal })`
   - `Clock.now()`
   - optional `ProgressSink.publish(event)`
4. Define the strategy boundary (`onBar`, with optional lifecycle/deferred-signal methods) and execution boundary (`onBar`, `execute`, `getPerformanceMetrics`, `getAccount`, `destroy`).
5. Provide explicit validation and typed contract errors; do not silently coerce or invent missing values.
6. Add package-level tests for public exports, request/bar/port validation, error behavior and dependency isolation.
7. Document the public contract and the BT-1/BT-2/BT-3 phase boundary.

## Non-goals

- No simulation loop, BarSource implementation, analytics calculations, broker implementation or report persistence.
- No cutover from `engine/backtestManager.js`; no engine consumer imports this package in BT-1.
- No changes to profit-factor or other financial semantics. BT-0R remains authoritative: gross profit / gross loss; no losses or no trades = null; losses with no profit = 0; JSON values are finite numbers or null.
- No frontend, database, migration, worker, filesystem, benchmark or performance work.
- No new runtime dependency and no root package-manager/workspace redesign.

## Contract decisions for BT-1

- The package is CommonJS and has no runtime dependencies.
- A run request carries a caller-supplied stable `runId`, canonical symbol, timeframe, explicit points/date range, positive finite initial capital, and optional execution/risk/resource settings. The package does not generate IDs or read wall-clock time.
- A strategy instance is injected; the package does not compile or load user strategy source.
- A fresh execution instance is created per run through `ExecutionFactory`; the package never imports `BacktestDriver` or `corex-broker-contract`.
- `Clock` is injected so BT-2 can keep time-dependent report metadata deterministic.
- `BarSource` returns normalized OHLCV bars; BT-2 owns validation/ordering behavior at the simulation boundary.
- Progress is an optional injected sink. The package does not publish directly to WebSocket/event-bus infrastructure.
- The package returns a report to its caller. Report persistence and CSV/artifact lifecycle remain engine-owned.
- BT-1 exports an abstract `BacktestRunner` contract, not a working simulation. BT-2 supplies the concrete `SimulationRunner`.

## Acceptance criteria

- [x] Package exists at `packages/corex-backtest` with `package.json`, `index.js`, source contracts, package instructions and README.
- [x] Root public API explicitly exports only the intended contract types, validators and typed error.
- [x] Injected port contracts are documented and validated; no direct imports of engine, broker, market-data, database, filesystem, worker, Express or frontend modules.
- [x] Request validation rejects missing/invalid run identity, symbol/timeframe, range, capital and optional setting values.
- [x] Bar validation rejects non-finite or internally inconsistent OHLCV values without mutating input.
- [x] Strategy, execution and port validators reject incomplete implementations with stable error codes.
- [x] Abstract runner fails explicitly with `BACKTEST_RUNNER_NOT_IMPLEMENTED`; no simulation behavior is added.
- [x] Package tests pass independently and through the root Jest discovery configuration: 4 suites / 31 tests in each invocation.
- [x] Root alias/Jest mapping exposes `corex-backtest` without adding a runtime dependency.
- [x] `node --check` passed for all package JavaScript files; `git diff --check` passed; package manifests parse and the dependency-boundary test passes.
- [x] Roadmap row and handoff are included in BT-1 PR #96 before merge.

## Verification

- Package-config command: `node ../corex/node_modules/jest/bin/jest.js --runInBand --config packages/corex-backtest/package.json --modulePaths=../corex/node_modules` — **4 suites / 31 tests passed**.
- Root-config command: `node ../corex/node_modules/jest/bin/jest.js --runInBand --runTestsByPath packages/corex-backtest/test/publicApi.test.js packages/corex-backtest/test/contracts.test.js packages/corex-backtest/test/BacktestRunner.test.js packages/corex-backtest/test/dependencyBoundary.test.js --modulePaths=../corex/node_modules` — **4 suites / 31 tests passed**.
- `node --check` passed for all package source and test JavaScript files; `git diff --check` passed.
- Root and package `package.json` files parsed successfully. The root Jest alias resolved `require("corex-backtest")`; a direct module-alias target check also passed.
- Dependency-boundary test confirms no runtime dependencies and no forbidden infrastructure/package imports in `src/`.
- No dependencies were installed. Jest was reused read-only from the sibling `corex` checkout. No database or engine integration tests were run because BT-1 contains no DB or engine behavior.

## Handoff

### Handoff — 2026-12-25
Owner / agent: ChatGPT
Status: DONE
Branch: `bt1/package-contracts-20261225`
Last verified commit: `1108710f85fb6dd5c1002b48cd534d0d42a2c0f6` (PR #96 head); squash merge: `4753b00474141d1bc9815260d3129573be6ce25f`
PR: [#96 — feat(backtest): add pure corex-backtest contracts](https://github.com/ssemandaowen/corex_engine/pull/96)
Files changed: `package.json`; `packages/corex-backtest/` (package manifest, README, AGENTS, root entry, contracts, abstract runner, four tests); `plans/ROADMAP.md`; `plans/context-handoff-summary.md`; `plans/tasks/BT-1-corex-backtest-contracts.md`.
Completed: BT-1 public contract and package skeleton implemented and merged in PR #96. No simulation, analytics or engine consumer added. PAPER-01 and BT-0 prerequisites are merged. GitHub clean-install/full Jest workflow passed.
Commands and test results: package-config and root-config Jest runs each passed 4 suites / 31 tests; all package JS files passed `node --check`; manifests parsed; root alias check and `git diff --check` passed.
Unverified items / limitations: no full repository suite was run locally, but GitHub clean-install/full Jest passed. BT-2 implements the concrete SimulationRunner behind this contract. No engine integration or real market data was exercised in BT-1.
Decisions needed: none within the approved task scope.
Blockers: none.
Exact next action: none for BT-1. BT-2 is now the active workstream in `plans/tasks/BT-2-corex-backtest-domain.md`.
May another agent continue? YES — use this task file and the recorded BT-1 worktree/branch.
