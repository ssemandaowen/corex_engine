# BT-0a — Reconstructed current-code ownership map

- **Status:** RECONSTRUCTED ONCE — current source audit; original report not recovered
- **Date:** 2026-12-24
- **Source baseline:** `main` at `d796c191961dd7771ddbec0c50820df499799ba4`
- **Worktree:** `corex-bt0r-reconstructed-20261224`
- **Authority:** Owen's delegated review/approval/merge authority dated 2026-12-24
- **Method:** Read-only source inspection. No application source or tests changed or run.
**Important:** This is a newly reconstructed report, not the original BT-0a report and not a claim that the original audit was recovered.

## 1. Executive result

The original BT-0a and BT-0b report files were not found in the one authorized search across the current repository, all reachable branch history, worktrees, stashes and untracked files. Owen then authorized one reconstruction from current code. This document is that single reconstruction.

The current baseline confirms that the legacy backtest pipeline is still centered on `engine/routes/backtestController.js`, `engine/services/jobQueue.js`, `engine/workers/jobWorker.js`, `engine/backtestManager.js`, `packages/corex-broker-contract/src/drivers/BacktestDriver.js` and `utils/analytics.js`. The target `packages/corex-backtest` does not yet exist on main. No production refactor or correctness fix is part of BT-0a.

### Ownership summary

| Responsibility | Current implementation | Correct target owner after staged package work |
|---|---|---|
| HTTP/auth, upload API, report API, validation, job enqueue | `engine/routes/backtestController.js` + `engine/server.js` | Engine/application |
| Upload metadata, file paths, archive/purge, report files | `engine/services/pgStore.js`, `engine/services/dataCuller.js`, `utils/storageManager.js` | Engine/application |
| Durable queue, worker process, retries, cancellation, progress persistence | `engine/services/jobQueue.js`, `engine/workers/jobWorker.js`, `engine/workers/jobWorkerSupervisor.js` | Engine/application |
| Strategy lookup/compilation | `engine/workers/jobs/backtestRun.js`, StrategyLoader/StrategyCompiler | Engine/application |
| Provider history fetch and provider contract | `packages/corex-market-data` | Market-data package; engine injects source port |
| Backtest data preparation, simulation loop, fill coordination and backtest-specific analytics | `engine/backtestManager.js`, `BacktestDriver`, `utils/analytics.js` | Future `packages/corex-backtest` domain package, per staged BT-1/BT-2 |
| Report persistence and artifact lifecycle | `backtestManager.js`, `pgStore.js`, filesystem | Engine/application |
| Report rendering | `front_end/src/components/run/BacktestSubTab.tsx` | Frontend consumer of frozen API/report contracts |

The package boundary is important: `corex-backtest` must not take over Express, authentication, PostgreSQL repositories, upload registration/storage, durable queue/worker supervision or report artifact lifecycle.

## 2. Route inventory and validation

The server mounts the router at `/api/backtest` with `authGuard` and `userLimiter` (`engine/server.js:67`). Routes also perform explicit `req.user.sub` checks through `getUserId` where applicable.

| Method and path | Responsibility / validation |
|---|---|
| GET `/settings` | Requires user identity; reads user-scoped settings and defaults. |
| PATCH `/settings` | Requires user identity; accepts an object-shaped `settings`; persists merged settings. No full schema validation is visible here. |
| GET `/uploads` | Requires user identity; optional symbol filter; lists only that user's uploads. |
| GET `/uploads/:uploadId` | Requires user identity; user-scoped upload lookup; 404 if absent. |
| POST `/uploads` | Multer dataset upload; requires user and file; applies per-user count/byte quota; scans CSV/gzip metadata; persists upload registration. Quota-read errors currently fall back to zero usage. |
| DELETE `/uploads/:uploadId` | Requires user identity and owned upload; hard-deletes metadata and removes the symbol-scoped copy. |
| GET `/` | Requires user identity and DB configuration; lists only user's report rows from PostgreSQL. |
| GET `/jobs` | Requires user identity and DB configuration; lists user's `backtest.run` jobs. |
| GET `/jobs/:jobId` | Requires user identity and DB configuration; user-scoped job lookup. |
| POST `/jobs/:jobId/cancel` | Requires user identity and DB configuration; cancels only user's queued/running job. |
| GET `/progress/:jobId` | Requires user identity; user-scoped progress lookup. |
| POST `/:id` | Requires user identity; resolves strategy; validates mode/range/capital/dataset; builds options and enqueues a `backtest.run` job. |
| GET `/:reportId` | Requires user identity; reads user-scoped DB report first, then filesystem fallback. |
| DELETE `/:reportId` | Requires user identity; attempts user-scoped DB delete and removes report JSON files. DB delete failure is swallowed. |

Evidence: `engine/server.js:67`; route declarations in `engine/routes/backtestController.js:372-993`; upload quota fallback at :436; dataset deletion at :482; report list at :512; job endpoints at :543-584; run endpoint at :641; report read/delete at :893-993.

## 3. Finding-by-finding reconciliation

Status meanings: CONFIRMED = current code supports the finding; FIXED = current code no longer has the reported defect; PARTIAL = behavior is real but its impact/contract needs further evidence; UNKNOWN = current source did not identify a reliable producer/consumer. Source line numbers refer to the baseline SHA above.

### Upload and dataset lifecycle

| ID | Current status | Current evidence and impact |
|---|---|---|
| UP-01 | FIXED | The controller now imports `MAX_BARS_LIMIT` from `@data` (`engine/routes/backtestController.js:13`); the old `@core/core/backtestDataResolver` import is absent. The market-data package exports its resolver from its current package entry. The old startup-path mismatch should not be carried forward. |
| UP-02 | CONFIRMED | Upload ID is `toScopedId(userId, digest)` (`backtestController.js:324`). The same user's identical bytes registered under a different symbol therefore reuse the same content-derived row ID, while metadata carries a symbol and symbol-specific file path. `pgStore.upsertBacktestUpload` conflicts on row ID, so the later registration can overwrite the former symbol registration. Content identity and dataset registration identity remain conflated. |
| UP-03 | CONFIRMED | Quota usage read errors are caught and replaced with `{count:0,totalBytes:0}` (`backtestController.js:436`), after which upload proceeds. A DB/table outage can fail open on count and byte quotas. |
| UP-04 | CONFIRMED | `DELETE /api/backtest/uploads/:uploadId` uses `removeUploadMeta` (hard delete) and removes the symbol file (`backtestController.js:482-510`). `DELETE /api/data/storage/:id` calls `softDeleteBacktestUploadForUser` and removes the symbol file (`dataController.js:194-224`). These routes expose different metadata semantics for the same upload table. |
| UP-05 | CONFIRMED | First upload writes a content-addressed dedup blob and copies it to a symbol-scoped path (`backtestController.js:302-322`). This duplicates physical bytes; it also supports symbol-path self-healing and separate archive behavior. No consolidation is authorized by this finding. |
| UP-06 | PARTIAL | `scanCsvBarRange` streams lines and counts bars/time coverage, but it does not validate OHLC consistency. Scan errors are swallowed in `buildUploadRecord`, leaving null bar/time metadata. Gzip scanning has no explicit expanded-byte ceiling. It is upload metadata scanning, not canonical simulation-bar validation. |

### Job queue, worker and lifecycle

| ID | Current status | Current evidence and impact |
|---|---|---|
| JOB-01 | CONFIRMED | `cancelJob` sets status to cancelled and clears worker lock fields (`jobQueue.js:115-139`). Progress writes are worker-lock scoped; the progress route maps cancelled jobs to RUNNING until the stored stage is CANCELLED or FAILED (`backtestController.js:584-635`). A cancellation can therefore remain visually RUNNING after the DB status is terminal. |
| JOB-02 | CONFIRMED | WebSocket completion checks `pct === 100` in the success condition before the error/cancel condition (`BacktestSubTab.tsx:231-250)); REST polling checks `pct >= 100` in its success branch before ERROR/FAILED/CANCELLED (`:287-292`). A terminal error at 100% can be treated as success. |
| JOB-03 | CONFIRMED | Worker retry handling schedules a retry after a failure (`jobWorker.js:296-310`), while the frontend's error event handler clears the active job. A retry may continue in the queue after the UI stops tracking it. |
| JOB-04 | CONFIRMED | `backtestRun.js` reads the current `script_body/runtime_params` by strategy name when the worker starts (`backtestRun.js:21-30`); the job payload does not pin a source revision/hash or a strategy-version row. A queued job can execute changed strategy source. |
| JOB-05 | CONFIRMED | The data culler checks `isUploadInUse` only in the purge path (`dataCuller.js:189-205, 260`), not before archive at :212-242. Archive can gzip/delete the symbol file while a queued job payload still holds its original path. The run route touches last-used time fire-and-forget (`backtestController.js:675`). |
| JOB-06 | CONFIRMED | Manager passes `shouldAbort` into `fetchGuardedHistory` (`backtestManager.js:407-420`), but the resolver destructures only symbol, interval, outputsize and onProgress (`backtestDataResolver.js:50-58`) and does not check cancellation during provider fetch. Cancellation waits for fetch completion. |
| JOB-07 | CONFIRMED | `JobQueue.enqueue` creates a fresh UUID and inserts a new row for every call (`jobQueue.js:49-83`); no idempotency key lookup or unique request key is present. |

### Simulation and data preparation

| ID | Current status | Current evidence and impact |
|---|---|---|
| SIM-01 | CONFIRMED | The oversize-file error is thrown inside a try and then explicitly not rethrown when its message contains "too large" (`backtestManager.js:370-395`). Gzip is fully read and synchronously expanded without a decompressed-size ceiling. |
| SIM-02 | CONFIRMED | Controller includes commission, slippage, spread and bar-budget/batch options in the queued payload (`backtestController.js:790-830`), but `_resolveConfig` omits those fields (`backtestManager.js:310-334`). The broker receives defaults and the requested realism/execution settings are lost. |
| SIM-03 | CONFIRMED | Controller parses and validates `rangeStartRaw/rangeEndRaw` (`backtestController.js:742-749`) but does not add `rangeStart/rangeEnd` to the queued options object (:790-830). Manager reads those absent values in `_resolveConfig` (:331-332), so date-mode bounds are not applied. |
| SIM-04 | CONFIRMED | `run()` keeps `shouldAbort` and `onProgress` from raw options, but `_resolveConfig` drops both before `_loadAndNormalizeData(config)`; `_fetchFromBroker(config)` consequently sees null callbacks. The resolver also ignores `shouldAbort`. The simulation loop has a batch yield but its config has no abort callback (`backtestManager.js:128-140, 310-334, 407-420, 540-575`). |
| SIM-05 | CONFIRMED | CSV is read as a full string; gzip is read as a full buffer and expanded to a full string (`backtestManager.js:370-400`). DataForge orders/materializes the full result (:490-520), then `run()` sorts the resulting bars again (:228). Peak memory/time cost has not been measured. |
| SIM-06 | PARTIAL | Offline normalization checks finite time and positive close but uses zero fallbacks for open/high/low; online `isValidBar` checks finite fields but does not enforce complete OHLC consistency. Invalid or inconsistent bars may reach simulation. A canonical bar contract and impact test remain needed. |
| SIM-07 | PARTIAL | MetricsAccumulator stores trades and close-time equity points; report construction rebuilds equity/returns/drawdown/rolling series from closed trades and writes full JSON plus CSV. Duplication is confirmed, but the right compact/on-demand report contract needs consumer and size measurements. |
| SIM-08 | CONFIRMED | Strategy exit helpers resolve and emit a requested close quantity, but manager clears its tracked position after any EXIT (`backtestManager.js:603-612`) and `BacktestDriver.execute` deletes the entire broker position regardless of remaining quantity (`BacktestDriver.js:236-256`). Partial exit loses the remainder. |
| SIM-09 | PARTIAL | Manager writes fetched bars to `backtest_market_data` (`backtestManager.js:445-480`); pgStore exposes upsert and expiry delete (:554-626). Repository-wide literal search found no `getBacktestDataset` or `listBacktestDatasets` read API. Treat as write-only unless another indirect consumer is identified. |

### Report, analytics, artifact and frontend contract

| ID | Current status | Current evidence and impact |
|---|---|---|
| REP-01 | CONFIRMED | Analytics returns win rate as percent (`utils/analytics.js:78-95`); UI multiplies by 100 again (`BacktestSubTab.tsx:993`). |
| REP-02 | CONFIRMED | Report exposes `performance.maxDrawdownPercent` (`utils/analytics.js:91`); UI reads `maxDrawdownPct` (`BacktestSubTab.tsx:1009`) and falls back to zero. |
| REP-03 | CONFIRMED | UI computes `(equity - initialCapital) / initialCapital` for the chart field labelled DRAWDOWN EXPOSURE (`BacktestSubTab.tsx:397-400, 1061`). That is cumulative return from initial capital, not peak-to-trough drawdown. The report contains a separate drawdown series. |
| REP-04 | CONFIRMED | Manager/data timestamps are milliseconds; UI multiplies the value by 1000 before constructing a Date (`BacktestSubTab.tsx:398`), producing invalid/far-future dates. |
| REP-05 | CONFIRMED | Manager advertises `/api/backtest/:id/csv` and writes `.trades.csv` (`backtestManager.js:796-799, 842-860`); report read also advertises `/api/backtest/download/:id` (`backtestController.js:949`). The mounted backtest router has no matching CSV/download GET route. |
| REP-06 | CONFIRMED | CSV is written by `_saveTradesToCsv` (:842-860), but report DELETE removes JSON only (:962-989) and `cleanupBacktestsAsync` filters only `.json` files (`storageManager.js:92-118`). CSV artifacts can remain orphaned. |
| REP-07 | CONFIRMED | Report JSON is written to filesystem first and the complete report is also inserted into PostgreSQL JSONB (`backtestManager.js:821-840, 870-889`). GET reads PostgreSQL first and falls back to file (:893-950). Two full report copies are maintained. |
| REP-08 | CONFIRMED | Manager's `gradeStats` passes profit, max drawdown and Sharpe only (`backtestManager.js:760-772`); `computeStats` defaults missing `supplement.totalCommission` to zero (`utils/analytics.js:101`). The UI commission card therefore reports zero. |
| REP-09 | CONFIRMED | Scheduled culling invokes file cleanup and upload/cache cleanup but does not delete old rows from `backtests` (`dataCuller.js:125-151`); `cleanupBacktestsAsync` handles JSON files only. Automatic report retention does not bound JSONB report rows. |
| REP-10 | CONFIRMED | Manager writes `meta.timeframe` (`backtestManager.js:350-360`); UI reads `report.meta.interval` and falls back to 15m (`BacktestSubTab.tsx:966`). |
| REP-11 | CONFIRMED | UI histogram uses only `report.trades.slice(0,15)` (:404); manager truncates report trade preview to 20 (:785-792). Histogram does not represent the full trade distribution. |
| REP-12 | CONFIRMED | Report list route returns `timestamp` and does not return `createdAt` or `status` (`backtestController.js:512-541)); frontend history type/rendering expects `createdAt` and `status` (`BacktestSubTab.tsx:43, 890`). |
| REP-13 | CONFIRMED | `_saveToDatabase` catches and suppresses DB write errors after the JSON file save (:870-889); report list endpoint requires DB and lists only DB rows (:512-541), while direct report GET has a file fallback (:893-950). A report can be retrievable by known ID but absent from history after DB write failure. |
| REP-14 | CONFIRMED | Report DELETE suppresses DB delete errors and returns success after file cleanup (`backtestController.js:962-989)); a surviving DB row can reappear on refresh. |
| REP-15 | PARTIAL | Manager passes fixed `periodsPerYear:252` (`backtestManager.js:778`) to analytics derived from closed-trade equity points. These are trade-exit observations, not necessarily daily observations; annualization needs an agreed frequency contract. |
| REP-16 | PARTIAL | MetricsAccumulator records equity points in `recordTrade` only (`utils/metrics.js:107-145`); BacktestDriver `onBar` updates only last price (`BacktestDriver.js:170-180`). Curves omit floating P&L and intratrade drawdown. |
| REP-17 | PARTIAL | BacktestDriver records net trade profit after commission but computes `profitPct` from gross price P&L before commission (`BacktestDriver.js:258-275`). MetricsAccumulator uses that return for Sharpe; manager separately computes risk series from report equity. The displayed performance Sharpe can disagree with net-return risk metrics. |

## 4. Analytics ownership and duplication

Two current paths overlap:

1. `utils/analytics.js` is the broad legacy helper used by the backtest manager. It includes trade scalar metrics, equity/drawdown/returns series, risk metrics, rolling statistics, bar helpers and report formatting.
2. `packages/corex-portfolio/src/analytics/` has pure `buildClosedTrades`, `buildEquityAnalytics` and `buildPerformance` helpers. It reconstructs closed trades from fills and produces a parallel equity/drawdown/returns/rolling-Sharpe representation.

They are not interchangeable: the portfolio path starts from order fills and groups positions by strategy/symbol; the legacy backtest path receives broker-closed trades and builds a richer report shape. They also differ in return conventions and edge cases. Both currently return zero profit factor when gross loss is zero, contrary to the later BT-0R contract. Portfolio's closed-trade helper includes commission in net profit; the backtest driver separately stores gross-derived `profitPct`, creating another risk-metric divergence.

**Single-owner recommendation:** future `packages/corex-backtest` should own backtest-domain analytics and simulation reports under BT-1/BT-2. `corex-portfolio` should retain account/portfolio trade-history analytics, not become the backtest analytics implementation. Keep report persistence and API serialization in the engine. Move or retire legacy backtest-only functions only after parity tests against BT-0c and consumer inventory. Do not merge the two analytics paths merely to remove duplication.

## 5. Resource and dead/duplicated responsibility findings

- The existing `bench:engine` benchmark does not exercise the backtest ingestion/simulation/report pipeline and does not measure peak per-job RSS. No representative small/medium/large backtest benchmark was run. The resource baseline remains NOT MEASURED.
- `backtest_market_data` has an upsert and expiry delete path but no repository-wide getter/list consumer found. It is a candidate write-only cache, not approved for removal.
- `BacktestDriver` constructs `SharedFillSim` and uses its commission helper in the legacy `submit` path, but the simulation `execute` path implements spread/slippage/commission itself; the full shared fill simulator is not the execution authority for backtests. `CoreXPaperDriver` does call `SharedFillSim.execute`. Treat this as duplicated fill logic, not dead code.
- Upload lifecycle is split: generic storage pruning handles dedup files, while DataCuller handles DB upload archive/purge and symbol-scoped files. They overlap in the same dataset lifecycle but are not identical cleanup paths. Archive lacks the in-use guard used by purge (JOB-05).
- Report JSON cleanup and CSV cleanup are asymmetric (REP-06); database JSONB retention is separate/unbounded by the file cleanup (REP-09).

## 6. Verification and limitations

- Baseline SHA: `d796c191961dd7771ddbec0c50820df499799ba4`.
- Source paths/line references were rechecked in a clean worktree at that SHA.
- No application tests, builds, migrations, provider requests, server starts or source changes were performed for BT-0a.
- No performance benchmark or real-market-data correctness claim is made.
- The BT-0c deterministic fixture remains synthetic and is not a substitute for live/market-data validation.
- Findings classified PARTIAL remain hypotheses about impact/contract, not implementation instructions.
- No fixes were made. All 39 UP/JOB/SIM/REP findings remain audit observations, with UP-01 now fixed on the current baseline.

## 7. Search result for original evidence

The authorized one-pass search checked:
- Expected hidden report paths `.corex-handoff/reports/BT-0a.md` and `.corex-handoff/reports/BT-0b.md`, plus the adjacent `.corex-handoff` paths.
- Reachable Git history and all branch refs via `git log --all --name-only`.
- All registered worktrees via `git worktree list --porcelain`.
- Stash inventory and stash file names via `git stash list` and `git stash show --name-only --include-untracked`.
- Tracked/untracked file status and filename scan across the CoreX checkout/worktrees under Desktop.
- Expected report files in the Library were not surfaced in the previous evidence lookup.

No original BT-0a/BT-0b report artifact was recovered. The old discovery document remains a useful historical source map, but this reconstruction is the only newly created BT-0a evidence.