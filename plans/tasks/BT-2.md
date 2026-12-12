# BT-2 — Engine adapters and backtest cutover

Status: IMPLEMENTATION COMPLETE — live integration verification pending. Production cutover and post-cutover correction completed 2026-11-29. `packages/corex-backtest` is the single backtesting domain authority; the engine composition root, worker and routes use it, and the legacy `BacktestManager` and duplicate adapters are deleted. See “Production cutover complete — 2026-11-29” and “Post-cutover correction — final acceptance evidence (2026-11-29)” at the end of this file.
Owner: ChatGPT

Keep PostgreSQL, queue/worker/supervisor, Multer, storage, routes, auth, user scoping, migrations and WebSocket relay in `engine/`. Add engine-owned DatasetPort/StrategyPort/ReportPort/ProgressPort adapters. Reduce `backtestRun.js` to an adapter. Thin authenticated routes call package use-cases. Delete `backtestManager.js` only after full golden parity and caller audit. Do not widen strategy VM/require allow-lists.

## Initial engine adapter slice — 2026-11-24

Created engine-owned adapters under `engine/adapters/backtest/`:

- `LegacyStrategyAdapter.js`: maps CoreX Strategy.onBar output to the package intent contract and preserves the deferred same-bar EXIT-then-ENTER flip order.
- `LegacyExecutionAdapter.js`: wraps the existing BacktestDriver and moves legacy SL/TP/trailing checks into the engine broker adapter. It preserves same-side suppression, opposite-side close-before-open, and legacy protection priority.
- `test/backtest-engine-adapters.test.js`: 10 tests PASS, covering normalization, flips, protection priority, global stop fallback, same-bar trailing behavior, side changes, SIM-08 characterization and per-run cleanup.
- `test/backtest-adapter-parity.test.js`: synthetic zero-cost expected-trade-path fixture PASS. This is a package-runner behavior fixture, **not yet a differential comparison against `BacktestManager._runSimulation`**; do not describe it as legacy parity.
- Combined focused result: 2 suites / 11 tests PASS, exit 0.
- At the initial adapter-slice checkpoint, the strategy test used a controlled Strategy-shaped fixture. This limitation was subsequently addressed by the real differential suite documented below; full lifecycle parity beyond the covered bar/flip/protection cases remains to be expanded.

Important compatibility choices:
- Legacy protection order is per-signal SL, per-signal TP, global SL%, global TP%, then trailing stop. Trailing high/low water marks update before protection evaluation, so a stop can trigger on the same bar that establishes the new extreme.
- The Strategy adapter deliberately does not call `_syncPositionSnapshot()` on every bar: legacy BacktestManager only initializes the snapshot in `_attachRuntime()`, whereas live MarketFeed synchronizes it on each feed. Changing that now would invalidate legacy parity.
- The adapter does not expose `destroy()` on the Strategy wrapper because package cleanup would invoke Strategy.destroy()/onStop(), which legacy BacktestManager does not invoke.
- The adapter currently characterizes SIM-08 rather than correcting it: BacktestDriver deletes the full position for a partial EXIT while recording the requested quantity. Owen confirmed partial exits are not required for the initial backtesting baseline; full exits are the supported baseline. Do not advertise partial exits as supported, but this is not a cutover blocker.
- The execution adapter computes its own mark-to-market equity from initial capital, closed net trade PnL, open-position unrealized PnL and entry commission. Do not use BacktestDriver.getEquity() as the package equity source without resolving its cash/unrealized accounting semantics.


## Real legacy differential and dataset adapter — 2026-11-24

Created:
- `test/backtest-legacy-differential.test.js`: compares the actual `BacktestManager._runSimulation` with `SimulationRunner`, using real subclasses of the production CoreX `Strategy` class.
- `engine/adapters/backtest/LegacyDatasetAdapter.js`: user-scoped upload resolution by dataset ID, mandatory SHA-256 digest matching, canonical-path containment under the managed uploads root, on-disk content-hash verification, CSV/gzip streaming through package `BarSource`, and AbortSignal propagation.

Real differential cases:
- Long/short closed-trade path — PASS.
- Absolute SL-before-TP protection priority — PASS.
- Deferred same-bar EXIT-then-ENTER reversal — PASS.
- Open position remains open and package mark-to-market equity is 10,020 from 10,000 initial capital — PASS.

Dataset adapter cases:
- User-scoped identity resolution, digest verification and streamed CSV chunks — PASS.
- Gzip stream and compressed-file digest verification — PASS.
- Digest mismatch and path traversal/out-of-root rejection — PASS.
- Missing user identity rejection — PASS.

Combined focused verification:
`node node_modules/jest/bin/jest.js --runInBand --forceExit test/backtest-dataset-adapter.test.js test/backtest-legacy-differential.test.js test/backtest-engine-adapters.test.js test/backtest-adapter-parity.test.js`
**4 suites / 19 tests PASS, exit 0.**

Qualification: the legacy `_runSimulation` return contract exposes closed trades, not a per-bar equity series. The open-position test verifies the package's mark-to-market calculation and that it does not invent a closed trade; it does not claim a directly comparable legacy equity-series parity. `BacktestDriver.getEquity()` remains unsuitable as an oracle because its cash/notional accounting differs. This discrepancy remains a cutover review item.

Jest reports open asynchronous handles when run without `--forceExit`; the combined focused run used `--forceExit` and exited 0. Handle ownership/cleanup is still unresolved and must not be represented as a clean Jest lifecycle.

Implemented next: `engine/adapters/backtest/LegacyReportAdapter.js` writes report JSON and full trade CSV atomically, persists the report row only after artifacts are written, propagates DB failures, removes artifacts on failed commit, enforces authenticated user scope, and returns artifact metadata with a SHA-256 report hash and opaque storage keys rather than absolute filesystem paths. Five focused tests pass. Combined BT-2 focused verification now passes **5 suites / 24 tests**, and the independent `packages/corex-backtest` suite passes **11 suites / 47 tests**. Both commands exited 0; root integration tests still require `--forceExit` because imported engine modules leave asynchronous handles open. The report adapter is not yet composed into `runBacktest`.

Still outstanding for package cutover: runtime provider resolver/adapter consuming the newly persisted account settings, complete strategy/broker/report/progress/event port composition, worker use-case wiring, route/API compatibility tests, and package-runner cancellation. Partial exits are outside the accepted full-exit baseline and are not a cutover gate. Legacy-path cancellation was repaired in this stage: `BacktestManager` now carries the job AbortSignal and abort predicate into simulation config and checks both at batch boundaries. The package runner is still not wired to the active worker.

### Integration stop-check (2026-11-24)

A direct worker cutover is **not safe yet**, based on the current call chain:
- `BacktestManager.run()` attaches the runtime broker to the real Strategy via `_attachRuntime()` before bars are evaluated and proxies the Strategy logger. `LegacyStrategyAdapter` currently only calls `onBar()`; there is no production StrategyPort lifecycle composer doing the equivalent attachment/log wiring.
- The route currently queues `options.file.path` for offline runs. `LegacyDatasetAdapter` requires `{ userId, datasetId, digest }` and resolves the stored path itself. The queue payload therefore needs an identity-only dataset reference and the worker must stop depending on a resolved filesystem path before this adapter can be used safely.
- Package metrics v1 (`initialCapital`, `endingEquity`, fractional returns/drawdown, etc.) are not a drop-in replacement for the legacy `report.performance` fields/trade serialization consumed by existing progress/report routes.
- `LegacyReportAdapter` is strict but only returns artifact descriptors; a compatibility mapper must expose the expected legacy report metadata without leaking server paths.
- Provider-settings ownership was approved by Owen on 2026-11-25 and the persistence foundation is implemented: account-owned non-secret config in `connections.config_json`, encrypted credentials in `connections.credentials`, plus connection ID and settings version. Migration 032 is authored but not applied. The user-facing Data Connections form and runtime provider resolver are still missing; online package execution must remain disabled until those are implemented and verified.

These are concrete integration gaps, not reasons to bypass the package contracts. Keep the legacy worker active until the adapter composition and route/API contract tests pass.

## Confirmed integration blockers

1. Worker currently calls BacktestManager.run(instance, options); it does not construct a BacktestSpec or use package ports.
2. Online data still uses the process-wide DataProviderFactory active provider through fetchGuardedHistory. Persistence foundation now exists, but no runtime resolver composes the authenticated user's connection, settings version and safe effective options. Migration 032 is authored but not applied.
3. `LegacyDatasetAdapter` now resolves user-scoped upload identity and verifies the digest/file path. The current route/worker still passes a resolved path and does not pass dataset identity to this adapter; this integration remains outstanding.
4. `LegacyDatasetAdapter` streams CSV/gzip through package `BarSource` and verifies content hashes. Legacy CSV loading still reads/decompresses the full file into memory until worker wiring is completed.
5. Legacy report DB persistence catches and swallows database errors. A package ReportPort must distinguish file/artifact and database commit outcomes; do not report success on a failed required DB write.
6. Worker creates a job-scoped AbortController and exposes its signal to handlers when the DB cancellation poll observes `cancelled`. `BacktestManager` now receives that signal and the legacy predicate in its resolved config and checks both at simulation batch boundaries. A regression test proves AbortSignal cancellation stops the legacy run before report persistence. Package-runner cancellation remains unverified because the worker does not call `runBacktest`.
7. Full API/report compatibility is not established. Existing frontend consumes the legacy report.performance/trades/meta structure; the package v1 metrics snapshot is not a drop-in replacement.

## Remaining acceptance gates

- Exact legacy parity on zero costs and no date range, including closed trades, open-position equity, protections and strategy lifecycle.
- Engine dataset/provider, strategy, broker, progress/event and report adapters have explicit contracts and focused tests.
- Worker uses package use-case only after required adapters are ready; legacy path remains available for differential testing until cutover acceptance.
- Route/API contract tests pass with authenticated user scoping and no client-controlled filesystem paths.
- Artifact commit is verified before a required report row; failure/partial persistence is explicit and recoverable.
- Cancellation and cleanup are job-scoped and idempotent.
- Full-exit baseline parity and all other remaining divergences are verified before deleting BacktestManager. Partial exits remain out of scope unless separately approved.
- No frontend work in BT-2. No protected DB migrations without separate approval.

## Stage closeout — 2026-11-24

This implementation stage is closed at the safe boundary. The active legacy worker remains functional and is still the production execution path. The package extraction, adapters and differential fixtures are in place as migration groundwork; they are not yet wired as the active worker use-case. No unsafe cutover was made merely to mark the task complete.

Fixed during closeout: legacy cancellation now carries AbortSignal and the compatibility abort predicate through `_resolveConfig()` into the simulation loop. Both are checked at yielded batch boundaries. `test/backtest-cancellation-signal.test.js` proves cancellation stops a 1,200-bar run before report persistence. Legacy DB report-write and trade-CSV write errors now propagate instead of being swallowed; `test/backtest-persistence-errors.test.js` covers both.

Final verification: **8 focused suites / 33 tests PASS** (`--forceExit`); `packages/corex-backtest` **11 suites / 47 tests PASS**; `node --check engine/backtestManager.js` PASS. Root Jest still needs `--forceExit` due open asynchronous handles. `git diff --check` remains blocked by the pre-existing blank line in `plans/decisions.md:553` and existing line-ending warnings; untouched. A DB failure after artifact writes can leave orphan files; recovery policy is recorded in KNOWN_ISSUES §17.

The outstanding production cutover blockers are recorded in `plans/KNOWN_ISSUES.md` §17 and §19. Owen approved provider-settings ownership on 2026-11-25; partial exits are not required for the baseline. Remaining engineering follow-ups should be handled as bounded tasks against those recorded issues, not by reopening this implementation stage.

## Re-baseline verification and bounded slices — 2026-11-29

Read-only verification of the seven cutover gates against the current `engine/` and `packages/corex-backtest` code, after the 2026-11-28 provider plugin / runtime-isolation work. No production code, migration, worker wiring or cutover was performed in this pass. This section refines `KNOWN_ISSUES.md` §15–§17; it does not reopen or supersede them.

### Verified baseline

- **Active path unchanged:** `engine/workers/jobs/backtestRun.js:13` requires `@core/backtestManager` and `:83` calls `backtestManager.run(instance, options)`. `engine/services/backtestService.js:3` also imports the legacy manager.
- **Adapters exist but are unwired:** all four files exist under `engine/adapters/backtest/`; outside their own tests, no engine module imports them.
- **Tests (run 2026-11-29):**
  - `packages/corex-backtest`: `jest --runInBand --passWithNoTests` → **11 suites / 47 tests PASS** (161 s).
  - Root focused: `node node_modules/jest/bin/jest.js --runInBand --forceExit test/backtest-dataset-adapter.test.js test/backtest-legacy-differential.test.js test/backtest-engine-adapters.test.js test/backtest-adapter-parity.test.js test/backtest-report-adapter.test.js test/backtest-cancellation-signal.test.js test/backtest-persistence-errors.test.js test/backtest-report-path.test.js` → **8 suites / 33 tests PASS** (112 s).
  - Root still requires `--forceExit`; a clean Jest process lifecycle is still not established.
- **Migrations:** `db/migrations/032`–`036` exist on disk. Their applied state was not verified in this pass (no DB access).

### Gate status

Statuses are `OPEN` (no production implementation) or `PARTIAL` (foundation exists; composition missing).

| # | Gate | Status | Evidence | Remaining work |
|---|------|--------|----------|----------------|
| 1 | Provider integration | PARTIAL | `ConnectionRuntimeResolver` (`engine/services/connectionRuntimeResolver.js:61-140`) and `providerPluginRegistry` exist; `RuntimeLifecycle` is their only consumer (`engine/core/runtime/RuntimeLifecycle.js:20-21,93-109`). Backtest route builds `options` without `accountId`/`connectionId` (`engine/routes/backtestController.js:815-840`). Legacy online fetch still calls the global `DataProviderFactory` (`engine/backtestManager.js:408`) and hardcodes `source: "twelvedata"` (`:449,:473`). Package requires an account-owned descriptor (`packages/corex-backtest/src/spec/validateSpec.js:20-27`, `contracts/ProviderSettings.js`) and a provider port whose `open()` returns a `BarSource` (`src/index.js:40-50`). | Backtest provider port; account/connection selection on request + queue; history→`BarSource`; range translation; string/number `settingsVersion` normalization. |
| 2 | Dataset identity | PARTIAL | Route resolves the upload path and queues `options.file.path` (`engine/routes/backtestController.js:791-812,819,851-861`). `LegacyDatasetAdapter` exists, but its signature disagrees with the package port: `runBacktest` calls `ports.dataset.open(resolved.data, { signal })` and expects a `BarSource` (`src/index.js:53-57`), while the adapter takes `{userId,datasetId,digest,signal}` and returns `{ barSource }` (`engine/adapters/backtest/LegacyDatasetAdapter.js:44,97-105`). `BarSource` requires lowercase `time/open/high/low/close` and strictly increasing timestamps (`src/data/BarSource.js:141-163`); the legacy loader accepts `Date/Time/timestamp` aliases (`engine/backtestManager.js:495-509`). Neither `BarSource` nor `SimulationRunner` applies points/date ranges; legacy applies them in `_processDataFrame`. | Identity-only queue payload; dataset port wrapper; CSV header normalization; range/points slicing; adapter-vs-package interface fix. |
| 3 | Strategy lifecycle | OPEN | Manager attaches runtime (`engine/backtestManager.js:172-181`) and proxies the strategy logger to the report, `STRATEGY_LOG` and the event bus (`:184-208`). `LegacyStrategyAdapter` only wraps `onBar`/`evaluateBar` (`engine/adapters/backtest/LegacyStrategyAdapter.js:36-49`). Spec requires a pinned `sourceHash` or `versionId` (`validateSpec.js:7`), but the worker selects only `script_body, runtime_params` (`engine/workers/jobs/backtestRun.js:27`) although `strategies.script_hash` exists. Package calls `strategy.destroy()` in `finally` (`src/index.js:132-134`); legacy never calls `onStop`/`destroy`. | Strategy port: load by id + hash, instantiate, `_attachRuntime`, logger proxy, flip handling, explicit teardown policy; lifecycle differential tests. |
| 4 | Execution ownership | PARTIAL | `LegacyExecutionAdapter` implements `onBar/execute/getEquity/getTrades` and is tested against `BacktestBroker` (= `BacktestDriver` alias, `packages/corex-broker-contract/index.js:34`). No `broker.create` port/composition (`src/contracts/ports.js:16`). Unit mismatch: legacy `commissionPct` is a percentage (`src/drivers/BacktestDriver.js:194,206` divides by 100); the spec requires a 0–1 fraction (`validateSpec.js:30`). No equity/report golden: `test/backtest-golden/baseline.test.js` pins strategy indicator state only. | `broker.create(spec)`; cost-unit conversion; versioned legacy equity/report golden fixture; differential equity validation; record the equity-model decision. |
| 5 | Report compatibility | PARTIAL | `LegacyReportAdapter` matches `begin/commit/abort`, is atomic and DB-strict, but writes `performance: <package summary>` (`engine/adapters/backtest/LegacyReportAdapter.js:78-92`) using package metric keys/semantics (`src/analytics/MetricContract.js`). Existing consumers expect legacy keys (`utils/analytics.js:88-104`; `front_end/src/components/run/BacktestSubTab.tsx:1104-1253`: `netProfit`, `roiPercent`, `totalTrades`, `maxDrawdownPercent`, `sharpeRatio`, `profitFactor`, `avgWin`, `avgLoss`, `expectancy`, `totalCommission`). Report id is a fresh UUID, while `jobWorker` derives a public id from a `userId__`-prefixed legacy `report.meta.id` (`engine/workers/jobWorker.js:183-187`). | Compatibility mapper (metrics + meta + id); route/API contract tests for report/job reads. |
| 6 | Events and progress | OPEN | Package progress emits `{stage,status,pct,barsProcessed,terminal}` (`src/index.js:39,87-101`); the worker expects `{stage,message,pct,ts,runtimeId}` and builds `steps` (`engine/workers/jobWorker.js:90-127`). Package `BACKTEST.*` domain events (`src/index.js:27-62,102`) have no engine adapter; the bus schema’s `backtest:start/end/error` (`events/schema.js:269+`) is unused by this path. Strategy logs have no package port; only the legacy proxy captures them. | Progress adapter; domain-event → bus/WebSocket adapter; strategy-log capture via the strategy port. |
| 7 | Worker cutover and cancellation | OPEN | `backtestRun` calls the legacy manager and never builds a spec/ports/`runBacktest` (`:13,:83`). The job payload carries client-derived options including the resolved file path (`backtestController.js:851-861`). Worker result shape is legacy `report.meta/performance` (`backtestRun.js:85-97`) vs package `BacktestResult` (`src/index.js:95-103`). Worker `AbortSignal` exists (`jobWorker.js:86-87,156-160`) and package cancellation is unit-tested (`packages/corex-backtest/test/sim/SimulationRunner.test.js:142-151`), but package execution has never run under the worker. | Full composition root; flag/shadow cutover; worker-level cancellation test; caller audit; manager removal only after acceptance. |

S2 (2026-11-29, below) supplies tested selection contracts for gates 1–2 (calendar, provider pin, pinned re-resolution, identity-only dataset refs, range translation, real header wiring). Both gates stay **PARTIAL** until the route/queue and worker consume them.

### Newly confirmed composition requirements

These are concrete mismatches not previously itemized in §15–§17:

- **`barsPerYear` has no engine source.** The spec requires a positive `market.barsPerYear` (`validateSpec.js:17`); no timeframe→`barsPerYear` mapping exists in `engine/`.
- **Pinned strategy identity is unavailable to the worker.** The spec needs `strategy.sourceHash`/`versionId`; the worker query does not read `strategies.script_hash`.
- **`settingsVersion` type drift.** The package treats it as a string (`ProviderSettings.js`); the resolver snapshot stores a number.
- **Points mode has no package equivalent.** `data.range` is date-based; points/`outputsize` must be translated at acquisition.
- **`data.kind` is exclusive.** The queue must decide `dataset` vs `provider` server-side; it cannot carry both and let the worker guess.
- **Cost units differ.** Commission is percent in the legacy broker and fraction in the spec; confirm `slippageBps`/`spread` semantics during the broker slice.
- **CSV header compatibility is narrower in the package.** Lowercase, strict header and monotonic timestamps are enforced by `BarSource`; upload normalization belongs in the dataset port unless a package change is separately approved.
- **Report identity/ownership differs.** Adapter UUID vs scoped legacy runtime id and the worker’s `userId__` public-id derivation.

### Bounded implementation order (Owen-approved 2026-11-29)

Do not switch the worker or delete `BacktestManager.js` until every slice closes. Each slice is independently reviewable, leaves the legacy path active, adds contract tests before adapter wiring, and touches no frontend code.

| Slice | Scope | Closes | Depends on | Acceptance |
|-------|-------|--------|------------|------------|
| **S1** | Contract normalization: dataset-port signature, `BarSource` header normalization, commission percent→fraction, explicit timeframe/calendar→`barsPerYear` resolver (fail closed, no universal default), report-id scoping. | Cross-cutting contract defects (prerequisite) | — | Pure contract tests pass; no adapter wiring, route, worker or frontend change. |
| **S2** | Provider and dataset resolution: account-owned provider connection with pinned settings version; identity-only dataset refs; points/date-range translation; no global-provider fallback; request/queue fields. | Gates 1, 2 | S1 | Resolver/registry mocked tests prove isolation and version pinning; dataset digest/path failures stay explicit. |
| **S3** | Strategy composition: load by id + hash/version, runtime attachment, logger capture, flip handling, explicit lifecycle exactly once. | Gate 3 | S1 | Real-`Strategy` differential tests; teardown runs at most once; no double execution. |
| **S4** | Accounting and execution parity: freeze the mark-to-market contract version; cost units; broker `create()`; versioned golden reports; differential equity/trades. | Gate 4 | S3 | Golden fixture accepted against the MTM model; every legacy difference documented. |
| **S5** | Reports and events: strict persistence, legacy compatibility mapper, report id/meta mapping, progress/domain-event adapters and strategy-log relay. | Gates 5, 6 | S4 | Existing report/job consumers pass unchanged. |
| **S6** | Worker cutover: full `runBacktest()` composition root; shadow/differential run; worker-level cancellation; then default switch. | Gate 7 | S2–S5 | Package execution proven under the worker; cancellation and cleanup idempotent. |
| **S7** | Legacy retirement: caller audit; delete `BacktestManager.js` and obsolete compatibility code. | — | S6 | No remaining callers; review acceptance. |

S1 is first because every later slice depends on one normalized contract. S2 and S3 may run in parallel after S1 only if they do not edit the same route/queue files. S6 must not start before S2–S5 close.

### S1 contract normalization — implemented 2026-11-29

Added `engine/adapters/backtest/contractNormalization.js`:

- `commissionRateFromPercent()` converts the legacy percentage to the package’s 0–1 fraction and rejects missing/out-of-range input.
- `MARKET_CALENDARS` + `barsPerYearForTimeframe()` require an explicit calendar (`crypto-24x7`, `fx-24x5`, `equity-us-regular`) and fail closed; there is no default or universal annualization number.
- `normalizeHeaderLine()` + `createHeaderNormalizingStream()` map legacy CSV header aliases (`Date`, `timestamp`, `o/h/l/c/v`, `price`, …) to the package `BarSource` columns in place, preserving column order and data rows.
- `createDatasetPort()` adapts `LegacyDatasetAdapter.open({ userId, datasetId, digest })` to the package `ports.dataset.open(spec.data, { signal })` contract and unwraps the `BarSource`; the authenticated user is fixed at composition time.
- `scopedReportId()` / `publicReportId()` formalize the `userId::publicId` report-identity convention.

Verification: `test/backtest-contract-normalization.test.js` — **1 suite / 35 tests PASS** (17 contract tests plus the 18-case D1 annualization oracle); `node --check` PASS. This slice is pure contract code: no route, worker, adapter wiring, frontend or legacy-manager change. Applying the header transform to the real gzip/CSV stream and range translation belongs to S2.

### S2 provider and dataset resolution — implemented 2026-11-29

Added `engine/adapters/backtest/backtestSelection.js`, the engine-side selection layer for D1/D2:

- `resolveMarketCalendar()` / `resolveAnnualization()` implement D1: explicit calendar, `resolveInstrument().assetClass` inference, fail closed on `other`, and rejection of the `1w`/non-job timeframes. `barsPerYear` comes from the S1 oracle.
- `selectProvider()` / `pinProviderSelection()` resolve at enqueue and return a frozen, credential-free pin `{ accountId, connectionId, settingsVersion, providerId, manifestVersion, settingsHash, options }`.
- `resolvePinnedProvider()` is the execution guard: a missing pin fails with `CONNECTION_PIN_REQUIRED` without calling the resolver, and any snapshot whose version, `configHash`, connector, account or connection differs from the pin fails with `CONNECTION_PIN_MISMATCH`. It never degrades to the latest settings.
- `buildProviderData()` emits the package `data.provider` descriptor with `settingsVersion` normalized to a string.
- `pinDatasetSelection()` reduces an upload record to `{ datasetRef: { id, contentHash }, meta }`; paths are stripped. `buildDatasetData()` accepts only a date range because the package spec is date-based.
- `describeRequestedRange()`, `applyBarRange()` and `barSourceWithRange()` translate points/date ranges at acquisition: provider arrays are tail-sliced or date-filtered, and a streaming `BarSource` is wrapped so date filtering and an O(N) tail buffer work without buffering the whole file.

Wired the S1 header normalizer into the real dataset stream: `LegacyDatasetAdapter` now pipelines `fs.createReadStream → createGunzip (optional) → createHeaderNormalizingStream → BarSource` and disables the second gunzip stage. Digest, size, containment, `AbortSignal` and error semantics are unchanged; legacy `Date,Open,High,…` uploads now parse without touching the package.

Verification: `test/backtest-selection.test.js` **16 tests PASS** and `test/backtest-dataset-adapter.test.js` **5 tests PASS** (new legacy-header case). Combined focused BT-2 run: **10 suites / 85 tests PASS** with `--forceExit`; `node --check` PASS for all changed JS.

Deliberately not done in this slice: the POST route still queues the legacy `options` only. Route/queue wiring (calling `selectProvider`, storing `options.selection`, identity-only dataset refs) is deferred to the S6 composition root because the live route has no contract test harness and must remain behaviorally unchanged while `backtestManager.run` is the production path. The selection layer is ready for that wiring; no speculative field is consumed by the legacy worker.

### Decisions resolved 2026-11-29

- **Equity accounting:** `packages/corex-backtest` mark-to-market equity is authoritative; the legacy accounting basis is not the oracle. The contract is versioned and every difference from historical reports must be documented. Recorded in `plans/decisions.md`.
- **Strategy lifecycle:** explicit initialization and exactly-once `onStop`/`destroy`; the legacy omission is not preserved. Recorded in `plans/decisions.md`.

### D1 — Market calendar catalogue (approved by Owen 2026-11-29, v1)

Decision: BT-2 recognizes exactly three annualization calendars, versioned `marketCalendarVersion: 1`. They are analytics conventions, not exchange holiday calendars.

| id | tradingDaysPerYear | minutesPerTradingDay | tradingDaysPerWeek | session definition |
|----|--------------------|----------------------|--------------------|--------------------|
| `crypto-24x7` | 365 | 1440 | 7 | continuous UTC |
| `fx-24x5` | 252 | 1440 | 5 | 24h, Monday–Friday |
| `equity-us-regular` | 252 | 390 | 5 | 09:30–16:00 America/New_York regular session |

Approved timeframes v1 are the engine's existing `TIME.DEFAULT_TIMEFRAMES` (`config/constants.js:302`): `1m`, `5m`, `15m`, `1h`, `4h`, `1d`. The `w` unit remains parseable, but weekly job specs are **not** accepted in v1 (`CONTRACT_TIMEFRAME_INVALID`) until a separate weekly decision. No holiday, half-day or DST modelling in v1.

Resolution rule, fail closed at enqueue:

1. If the request carries `marketCalendar`, it must be one of the three ids (case-insensitive); otherwise 400 `MARKET_CALENDAR_REQUIRED`.
2. Otherwise derive it from `corex-broker-contract` `resolveInstrument(symbol).assetClass` (already used by `engine/core/runtime/SymbolBinder.js:26`): `crypto` → `crypto-24x7`, `fx` → `fx-24x5`, `equity` → `equity-us-regular`.
3. `assetClass: "other"` (gold, indices, unresolved symbols) has no inference: the request must send `marketCalendar`; absent ⇒ 400 `MARKET_CALENDAR_REQUIRED`.
4. There is no default calendar and no global fallback in the route, queue or worker.

Formula (locked to the S1 implementation): daily = `tradingDaysPerYear`; weekly = `floor(tradingDaysPerYear / tradingDaysPerWeek)`; intraday = `floor(tradingDaysPerYear × minutesPerTradingDay / barMinutes)`.

Locked test oracle:

| timeframe | crypto-24x7 | fx-24x5 | equity-us-regular |
|-----------|-------------|---------|-------------------|
| `1m` | 525600 | 362880 | 98280 |
| `5m` | 105120 | 72576 | 19656 |
| `15m` | 35040 | 24192 | 6552 |
| `1h` | 8760 | 6048 | 1638 |
| `4h` | 2190 | 1512 | 409 |
| `1d` | 365 | 252 | 252 |

Notes: equity intraday assumes 6.5 h/day, and equity `4h` is a 1.625-bars/day approximation rounded down (409); it stays available because the product already allows 4h on equity symbols. `marketCalendarVersion` and the resolved `barsPerYear` recorded in the job payload and report meta; only `barsPerYear` is pinned inside the package spec.

### D2 — Provider and dataset selection pinning (approved by Owen 2026-11-29, v1)

Decision: selection is resolved and pinned **server-side at enqueue**, copied into the queue payload and the frozen spec; the worker re-resolves the exact revision and never follows later edits. A queued job never switches provider, account, credentials or dataset after submission.

Request surface (package path; the picker UI stays BT-4):

- Accepted from the client: `accountId?`, `dataConnectionId` (required when online), `marketCalendar?`, plus the existing option fields.
- Never accepted from the client: `settingsVersion`, `providerId`, `settingsHash`, `providerOptions`, dataset paths or filesystem paths. The server overrides or ignores any such values.

Enqueue sequence:

1. Resolve the trading account: `accountId` or the user's default active paper account; must be owned, active and type `paper` (same rule as `engine/routes/executionController.js:560-574`). Failure ⇒ 400 `PAPER_ACCOUNT_REQUIRED`.
2. Online only: require an explicit `dataConnectionId` and call `connectionRuntimeResolver.resolve({ accountId, connectionId, purpose: "data" })`. Failure ⇒ 400 with the typed `CONNECTION_*` code. No process-wide global-provider fallback.
3. Persist a non-secret pin in `options.dataProvider`: `{ accountId, connectionId, settingsVersion (integer), providerId, manifestVersion, settingsHash, options: <canonical non-secret config> }`. Credentials are never enqueued, logged, emitted or reported.
4. Offline only: persist `datasetRef: { id, contentHash }` taken from the user-scoped upload record; never a resolved path. Missing upload or digest mismatch is an explicit 4xx; the worker still re-verifies digest and path containment in `LegacyDatasetAdapter`.

Worker sequence:

1. Rebuild the exclusive `data.kind`; `data.provider = { providerId, connectionId, settingsVersion: String(pin.settingsVersion), options: pin.options, settingsHash: pin.settingsHash }` (the package expects a string version).
2. Call `resolve({ ..., expectedSettingsVersion: pin.settingsVersion })`. `CONNECTION_SETTINGS_VERSION_UNAVAILABLE`, `CONNECTION_NOT_ACTIVE` and every other `CONNECTION_*` error are terminal and non-retryable; there is no fallback to the latest revision or to a global provider.
3. Credentials go only to the provider adapter; never into spec, events, progress or reports.

Invariants that S2 must prove with tests:

- Editing the connection after enqueue does not change the run; the pinned revision is used.
- Deleting or revoking the connection after enqueue fails the job explicitly.
- `settingsHash` or dataset `contentHash` change produces a different spec idempotency key.
- `settingsVersion` number→string normalization is covered.
- The queue payload contains no absolute paths and no credentials.
- The active legacy handler keeps consuming its existing options; the new fields are additive, so S2 does not change legacy behavior.

Consequence: S2 is implemented against these interfaces (below) without speculative fields. Any change to either D1 or D2 is a new decision, not an implementation detail.

### Remaining decisions (outside S2)

- **CSV normalization owner:** engine dataset-port transform, or a package `BarSource` header-alias change? S1 assumes the engine transform.
- **Transition policy:** keep a flagged legacy fallback during S6, or hard-switch after parity?
- **Migrations:** `032`–`036` are verified applied (2026-11-29); confirm whether any further migration is authorized for BT-2.
- **Historical reports:** after S7, are legacy report rows retained for read-only history only, or also regenerated for comparison?

### Handoff — 2026-11-29 (historical pre-cutover snapshot; superseded below)

```text
Owner / agent: Qoder (S1 + S2 implementation; D1/D2 decision record)
Status: BT-2 cutover remains BLOCKED; S1 and S2 complete; D1/D2 approved 2026-11-29; S3 unclaimed
Branch: engine/s0-safety-net (pre-existing dirty worktree; no unrelated files touched)
Last verified commit: de33ad8
Files changed: plans/decisions.md; plans/KNOWN_ISSUES.md; plans/tasks/BT-2.md; plans/ROADMAP.md; engine/adapters/backtest/contractNormalization.js; engine/adapters/backtest/backtestSelection.js; engine/adapters/backtest/LegacyDatasetAdapter.js; test/backtest-contract-normalization.test.js; test/backtest-selection.test.js; test/backtest-dataset-adapter.test.js
Completed: all seven gates re-verified; equity/lifecycle and D1/D2 decisions recorded; KNOWN_ISSUES §41; S1 contract normalization; S2 selection contracts (calendar, provider pin + exact-revision guard, dataset identity pin, range translation) and real CSV header wiring in the dataset adapter
Commands and test results: S1 35/35; S2 selection 16/16; dataset adapter 5/5; combined focused 10 suites / 85 tests PASS with --forceExit; package 11/47 PASS (prior run)
Unverified items / limitations: selection layer is not yet called by the POST route or worker; live provider behavior; no package execution under the worker; dataset tail slicing is engine-side only
Decisions needed: CSV normalization owner, transition policy, further migration authorization and historical-report retention remain open for S3–S7
Blockers: gates 1–7 remain PARTIAL/OPEN; S3–S7 unimplemented
Exact next action: implement S3 — strategy composition by id + script_hash, runtime attachment and logger capture, flip handling, explicit exactly-once teardown, with real-Strategy differential tests; keep `backtestRun` on the legacy manager
May another agent continue? YES — preserve the dirty worktree, add contract tests before adapter wiring, touch no frontend code, and do not switch the worker before S6
```

## Provider pin adoption update — historical intermediate checkpoint (superseded below)

> Historical intermediate checkpoint. The final production cutover below supersedes the old legacy-manager description; current provider composition is through `backtestRunner` and `createEngineProviderPort`.

The S2 selection helpers were first consumed by the active legacy backtest route/worker as an additive provider path:

- The authenticated POST route accepts `accountId` + `dataConnectionId` for ONLINE_API runs, verifies the account is active and owned by the caller, and calls `selectProvider` to create a secret-free pin at enqueue.
- The queued options carry only provider ID, connection ID, settings version, settings hash and non-secret config. No decrypted credentials or local module paths enter the job payload.
- `backtestRun` re-resolves the exact pinned revision with `resolvePinnedProvider`, constructs the provider through `providerPluginRegistry`, connects it, and passes the instance to `BacktestManager`. A pin resolution/creation failure fails the job; it never falls back to the global provider.
- `BacktestManager` now uses an explicitly supplied provider for historical fetch, validates OHLCV, propagates the job AbortSignal, scopes dataset-cache identity to provider connection revision/hash, and adds secret-free provider provenance to report metadata. The legacy global provider remains only for requests with no pin.
- Tests: `test/backtest-manager-provider-override.test.js` 7/7 (including OHLC/nullable-volume normalization and secret-free report provenance); `test/backtest-run-provider-pin.test.js` 2/2; full focused BT-2 regression run: 11 suites / 59 tests PASS (provider selection, worker composition, manager override, dataset adapter, legacy differential, execution/report adapters, cancellation and persistence). The route's account-ownership branch and real DB-backed provider run are not yet integration-tested.

This intermediate status was superseded by the production cutover recorded below. Current provider integration and remaining live-provider acceptance are recorded in the provider addendum at the end of this file.


## Production cutover complete — 2026-11-29

Owner approved full consolidation rather than a package added beside the legacy system. Final state:

- `engine/services/backtestRunner.js` is the single composition root: it validates legacy request options, resolves the calendar/range, builds one frozen package spec, wires provider/dataset/strategy/broker/report/progress ports and calls `runBacktest()`.
- `engine/workers/jobs/backtestRun.js` owns queue bootstrap, strategy source pinning, compilation, parameter resolution, symbol binding, pinned-provider construction/cleanup and progress relay, then invokes `runEngineBacktest()`.
- `engine/routes/backtestController.js` queues identity-only dataset references and provider pins; physical upload paths no longer enter the queue payload.
- Deleted: `engine/backtestManager.js`, `engine/services/backtestService.js`, `engine/adapters/backtest/LegacyStrategyAdapter.js` (signal normalization was subsequently moved into `packages/corex-backtest`; the engine `legacySignal.js` copy is deleted).
- Migrated tests: cancellation now drives the package runner and asserts `JOB_CANCELLED`; differential/broker/identity/round7/report/adapter suites target the package path; golden fixtures were regenerated from the package report builder.
- Historical (superseded by the post-cutover correction below): this checkpoint retained a process-wide market-data connection, an explicit `fx-24x5` fallback for non-catalogued asset classes and engine-local execution/signal copies. All three are retired.
- Cutover-time verification: 19 focused root suites / 198 tests passed; the first package run had one million-row BarSource timing failure under full-suite load. Final 2026-11-29 verification after parser/provider-boundary corrections: `corex-backtest` **11 suites / 51 tests PASS**, `corex-market-data` **15 suites / 247 tests PASS**, `corex-accounts` **1 suite / 11 tests PASS**, focused root provider/runtime/backtest **11 suites / 71 tests PASS**. Root Jest still requires `--forceExit` because imported engine modules leave asynchronous handles open.

## Provider integration addendum — 2026-11-29

The provider pin path is now composed through the package runner (not the retired BacktestManager):

- `backtestSelection.selectOwnedProvider` verifies the authenticated user owns the active trading account before resolving the data connection. The route queues only the provider ID, connection ID, immutable settings version, non-secret config and config hash.
- The worker resolves that exact immutable revision, constructs the registered plugin with credentials held only in memory, connects it, passes it to `runEngineBacktest`, and cleans it up in `finally`. A pinned job never falls back to the process-wide provider.
- `backtestRunner` writes `connectionSettingsHash` into the frozen provider spec; `ProviderSettings` incorporates it into the canonical settings hash/idempotency key. The hash is not a credential.
- `createEngineProviderPort` uses the supplied adapter through `fetchGuardedHistory`; the AbortSignal reaches the provider. OHLC and volume are validated. Missing volume remains unknown through the package boundary (`NaN` sentinel in typed arrays, converted to `null` in strategy bar packets), for both provider and uploaded CSV data.
- Provider plugin registration now contributes a dynamic `ProviderManifest` entry. Provider-owned account connector schemas are contributed through `ProviderConnectorSchemas` and subscribed into `corex-accounts` at engine bootstrap. A `can-trade` provider cannot be exposed as an account connector until read-only scope is proven.
- Account-selectable data connectors currently: Twelve Data and Yahoo. File remains dataset-owned (identity + content hash, not an arbitrary account path). OANDA is registered as a data plugin/manifest but not selectable because token read-only scope remains unproven.

Verification on 2026-11-29: market-data **15 suites / 247 tests PASS**; corex-backtest **11 suites / 51 tests PASS**; corex-accounts **1 suite / 11 tests PASS**; focused root provider/runtime/backtest regression **11 suites / 71 tests PASS**. No live vendor credentials or real provider sessions were used.

Remaining provider acceptance: configure `COREX_SECRETS_KEY` locally and rotate the existing plaintext Twelve Data credential; classify/restart the three active `UNRESOLVED` runtimes with explicit owner approval; run live Twelve Data/Yahoo/OANDA conformance using authorized accounts; prove two concurrent runtimes do not cross-deliver and test reconnect/cleanup; decide OANDA read-only credential scope; integrate File datasets through user-owned dataset identity; then retire remaining global `DataProviderFactory` fallback after all runtime/backtest callers are pinned.

## Post-cutover correction — final acceptance evidence (2026-11-29)

This section records the acceptance run for the D1/D2 corrections, package ownership consolidation and the final production-path audit. Earlier checkpoints above are historical; this section is the current state. Only counts produced by the commands below are reported.

### Status taxonomy

| Level | Status | Evidence |
|---|---|---|
| Implemented | YES | D1 fail-closed calendar; D2 server-side pin with terminal revocation/mismatch handling; execution, strategy lifecycle, signal normalization, calendar and canonical data normalization owned by `packages/corex-backtest`; engine duplicates deleted; one runner/worker/route path. |
| Automated-test verified | YES | `packages/corex-backtest` 15 suites / 99 tests PASS; focused root backtest 19 suites / 233 tests PASS; `corex-broker-contract` 11 suites / 171 tests PASS; package architecture dependency-boundary 2/2 PASS. |
| Integration verified | YES (bounded) | Worker composition, provider pinning, cancellation, dataset integrity, report persistence/retrieval and the route/runner boundaries are covered by the focused root suites. No real database or vendor session was used. |
| Live-provider verified | NO — not claimed | No authorized Twelve Data / Yahoo / OANDA session was used. |
| Not yet verified | — | Live vendor conformance, host-specific throughput under live streaming, and holiday/DST calendar accuracy. |
| Unsupported | — | Weekly v1 jobs; gold/index/unknown calendar inference; legacy whole-position partial-exit semantics (superseded by the package partial-exit contract). |
| Future improvement | — | Holiday/DST-aware calendars, walk-forward, richer metrics (balance, realized/unrealized, profit factor, exposure, duration), and removing `--forceExit` once pre-existing open handles are fixed. |

### Exact test evidence (2026-11-29)

| Command scope | Result |
|---|---|
| `packages/corex-backtest` full suite (`jest --runInBand --forceExit`) | **15 suites / 99 tests PASS** |
| Focused root backtest (20 files: selection, provider pin, cancellation, contract normalization, dataset adapter, legacy differential, package broker/strategy ports, report adapter/path, broker events, symbol binding, engine adapters, adapter parity, round7, strategy identity, resolver public API, job error policy, `engine/test/backtestRunnerProvider`, `engine/test/providerPort`) | **19 suites / 233 tests PASS** |
| `packages/corex-broker-contract` full suite | **11 suites / 171 tests PASS** |
| `packages/corex-strategy-engine` full suite | **107 suites, 104 passed / 3 failed; 545 tests passed / 3 failed** — see the baseline analysis below; none of the failing files is in BT-2's change set |
| Architecture dependency-boundary | **2 / 2 PASS** (public entry resolves; package source imports no engine/infrastructure alias) |
| Static syntax check of changed engine/package files | PASS |

Root Jest still requires `--forceExit`; the open-handle warning is pre-existing (see `plans/KNOWN_ISSUES.md`).

**Strategy-engine baseline analysis (checked, not assumed).** In a clean detached worktree at baseline `de33ad8` (before any current working-tree change), the tracked `test/characterisation/golden-paths.test.js` passes **2 / 2**. In the current dirty worktree it fails only on the tick-fed case. Copying just the uncommitted `packages/corex-strategy-engine/src/Strategy.js` and `src/PlotBuffer.js` into that clean baseline reproduces the identical failure, so the cause is those in-flight, uncommitted strategy-engine changes — not HEAD and not BT-2. The other two suites, `s0-golden-paths.test.js` and `s0-tick-vs-bar.test.js`, are untracked new tests from that same in-flight work and do not exist at baseline. BT-2's change set contains no files under `packages/corex-strategy-engine`; `git diff --name-only HEAD -- packages/corex-strategy-engine` lists only those unrelated files.

### Execution hot-path correction found during benchmarking

The benchmark exposed an O(n²) equity path in the package `ExecutionAdapter`: `getEquity()` rescanned the whole closed-trade ledger on every bar. Measured on the same 100,000-bar / 2,252-trade run:

- Before: **118,814.9 ms** (~842 bars/s).
- After: realised PnL is extended incrementally from the driver ledger when exposed (with a full-snapshot fallback for drivers that do not expose one): **876.7 ms** (~114,058 bars/s), with a test asserting the cached value equals a full rescan.

This is a cost-only change; equity, drawdown and Sharpe values are unchanged (goldens and parity suites pass).

### Benchmark (synthetic, single host — not a live vendor benchmark)

Method: deterministic random-walk OHLCV generated in memory, SMA(20/50) crossover strategy, package `runBacktest` through the engine `createEngineBrokerPort` (real `BacktestDriver` + package `ExecutionAdapter`), no-op report/progress, `--expose-gc`, one unrecorded 1,000-bar warm-up. Chunk size 10,000 bars. Windows host, Node v22.20.0, single process.

| Bars | Elapsed | Throughput | Closed trades | Heap Δ after GC | RSS |
|---|---|---|---|---|---|
| 1,000 | 30.4 ms | 32,905 bars/s | 16 | 0.0 MB | 46.7 MB |
| 100,000 | 876.7 ms | 114,058 bars/s | 2,252 | 0.2 MB | 49.9 MB |
| 1,000,000 | 6,786.2 ms | 147,358 bars/s | 22,714 | 0.0 MB | 94.5 MB |

Steady-state heap is flat because the BarSource streams in chunks; RSS grows with the closed-trade/equity ledger. These figures describe this host and synthetic data only. They do not establish live-provider throughput and must not be quoted as vendor performance.

### Boundaries preserved

No database migration, secret, runtime state, frontend file, commit or push was changed. The pre-existing dirty worktree (including unrelated `front_end/` files) was preserved. The 5,000-candle three-gate limit, `BrokerContract`/`BaseBroker`/`RuntimeBrokerFactory`, `runtimeId` scheme, audit logging and WebSocket-only realtime were not modified.
