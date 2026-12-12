# R2 — Strategy API Runtime Correctness and Security

**Status:** ACCEPTED — evidence commit `19ec013` on branch `r2/runtime-correctness-and-security`, PR #86 (base `engine/s0-safety-net`). CI: Kilo Code Review `action_required` (insufficient account credits, not a code failure); Graphify checks neutral/advisory. Remaining unrelated worktree edits stay uncommitted per the preserve-worktree constraint. Next stage: R3.
**Started:** 2026-12-12
**Owner:** Owen Ssemanda
**Authority:** `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` v1.0.0 (APPROVED)
**Baseline:** `plans/reports/R0_STRATEGY_API_RECONCILIATION.md`

---

## 1. Objective

Close the runtime correctness and security acceptance requirements that block production readiness of the strategy API, without deleting legacy paths and without adding strategy-facing methods, context fields, commands or hooks.

## 2. Constraints

- **No deletion** of legacy strategy files or paths. P4/P5 remain quarantined.
- **No new strategy methods, context fields, commands or lifecycle hooks.**
- No schema migration, database write, runtime-identity change, broker-mode change, risk relocation or 5,000-candle change.
- Preserve the dirty worktree; do not clean, reset or stash unrelated work.
- Every acceptance claim requires a test/evidence artifact on a named commit. Code alone does not close an item.
- The existing worktree contains uncommitted runtime changes; findings must be reproduced against the code actually changed.

## 3. Work items

### A. Lifecycle and fills

| ID | Work | Acceptance |
|---|---|---|
| A1 | Dispatch `onFill` exactly once per host-confirmed fill with the documented context/payload. | RC-01 |
| A2 | Ensure `onStart` fires once, after warmup/state restore, before the first data hook; never during warmup. | RC-04 |
| A3 | Make `onStop` idempotent and safe when `onStart` never ran. | RT-04 |

### B. Warmup

| ID | Work | Acceptance |
|---|---|---|
| B1 | Pre-roll configured indicators during warmup through the completed-bar path. | RC-02, IND-06 |
| B2 | Remove the boot-scope `ReferenceError` path; degrade or fail with a typed diagnostic and no provider internals. | RC-03 |
| B3 | Honor abort and clear warmup timers/listeners on completion/failure/stop. | RT-12, RT-13 |

### C. Shutdown, restart, state

| ID | Work | Acceptance |
|---|---|---|
| C1 | `engine.stop()` stops all active runtimes and prevents new starts. | RC-06 |
| C2 | Restart under the same identity resumes dispatch and clears stale backoff. | RC-07 |
| C3 | Await/acknowledge state flush with a bounded timeout. | RC-11 |
| C4 | Prove zero owned timers/listeners/subscriptions after stop; stop is idempotent. | RC-05 |

### D. Dispatch and errors

| ID | Work | Acceptance |
|---|---|---|
| D1 | Advance indicators exactly once per completed bar, including tick-only strategies on bar packets. | RC-08 |
| D2 | Isolate hook exceptions; discard partial signals. | RC-09 |
| D3 | Reject Promise-returning hooks with `STRATEGY_ASYNC_HOOK`. | RC-10 |
| D4 | Serialize hook execution per runtime or document/enforce the bounded queue. | RC-12 |
| D5 | Define timeout cancellation/non-cancellable behavior; no late mutation. | RC-14 |

### E. Security and isolation

| ID | Work | Acceptance |
|---|---|---|
| E1 | Resolve the worker dual registry or keep the worker path unwired with an explicit guard. | SEC-02, SEC-03 |
| E2 | Ensure worker construction (if ever used) enforces the same scanner/hash/safe-instance checks as the parent. | SEC-02 |
| E3 | Keep secrets out of strategy paths, diagnostics and logs. | SEC-04 |
| E4 | Validate forbidden APIs where statically detectable; do not claim sandboxing that does not exist. | SEC-05, SEC-06 |

### F. Validation

| ID | Work | Acceptance |
|---|---|---|
| F1 | Remove validator requirements for nonexistent `safeRule` / literal `isWarmedUp()`. | VAL-01 |
| F2 | Keep diagnostics stable and line/column-aware; invalid save returns 422. | VAL-02 |
| F3 | Editor and server use the same validator rules (contract work may follow in R3/R5). | VAL-03, VAL-04 |

## 4. Out of scope

- Generating the four-view manifest contract (R1 design exists; implementation is R2/R3 sequencing, but method classification is R3).
- Parameter/settings consolidation (R4).
- Frontend manifest consumption (R5).
- Benchmark budgets (R6) beyond recording that no claim is valid without artifacts.
- P4/P5 deletion or merge.
- Any new strategy-facing API.

## 5. Verification

Minimum commands for any change set:

```bash
cd packages/corex-strategy-engine && npm test
cd ../.. && npx jest engine/test/<relevant>.test.js --runInBand
```

Add targeted tests for each closed item. Record the exact command, test names and commit/worktree state in the evidence log below.

## 6. Stop conditions

Stop and report instead of proceeding if:

- a required fix needs a new strategy method/context field;
- a fix requires deleting a legacy file;
- a test cannot run because of missing services/credentials;
- unrelated dirty work would need to be reverted;
- the fix would change runtime identity, broker mode semantics, risk ownership or the candle cap.

## 7. Evidence log

Evidence commit: `19ec013` on `r2/runtime-correctness-and-security` (base `de33ad8`). Files in that commit carry co-located pre-R2 worktree edits in the runtime files; `engine/strategyLoader.js` is committed gate-only so pending desired-state work stays uncommitted. Commands run from repo root unless a package path is shown.

| Date | Item | Change | Test/evidence | Result |
|---|---|---|---|---|
| 2026-12-12 | R2 start | Approval recorded; task opened | Documentation only | IN PROGRESS |
| 2026-12-12 | A1 / RC-01 | `MarketFeed._dispatchFill` dispatches `onFill` once per host-confirmed fill with `{fill_price, filled_at, executionId, intent, ...}`; ignores REJECTED/unfilled; isolates throws | `packages/corex-market-data`: `npx jest test/MarketFeedRuntimeDispatch.test.js --runInBand` (6 tests) | PASS |
| 2026-12-12 | A2 / RC-04 | Warmup ingests bars without invoking hooks; first data packet fires `onStart` once, before `onBar`; a second packet fires only `onBar` | `npx jest engine/test/runtimeWarmupPreRoll.test.js --runInBand` ("onStart fires once after warmup and before the first data hook") | PASS |
| 2026-12-12 | A3 / RT-04 | `strategy.destroy()` is idempotent (same promise), runs `onStop` without `onStart`, resets state, ignores later packets | `packages/corex-strategy-engine`: `npx jest test/StrategyRuntimeContract.test.js --runInBand` (8 tests) | PASS |
| 2026-12-12 | B1 / RC-02, IND-06 | `_warmup` calls `_ensureInitialized` then `dataManager.ingestBar` + `_indicatorManager.updateIndicators` once per bar through the completed-bar path | `engine/test/runtimeWarmupPreRoll.test.js` ("ingests each warmup bar ...") | PASS |
| 2026-12-12 | B2 / RC-03 | Boot-scope `dataConnectionSnapshot` ReferenceError removed; provider failure yields classified diagnostic (`provider/symbol/code/status`) and cold start | `engine/test/runtimeWarmupPreRoll.test.js` ("provider failure cold-starts with a typed diagnostic and no ReferenceError") | PASS |
| 2026-12-12 | B3 / RT-12, RT-13 | Abort resolves warmup `false` with no bars ingested; `awaitWithAbort` removes its listener in `finally`; no warmup timers remain | `engine/test/runtimeWarmupPreRoll.test.js` ("honors abort without ingesting bars") | PASS |
| 2026-12-12 | C1 / RC-06 | `engine.stop()` terminates registered + parked runtimes, clears recovery timers/sets, sets IDLE, is idempotent; `startStrategy` refuses when engine is STOPPING/IDLE | `npx jest engine/test/engineStopRuntimes.test.js --runInBand` (plus loader gate in `engine/strategyLoader.js`) | PASS |
| 2026-12-12 | C2 / RC-07 | Deleting a runtime frees the identity; re-reserving/committing returns a new owner token with no parked reservations; `MarketFeed.unsubscribe` clears per-runtime fill dedupe so a restarted runtime is not silently suppressed | `npx jest engine/test/runtimeRestartIdentity.test.js --runInBand`; `MarketFeedRuntimeDispatch.test.js` ("unsubscribe clears fill dedupe ...") | PASS |
| 2026-12-12 | C3 / RC-11 | `destroy()` bounds an unending `state.flush()` at 2000 ms (`unref` timer), resolves once, still calls `resetState` | `StrategyRuntimeContract.test.js` ("destroy bounds an unending state flush ...") | PASS |
| 2026-12-12 | C4 / RC-05 | `RuntimeLifecycle.terminate` unsubscribes the feed, destroys instance/broker exactly once, removes the registry entry, leaves no reservation; repeat terminate is a no-op | `npx jest engine/test/runtimeTerminateIdempotent.test.js --runInBand` (2 tests) | PASS |
| 2026-12-12 | D1 / RC-08 | A bar packet advances indicators exactly once for a tick-only strategy (tick-facing ctx rebuilt with `null` frame) | `StrategyRuntimeContract.test.js` ("a bar packet advances indicators exactly once ...") | PASS |
| 2026-12-12 | D2 / RC-09 | Sync `onMarketData` throw is isolated (resolves `false`, crash handler notified, no order); non-object signals discarded; `onFill` throws isolated | `MarketFeedRuntimeDispatch.test.js` (sync throw + onFill isolation); `StrategyRuntimeContract.test.js` (non-object signal) | PASS |
| 2026-12-12 | D3 / RC-10 | Promise-returning `onBar`/`onFill` throw `STRATEGY_ASYNC_HOOK`; host logs and treats async `onMarketData` as non-cancellable | `StrategyRuntimeContract.test.js` (2 tests); `MarketFeedRuntimeDispatch.test.js` | PASS |
| 2026-12-12 | D4 / RC-12 | Per-runtime dispatch queue serializes hooks; depth capped at `MAX_DISPATCH_DEPTH` with drop warning | `MarketFeedRuntimeDispatch.test.js` ("serializes hook execution per runtime") | PASS |
| 2026-12-12 | D5 / RC-14 | Timeout wins without cancelling the orphaned hook; late settlement ignored; documented as non-cancellable | `npx jest test/marketfeed-dispatch-timeout.test.js --runInBand` (9 tests, characterization preserved) | PASS |
| 2026-12-12 | E1 / SEC-02, SEC-03 | Worker path stays dormant: `isEnabled()` false unless `COREX_STRATEGY_WORKER_ENABLED` is explicitly truthy; `start()` does not fork when disabled; dual-registry precondition documented in code | `npx jest engine/test/workerPoolOptIn.test.js --runInBand` | PASS |
| 2026-12-12 | E2 / SEC-02 | Worker `LOAD_STRATEGY` runs `validateStrategyCode` before compile; unsafe source is rejected with the scanner message | `npx jest test/strategyWorker.warmup.test.js --runInBand` ("LOAD_STRATEGY runs the same scanner ...") | PASS |
| 2026-12-12 | E3 / SEC-04 | Data-provider credentials pass only to `pluginRegistry.create`; broker options and all module logs contain no secret/`apiKey`; execution connection id is separate from data connection id | `npx jest engine/test/runtimeBootSecretIsolation.test.js --runInBand` | PASS |
| 2026-12-12 | E4 / SEC-05, SEC-06 | Scanner blocks dangerous globals/modules, dynamic `import()`, `require.resolve`, `new Function`, infinite loops, prototype access; engine docs make no sandbox claim for the dormant worker | `npx jest test/round7.comprehensive.test.js test/DeclarativeStrategy.test.js --runInBand` (69 tests) | PASS |
| 2026-12-12 | F1 / VAL-01 | Validator no longer requires nonexistent `safeRule`/`isWarmedUp`; `UNGUARDED_THROW`/`MISSING_WARMUP_GUARD` removed | `packages/corex-strategy-engine`: `npx jest test/StrategyValidatorContract.test.js --runInBand` | PASS |
| 2026-12-12 | F2 / VAL-02 | Invalid save returns 422 with diagnostics + line/column from the authoritative compiler; validator issues carry `{code, severity, message}` | `npx jest engine/test/strategyAuthoringRoutes.test.js --runInBand` (12 tests); `StrategyValidatorContract.test.js` (issue shape) | PASS |
| 2026-12-12 | F3 / VAL-03, VAL-04 | Editor/server share the server validator path; async lifecycle hooks flagged with stable `ASYNC_HOOK` code | `engine/test/strategyAuthoringRoutes.test.js`; `StrategyValidatorContract.test.js` | PASS |
| 2026-12-12 | Consolidated R2 run | 9 engine-level suites | `npx jest engine/test/engineStopRuntimes.test.js engine/test/runtimeWarmupPreRoll.test.js engine/test/runtimeRestartIdentity.test.js engine/test/runtimeTerminateIdempotent.test.js engine/test/workerPoolOptIn.test.js engine/test/runtimeBootSecretIsolation.test.js engine/test/strategyAuthoringRoutes.test.js test/strategyWorker.warmup.test.js test/marketfeed-dispatch-timeout.test.js --runInBand` | 36/36 PASS |
| 2026-12-12 | Regression baseline | Full repo engine/package sweep | `npx jest engine/test --runInBand` | 695 passed, 3 failed |
| 2026-12-12 | Regression baseline | Full `corex-strategy-engine` package | `npx jest --runInBand` in package | 557 passed, 3 failed |
| 2026-12-12 | R2 gate | CI status on PR #86 | `gh pr checks 86` | Kilo Code Review `action_required` (insufficient credits); Graphify + Formal Verification neutral |
| 2026-12-12 | R2 acceptance | Owner-directed stage advance to R3 | ROADMAP `4B` updated; R3 task created | ACCEPTED |

### Known pre-existing failures (not caused by R2)

The 3 failing tests are the same in both sweeps: `test/characterisation/golden-paths.test.js`, `test/characterisation/s0-golden-paths.test.js`, `test/characterisation/s0-tick-vs-bar.test.js`. They assert the old `isBar:false`/`price` routing for closed timestamped ticks, while the worktree's pre-existing (pre-R2) `Strategy.js` change routes completed candles through `onBar` (`isBar:true`, OHLC `close`). The goldens were not edited, per the baseline-preservation constraint.

`packages/corex-market-data` `MarketFeed.test.js` has 2 pre-existing failures (`Cannot find module 'corex-strategy-engine'` from that package's jest config), unrelated to the dispatch changes; `MarketFeedRuntimeDispatch.test.js` (the R2 evidence) passes 6/6.
