# Forex Strategy API — Standardization Research

> **Status:** READ-ONLY RESEARCH. No implementation is proposed as authorized work.
> **Date:** 2026-12-12
> **Repository checkout:** `C:\Users\SBUM\Desktop\corex`, branch `engine/s0-safety-net`, **dirty worktree** (large pre-existing uncommitted changes).
> **Method:** Six independent read-only investigations (architecture, syntax, runtime, performance, API/manifest/settings, frontend), each reconciled against source. Findings describe **this checkout**, not `origin/main` or production.
> **Evidence rules applied:** no invented methods; no blind deletion; no duplicated contract; no premature implementation; every material claim cites a file (line numbers are indicative and may drift).
> **Authority:** `AGENTS.md`, `plans/ROADMAP.md`, `plans/decisions.md`, package `AGENTS.md` files. This document is evidence for a future approved workstream; it does not create roadmap rows, task files, or authorization.

---

## 1. Executive narrative

CoreX already has the raw materials of a real strategy API: a domain package (`packages/corex-strategy-engine`), a forward-only five-hook lifecycle, a persistent execution context, typed parameters, 50 incremental indicators, a database-backed strategy/runtime model, a live market-feed dispatch path, and a modern Monaco editor. The problem is not absence. The problem is that **four different descriptions of the API exist and none is authoritative**:

1. the real runtime surface (class prototypes and `ctx`),
2. the editor manifest hand-maintained in `StrategyManifest.js`,
3. the validation rules in `StrategyValidator.js`,
4. the engine's compiler/loader expectations.

They disagree in ways that would generate broken user code. The editor manifest advertises **17 unusable entries** (11 methods that do not exist, 6 attached to the wrong object or with the wrong signature). The validator both recommends a helper (`safeRule`) that does not exist and rejects the canonical warmup pattern used by the package template. The compiler accepts a `next()` entrypoint that is never invoked. The live host never dispatches `onFill`, although the contract presents it as a lifecycle hook. Warmup ingests bars but never advances indicators, so strategies can activate with cold `ctx.indicators`. There is no end-to-end latency measurement anywhere, while package documents claim a "zero-allocation hot path" that the code contradicts. The frontend publishes a manifest endpoint that nothing consumes, while the legacy editor teaches an invented API (`buy/sell/ema/rsi/macd`) and remains runnable.

For FX specifically, there is no forex-specific authoring language; strategies are symbol-centric classes, and instrument metadata (`pipScale`, `assetClass`) is injected by the host at runtime. That is a sound base. What is missing is a **single contract**: one versioned, machine-readable description generated from the same registry the runtime uses, consumed by validation, the engine, and the editor. Standardization should therefore be framed as *contract consolidation and runtime truthfulness*, not as inventing a new language. Roadmap L3 already forbids a DSL; this research agrees.

A second, governance-level finding must be stated up front: **the repository records conflict with the code**. `utils/strategy/`, `utils/BaseStrategy.js`, `StrategyContract`, and `adapt()` no longer exist, yet `ROADMAP.md` still lists P4/P5 as `LATER` and `plans/decisions.md` records their earlier removal. The 2026-11-27 strategies-workspace closeout says CodeMirror 6; the code uses Monaco. The cited worker-pool cost analysis file does not exist. Any standardization work must begin by reconciling the records with the checkout, or it will plan against fiction.

---

## 2. Existing architecture (what actually exists)

### 2.1 Package ownership

`packages/corex-strategy-engine` (`index.js` exports 27 symbols) owns:

| Concern | Owner |
|---|---|
| Lifecycle, params, positions, state, plots, signals | `src/Strategy.js` |
| Persistent `ctx` | `src/ContextBuilder.js` |
| Indicator construction/dispatch/registry | `src/IndicatorManager.js`, `IndicatorBank.js`, `IndicatorRegistry.js`, `indicators/**` |
| Frame normalisation, typed-array history, kernels | `src/kernel/**` (internal, deep-imported by engine) |
| Parameter semantics | `src/params/**` behind `ParamSchema` / `resolveParams` |
| Static validation + editor metadata | `src/validation/**` |
| Method introspection | `src/StrategyIntrospection.js` (`getStrategyApi`) |
| Canonical template | `src/strategyTemplate.txt` |

The host `engine/` owns compilation, execution authority, brokers, providers, risk, runtime supervision, persistence, and transport (`docs/ARCHITECTURE.md`). That boundary is consistent with roadmap L6.

**Package-purity debt (confirmed):** `Strategy.js` imports `@utils/logger` and `@config/constants`; `StrategyDataManager.js` and `StrategyRuntimeUtils.js` import `@config/constants`. The architecture test ratchets this at 4 alias requires (`test/architecture/debt-baseline.json`). The engine also deep-imports `src/kernel/Frame` from `RuntimeLifecycle.js` and `SignalGenerationEngine.js`, bypassing the package's public API.

### 2.2 Legacy and shim inventory (this checkout)

| Item | Status |
|---|---|
| `utils/strategy/**`, `utils/BaseStrategy.js`, `utils/StrategyContract.js` | **Absent.** Only residual references in tests, README, and plans. |
| `engine/managers/strategyManager.js` | Alias to `@core/strategyLoader`; zero in-repo consumers. |
| `engine/core/loader/StrategyLoader.js` | Active facade over `engine/strategyLoader.js` (used by controller, runtime service, backtest, package port). |
| `strategyCompiler.validateAndExtractClass` | Marked deprecated; duplicates `compile()`; zero in-repo callers. |
| `engine/signalAdapter.js` | Dead tick multiplexer duplicating `MarketFeed`; zero importers. |
| `engine/workers/strategyWorker.js` + `modules/strategyRuntime/*` | Dormant worker pool; private `activeStrategies` map; only stopped on shutdown. |
| `core/engine.js warmupStrategy` | Legacy warmup; only referenced by one test. |
| `scripts/sync-strategy-manifest.js` | Writes to `../corex-ui/…`; **`corex-ui/` does not exist**. |
| `SoACandleStore.js`, `ParamResolver.js`, `StrategyParamUtils.js` | Compatibility façades; package tests only. |

### 2.3 Duplicate implementations (contract-relevant)

- **Loader paths:** real loader + facade + alias.
- **Entrypoint lists:** `StrategyManifest.ENTRYPOINT_METHODS` (includes phantom `next`), `strategyCompiler.METHOD_CANDIDATES`, `StrategyValidator` inline list, `SignalGenerationEngine` `next()/onTick()`.
- **Compilation:** two instantiation/schema-extraction passes in `strategyCompiler.js`.
- **Warmup/ingestion:** `RuntimeLifecycle._warmup` (live), legacy `engine.warmupStrategy` (test-only), `SignalGenerationEngine` (dead pipeline).
- **Live dispatch:** `MarketFeed` (live), dead `signalAdapter`, unreachable `runPipeline`.
- **API introspection:** `__corexApi` set at construction and recomputed in the compiler.
- **Indicator catalogues:** `technicalindicators` exports (manifest) vs the 50 runtime registry types.
- **Param defaults/validation:** constructor `_applyDefaults`, `resolveParams`, `applyPatch`, and engine-side re-derivation.
- **State owners:** `_metaRegistry`, `RuntimeRegistry`, worker map, `stateManager` ledger.

### 2.4 Persistence and runtime identity

- `strategies`: source (`script_body`), `schema` JSONB, `runtime_params`, `runtime_state`, `runtime_state_data`, compile cache (`compiled_hash`/`compiled_metadata`), `user_id`, errors.
- `strategy_runtimes`: identity `userId::strategyName::symbol::mode` (migrations 015, 035, 036), desired/actual state, per-runtime `params` JSONB.
- `strategy_versions` exists but has **zero code references**.
- Ten modules write `strategies` with raw SQL; the only repository abstraction is `runtimeDesiredStateRepository.js`.
- Backtest uses a different adapter path (`packageStrategyPort`/`StrategyAdapter`) that calls `_attachRuntime`, `onBar`, `destroy` directly.

### 2.5 Repository-record conflicts to resolve before planning

1. Roadmap P4/P5 (`LATER`) vs code where legacy files are already gone.
2. Decisions log says `utils/strategy` removed; roadmap says repatriation pending.
3. Workspace closeout says CodeMirror; code uses Monaco (`front_end_next/package.json:14,18`).
4. Package `AGENTS.md` and `KNOWN_ISSUES` cite `plans/Audit/worker-pool-cost-scaling-analysis.md`; the file is **not present**.
5. `plans/STATUS.md` is explicitly superseded but still contains the only task-board vocabulary some agents might follow.

**Consequence:** Owen must reconcile records first (see §12, R0). This research does not edit the roadmap.

---

## 3. Syntax assessment

### 3.1 What the authoring language actually is

A strategy is a CommonJS module exporting one class extending `Strategy`:

- **Statics:** `symbols`, `timeframe`, `lookback` (≤100,000), `params`, `indicators`.
- **Hooks:** `onStart(ctx)`, `onBar(ctx, bar)`, `onTick(ctx, tick)`, `onFill(ctx, fill)`, `onStop(ctx)`.
- **Context:** persistent, mutated in place; properties `symbol/price/close/time/isBar/barTime/position/engine/params/state/indicators/ta/util/go`; methods `hasBars`, `requireBars`, `plot`, `mark`, `flat`; commands `go.long/short/scale/protect`.
- **Instance surface:** entries/exits/flips, `series`, `pos`, `sizePosition`, `updateParams`, state/plot accessors, convenience aliases.
- **Helpers:** `ctx.ta` (7 functions), `ctx.util` (2 functions).
- **Params:** types `integer|number|float|boolean|string|array|object`; constraints `default,min,max,minimum,maximum,step,enum,required,minLength,maxLength,pattern,label,description`.
- **Indicators:** `{ type, periodKey?, period?, source? }`; 50 registry types.

This is idiomatic JavaScript, not a DSL. Loops, conditionals, expressions, and modules are ordinary JS subject to the AST scanner. There are no custom block/keyword semantics to specify.

### 3.2 Confirmed defects and inconsistencies

| # | Finding | Evidence |
|---|---|---|
| S1 | Manifest advertises 11 nonexistent methods + 6 wrong-owner/signature entries (17 misleading). | `StrategyManifest.js:7-288`; absent in `Strategy.js`, `RuntimeUtils.js`, `ta.js` |
| S2 | `safeRule` is required by validator `UNGUARDED_THROW` but does not exist; the rule is unfixable. | `StrategyValidator.js:308-311` |
| S3 | Validator's indicator checks scan `this.indicators.X`; the real surface is `ctx.indicators`. | `StrategyValidator.js:191` vs `ContextBuilder.js:31` |
| S4 | Validator requires literal `isWarmedUp()`; canonical template uses `ctx.hasBars/requireBars`, so the template always warns. | `StrategyValidator.js:314-317`; `strategyTemplate.txt` |
| S5 | Validator rejects empty symbols; runtime/compiler explicitly allow dynamic binding. | `StrategyValidator.js:96`; `Strategy.js:140-143`; `strategyCompiler.js:132-134` |
| S6 | Entrypoint validation is vacuous: the base class defines all candidate entrypoints; `next` is accepted but never called. | `StrategyManifest.js:5`; `Strategy.js:421-436`; `strategyCompiler.js:228` |
| S7 | `required` is enforced only by `resolveParams`, not by `updateParams`/`applyPatch`. | `params/resolve.js:56`; `params/patch.js` |
| S8 | `hasBars/requireBars` manifest signatures contradict implementation and API.md. | `StrategyManifest.js:24,31` vs `ContextBuilder.js:43,49` |
| S9 | `ctx.go.protect` returns `{intent:"PROTECT"}` but `PROTECT` is not a canonical `INTENTS` value and bypasses signal normalisation. | `ContextBuilder.js:89-92`; `config/constants.js:24-28` |
| S10 | No async policy: scanner permits `async`; a returned Promise is truthy and gets stamped as a signal. | `utils/security.js`; `Strategy.js:407-412` |
| S11 | User hook exceptions are not caught in `_processData`; only `onFill`/`onStop` wrappers are guarded. | `Strategy.js:349-414` |
| S12 | `ctx.engine.barsReceived` is 0/1, not a counter; `barsReceived` reads as telemetry of one packet. | `ContextBuilder.js:117` |
| S13 | Two position truths: `ctx.position` from local manager vs `pos()` from broker snapshot. | `ContextBuilder.js:105-112`; `Strategy.js:460-473` |
| S14 | Alias sprawl: 5 declared hooks but 8 callable dispatch names (`onMarketData`, `generateSignal`, `_processData`, …). | `Strategy.js:269-436` |
| S15 | Stale `.kilo/skills` describe `BaseStrategy`/`IndicatorAdapter` layering that no longer exists. | `.kilo/skills/strategy-dsl-engine/SKILL.md`, `architecture-invariants/SKILL.md` |

### 3.3 Syntax verdict

The base is good: class-based, typed params, declarative indicators, a persistent context, and a 5-hook lifecycle. What is missing is a **published, enforced specification**. The recommended standard is a normative document + generated manifest + validator aligned to it, not a new language. Each hook should have one signature, one call timing, one error contract. Aliases should be explicitly deprecated rather than silently accepted.

---

## 4. Runtime assessment

### 4.1 Lifecycle as implemented (live path)

1. **Compile:** `strategyLoader._compileToClass` → security scan → file verification → compiler → class.
2. **Construct:** `new StrategyClass()` → `assertSafeInstance` → symbol rescope → `resolveParams` → state restore.
3. **Boot:** reserve → provider resolve → broker create/init → commit → `_attachRuntime` → state-flush callback.
4. **Warmup:** `RuntimeLifecycle._warmup` fetches history and calls **only** `dataManager.ingestBar`.
5. **Subscribe:** `MarketFeed.subscribe` (provider connect; lazy `feed.start()`).
6. **Activate:** ownership re-check → ACTIVE → `STRATEGY_START`.
7. **Dispatch:** bus tick → `MarketFeed._feedRuntime` → `instance.onMarketData` → `Strategy._processData` → first packet fires `onStart`, then `onBar`/`onTick` → signal → `broker.handle`.
8. **Stop:** `RuntimeLifecycle.terminate` → STOPPING → unsubscribe → `destroy()` (`onStop`) → broker destroy → registry delete → STOPPED.
9. **Recovery:** crash → ERROR → STATE_CHANGED → retry with backoff → stop + restart.

Backtest does not use this path; it uses `StrategyAdapter` and calls `onBar` directly.

### 4.2 Confirmed runtime defects

| # | Defect | Evidence | Confidence |
|---|---|---|---|
| R1 | Warmup error path references `dataConnectionSnapshot`, a `boot()` local, from `_warmup()` → `ReferenceError`; a provider failure aborts boot instead of cold-starting. | `RuntimeLifecycle.js:103` vs `:649` | CONFIRMED (code) |
| R2 | `onFill` is never dispatched by the host; the wrapper exists, no caller. | `Strategy.js:279-286`; grep shows no `.onFill(` call | CONFIRMED |
| R3 | `engine.stop()` does not terminate runtimes, clear recovery timers, or detach bus listeners. | `engine/core/engine.js:823-835` | CONFIRMED |
| R4 | `engine.restart()` stops `MarketFeed` but `start()` never restarts it; live delivery can remain dead. | `MarketFeed.js:127`; `engine.js:841-846` | CONFIRMED (code path) |
| R5 | Duplicate `STATE_CHANGED`/`SETTINGS_UPDATED` listeners accumulate per start/init; masked by `maxListeners=1000`. | `engine.js:110`; `strategyLoader.js:144`; `events/bus.js:7` | CONFIRMED |
| R6 | Recovery backoff timers survive stop and can reboot a runtime after shutdown. | `engine.js:287-291,462-466` | CONFIRMED |
| R7 | Warmup does not pre-roll indicators; `ctx.indicators` can be cold at ACTIVE. | `RuntimeLifecycle.js:608-657`; `IndicatorManager.js:50-70` | CONFIRMED |
| R8 | Two warmup implementations with different semantics (hooks/cache vs data-only). | `engine.js:641` vs `RuntimeLifecycle.js:608` | CONFIRMED |
| R9 | F-1: 2 s dispatch timeout does not cancel the losing call; a timed-out hook continues and the next tick can overlap. A synchronous blocking hook cannot be preempted. | `MarketFeed.js:437-448` | CONFIRMED |
| R10 | Broker I/O is awaited inline in tick dispatch; the concurrency queue is not on the live path. | `MarketFeed.js:470` | CONFIRMED |
| R11 | SEC-03: worker `LOAD_STRATEGY` compiles without `validateStrategyCode`, hash check, or `assertSafeInstance`; pool default-enabled in production. | `strategyWorker.js:60-80`; `workerPool.js:41-47` | CONFIRMED |
| R12 | Dual registry: worker-private `activeStrategies` vs `RuntimeRegistry`. | `strategyWorker.js:16` | CONFIRMED |
| R13 | No in-flight-tick drain on stop; a tick inside `_feedRuntime` can `broker.handle` after `destroy()`. | `MarketFeed.js:410-470`; `RuntimeLifecycle.js:837-846` | SUSPECTED |
| R14 | `state.flush()` is fire-and-forget in `destroy()`; terminate can report success before state lands. | `Strategy.js:343-345` | CONFIRMED (non-awaited); data-loss impact SUSPECTED |
| R15 | `stopStrategy` schedules a 5-minute non-`unref`'d eviction timer. | `strategyLoader.js:827-833` | CONFIRMED (low) |

**Already fixed in this checkout:** recovery result check and runtime-identity mapping (P0-1/P0-2). B9 stop-request marker is implemented but not execution-verified.

### 4.3 Concurrency and recoverability

- The strategy hook path is synchronous, but the host wraps each dispatch in `Promise.resolve().then(...)` + `Promise.race`. The bus is a bare `EventEmitter` that ignores returned promises, so a slow async tick can overlap the next one, mutating the same persistent `ctx` and potentially emitting duplicate signals.
- Crash isolation is try/catch + ERROR state + disable after repeated crashes; the only real isolation (worker pool) is dormant and currently bypasses the scanner.
- Persisted: desired runtime state, strategy runtime params/state, compile cache. **Memory-only:** recovery counters/backoff/snapshots, crash counters, circuit breakers, reservations, start/stop in-flight sets, plot buffer, history, indicator state, undo of in-flight flush. A hard crash can lose state written since the last flush; a crash after registry removal is unrecoverable.

### 4.4 Runtime verdict

The live path is functional but not contract-correct. Two advertised features are effectively absent (`onFill`, warmed indicators), shutdown/restart is unsafe, and overlap isolation relies on a timeout that cannot cancel. Before publishing a manifest, the runtime must either implement the advertised hooks or stop advertising them.

---

## 5. Performance assessment

### 5.1 What is measured

| Script | Measures | Key limitation |
|---|---|---|
| `bench/bar-close-benchmark.js` | Map vs dense indicator dispatch (14 types, 200k bars ×7) | Compares container iteration, not legacy algorithms; bypasses ctx/signals/engine; **orphaned** (package scripts point at tick-throughput) |
| `bench/tick-throughput.js` (worktree) | Indicator update + frame + store (10 types) | No ctx/signal path; no threshold; one baseline artifact |
| `bench/tick-throughput.js` (HEAD) | `Strategy.onTick` in-package (3 types, 120k ticks) | No GC control; high run variance |
| `bench/memory-smoke.js` | Retained heap | Rewritten in worktree; recorded 9,768 B no longer reproducible |
| `scripts/bench/engine-micro-bench.js` | 8-symbol `onTick` batch p50/p95 | Batch averages, no engine components, no artifact |
| `ContextBuilder.test.js` "zero-allocation" | 50k updates | Heap growth is computed but **not asserted**; no GC in Jest |

Recorded package-level figures: ~132,780 bars/s (worktree baseline) and ~316,953 ticks/s (`tick-throughput-baseline.json`, median 0.003155 ms/tick). These are package microbenchmarks, not engine throughput.

### 5.2 Confirmed hot-path allocations

- `Frame.load` builds a 7-element array and coerces numbers per packet; `frame.toPacket()` allocates an object per packet.
- Candle close allocates `{...active}`, a new active candle and a result object; `getActiveCandle()` clones and is called from the feed every tick.
- Candle-based strategies allocate `{ ...result.candle, symbol }` per closed bar.
- `updateParams` returns a fresh object on its "no-op fast path", contradicting its own allocation comment.
- Engine: `Promise.race` + `setTimeout` per tick, await chain, `forSymbol().filter([...])`, packet object plus two bus payload spreads.
- Unchanged ticks are allocation-free via a frozen singleton — a genuine positive.

### 5.3 Claim vs evidence

| Claim | Status |
|---|---|
| "Zero-allocation hot path" | **Unsupported** — allocations above; benchmarks record GC |
| "Persistent ctx, no EventEmitter in `_processData`" | Supported within the package (PlotBuffer defers via microtask) |
| "Incremental O(1) indicators" | **Partial** — incremental per bar, but O(period) types exist (ADX, ALMA, CCI); 12/50 self-labelled O(1); reseed is O(history) |
| "High throughput" | **Unverified** — package figures only; no engine figure |
| Dense dispatch ~16.6% faster | **Partial** — dispatch microbenchmark only; docs themselves say not to claim 2.5× |
| 9,768 B retained memory | **Partial** — from a since-rewritten script; retained ≠ zero-allocation |
| Worker pool ~2,370× penalty, ~40 MB/fork | **Unverifiable** — cited analysis file is absent |
| "0.873 µs/tick, negative heap growth" | **Unsupported stale claim** — no artifact; linked test asserts no heap bound |

### 5.4 End-to-end latency

**None exists.** No script times `MarketFeed._feedRuntime`, broker handling, bus, or WebSocket delivery; `performance.now` does not appear in `engine/`. P6 explicitly requires a latency benchmark before dead-pipeline removal, so this gap blocks roadmap work as well as API claims.

### 5.5 Additional defect

When a bar reaches a strategy that defines only `onTick`, `_processData` builds context twice with the same indicator frame, advancing indicators **twice** per bar (`Strategy.js:395-401`; `ContextBuilder.js:136`). Bar-close benchmarks therefore understate live bar cost. This should be measured and fixed before quoting performance.

---

## 6. Methods assessment

### 6.1 Method registry (truth vs manifest vs docs)

**Actually implemented and correctly described:** `entryLong/entryShort/exitLong/exitShort/exitAll/flipToLong/flipToShort`, `series`, `pos`, `sizePosition`.

**Implemented but absent from the manifest:** `onTick/onBar/onMarketData/onStart/onStop/onFill` (entrypoints array only), `buy/sell/exit/long/short/close`, `getActiveCandle`, `getLatestCandle`, `getPlotDelta`, `updateParams`, `getStateSnapshot`, `resetState`, `destroy`, `applyFlip`, `isWarmedUp`, `getLookbackWindow`, `getAccountSnapshot`.

**Manifest entries with no implementation (11):** `resolveSymbol`, `oncePerBar`, `safeRule`, `describe`, `logDecision`, `logSignal`, `logGuard`, `above`, `below`, `between`, `pctChange`.

**Manifest entries with wrong owner/signature (6):** `hasBars` and `requireBars` (ctx-only, different argument order), `crossover`, `crossunder`, `rising`, `falling` (ta-only; manifest invents an `opts` argument).

**Phantom entrypoint:** `next` is advertised and accepted by validation/compiler but never invoked.

**Missing ctx members in the manifest:** `ctx.symbol`, `ctx.close`, `ctx.time`, `ctx.isBar`, `ctx.engine`, `ctx.plot`, `ctx.mark`, `ctx.hasBars`, `ctx.requireBars` — several of which the canonical template uses.

**Indicator drift:** the manifest derives 120+ entries from the `technicalindicators` npm package; the runtime registry exposes 50 types. Some registry types (e.g. ConnorsRSI, Choppiness, Hurst, FDI, AnchoredVWAP, Keltner/Donchian) are not in `technicalindicators`; most `technicalindicators` entries are not valid `static indicators` types. The validator checks the wrong catalogue.

**Dead references in the dead pipeline:** `SignalGenerationEngine` calls `setPositionsSnapshot()` (only `_syncPositionSnapshot` exists) and `this.logGuard()` (undefined). Both are guarded/harmless only because that pipeline is unreachable.

### 6.2 Classification

| Class | Methods |
|---|---|
| Canonical | 5 hooks, `ctx` members, signal helpers, `series/pos/sizePosition`, `updateParams`, plot/state accessors |
| Compatibility aliases (document, deprecate) | `buy/sell/exit/long/short/close`, `onMarketData/generateSignal`, `resetState` |
| Internal (exclude from API) | `_processData`, `_attachRuntime`, `_createSignal`, `_resolve*`, `_syncPositionSnapshot` |
| Advertised but absent (remove or implement) | 11 listed above |
| Misattributed (move to `ctx`/`ta`) | 6 listed above |
| Phantom | `next` |

**Verdict:** the only truthful machine-readable list today is `getStrategyApi(instance)` (`__corexApi`), and it carries no categories, signatures, docs, or versioning. A manifest must be *derived* from that surface plus explicit metadata — never hand-duplicated.

---

## 7. Settings and delegation

### 7.1 What is sound

The parameter subsystem is the strongest part of the package:

- Static declaration collection up the class hierarchy.
- Type inference and normalisation (`minimum/maximum` aliases).
- Validation of integer/number/boolean/string/array/object, enum, min/max, step (snap then bound), string length/pattern, `required` at resolve time.
- Resolution order **default < saved < runtime override** with a `provenance` map.
- Unknown override keys are typed errors (`PARAM_UNKNOWN`); stale saved keys are warnings and dropped (`PARAM_STALE`).
- Schema-aware patching rejects unknown keys; strict mode throws a `ConfigError`.
- Schema serialisation supports the frontend's parameter panel, which is genuinely schema-driven.

### 7.2 Confirmed gaps

| # | Gap | Evidence |
|---|---|---|
| G1 | Resolved provenance is computed at start and then discarded; audit cannot reconstruct why a value won. | `strategyLoader.js:635-646` |
| G2 | Two persistence scopes for the same concept: `strategies.runtime_params` and `strategy_runtimes.params`; hot patch updates memory and strategy scope but not the runtime row, so runtime params go stale until restart. | `strategyLoader.js:483-502,849-858`; migration 015 |
| G3 | `user_engine_settings` are merged without validation; `settingsController.validateBody` exists but is never applied. | `userEngineSettingsService.js`; `settingsController.js:28` |
| G4 | `maxConcurrentStrategies` and risk limits are written but read nowhere in `engine/` — declared, unenforced. | settings services; grep shows no consumers |
| G5 | Broker settings are freeform-merged; only connector schemas are typed. | `connectionsService.js:8-66` vs `settingsController.js:443-478` |
| G6 | `required` is not enforced by `updateParams`/`applyPatch` (see S7). | `params/patch.js` |
| G7 | Scope vocabulary in `AGENTS.md` §6.9 (global/environment/user/account/strategy/symbol/broker/runtime) is not represented in one typed settings envelope. | no such abstraction found |

### 7.3 Delegation model (as implemented)

- **Global/infra:** `system_settings` via `configService`; env for secrets/ports.
- **User:** `user_engine_settings` (unvalidated).
- **Account/broker:** `user_broker_settings.config` + connector schemas.
- **Strategy:** `strategies.runtime_params` + `schema`.
- **Runtime:** `strategy_runtimes.params` (JSONB).

There is no single object that answers "who owns this setting, what type is it, what are its bounds, what is the effective value and provenance, and when does a change apply?" That object is required for the standard.

**Verdict:** keep the parameter engine; formalise a **settings envelope** with explicit scope, type schema, validation, persistence location, apply semantics (immediate / next start / explicit reload), and audit. Do not build a second configuration framework (roadmap L4).

---

## 8. Manifest specification (proposed authoritative contract)

The manifest should become the single contract consumed by the runtime, validator, engine, and editor. It must be **derived** from the real prototype + registry, **versioned**, **deterministic**, and **frozen** at publish.

### 8.1 Required top-level fields

```
contract        "corex.strategy"
apiVersion      semantic version of the authoring contract (e.g. 1.0.0)
packageVersion  corex-strategy-engine version
protocol        lifecycle protocol identifier
capabilities    { candleBased, tick, fills, plots, marks, state, multiSymbol: false }
limits          { lookbackMax: 100000, backtestCandles: 5000, modes: [Backtest,Paper,Live] }
hooks           [{ name, signature, timing, required, errorPolicy }]
methods         [{ name, kind: instance|ctx|ta|util, signature, category, since, deprecated? }]
ctx             { properties: [...], methods: [...], commands: [...] }
params          { dialect, types, constraints, patchSemantics, unknownKeyPolicy }
indicators      [{ id, aliases, outputs, sourceFields, readiness, costClass, status }]
validation      { codes: [...], warnings: [...], docsRef }
security        { sandboxed: false, scanner: "engine/ast", knownLimits: [...] }
docs            { authoringGuide, apiReference }
```

### 8.2 Rules

1. **One source:** method list generated by `getStrategyApi` + a small declarative metadata file (category/signature/docs) that must cover every generated method; a test fails if the two sets differ.
2. **Indicator list from the runtime registry**, not from `technicalindicators`; include aliases and correctness status (the 20 known divergences).
3. **No `generatedAt` in the contract body**; serve version/ETag separately so diffs and caching are stable.
4. **Compatibility:** `apiVersion` gating for strategy source; a strategy may declare the API version it targets; the engine rejects incompatible versions with a typed diagnostic.
5. **Validation parity:** every manifest method/ctx member has a validator rule or an explicit "unvalidated" marker; no rule may reference a member absent from the manifest.
6. **Consumers:** frontend fetches the manifest (authenticated), registers Monaco completion/hover from it; engine validation imports the same data; docs generation uses it.
7. **Truth gate:** CI test asserts every manifest entry resolves on a probe instance / registry; every advertised hook has a host call site.

### 8.3 What must not be in the manifest

- Internal methods (`_processData`, `_attachRuntime`, `_createSignal`).
- Phantom entrypoints (`next`).
- Indicators that `static indicators` cannot instantiate.
- Frontend-only inventions (`buy/sell/ema/rsi/macd` as globals).

---

## 9. Frontend integration

### 9.1 Current state

- Editor: **Monaco** (`@monaco-editor/react` + `monaco-editor`) in `front_end_next`; custom theme, JS language, server-derived markers.
- Diagnostics: authoritative server compile/validate; markers with line/column; save guarded by `baseUpdatedAt` (409 stale).
- Parameters: rendered from the server-published schema; local coercion only for UX.
- Runtime/logs/plots: WebSocket; no polling for live data (reconciliation polling exists for runtime lists/backtest jobs).
- API client: real Axios instance with Bearer interceptor.

### 9.2 Confirmed gaps

| # | Gap | Evidence |
|---|---|---|
| F1 | **No CoreX-aware completion or hover.** No completion provider, no extra libs; only Monaco JS defaults. | `front_end_next/src` grep; `CodeEditor.tsx` |
| F2 | The manifest endpoint exists (`GET /api/strategies/manifest`, authenticated at `server.js:63`) but **no frontend consumes it**. | `strategyController.js:114-116`; zero client calls |
| F3 | Manifest omits members the template uses (`ctx.plot`, `ctx.mark`, `ctx.time`, etc.). | `StrategyManifest.js` vs `strategyTemplate.txt` |
| F4 | Legacy `front_end` hardcodes `buy/sell/log/isLong/isShort/ema/rsi/macd` completions and help — none exist in the engine. | `EditorPanel.tsx:130-152`; `StrategyView.tsx:920-928` |
| F5 | Legacy client declares `getManifest` against a nonexistent `/:id/manifest` route and never calls it. | `front_end/src/api/strategies.ts:9` |
| F6 | Monaco's TS semantic diagnostics are unconfigured in `front_end_next` (and explicitly minimized in legacy), so false undefined-symbol noise is possible. | `CodeEditor.tsx`; `EditorPanel.tsx:125-128` |
| F7 | Workspace closeout record claims CodeMirror and chunking that do not match the Monaco code. | `plans/tasks/STRATEGIES-WORKSPACE-CLOSEOUT.md` vs `package.json:14,18` |
| F8 | Manifest indicators (120) vs runtime (50) would produce completions that cannot run if wired as-is. | `StrategyManifest.js:324-331`; `IndicatorRegistry.js` |

### 9.3 Verdict

`front_end_next` is the authoritative UI and already behaves correctly as a server-authoritative client. The missing link is a truthful manifest plus a completion/hover provider. The legacy `front_end` should be frozen or removed from runnable paths; it teaches an invalid API. Do not wire Monaco to the current manifest until §8 is satisfied.

---

## 10. Recommended architecture (target)

### 10.1 Layers

```
┌─────────────────────────────────────────────────────────────┐
│ Frontend (Monaco)                                           │
│  completion · hover · diagnostics · params panel            │
└───────────────────────▲─────────────────────────────────────┘
                        │ GET /api/strategies/contract (versioned)
┌───────────────────────┴─────────────────────────────────────┐
│ Contract service (engine)                                   │
│  serves manifest · validates source · maps diagnostics      │
└───────────────────────▲─────────────────────────────────────┘
                        │ same registry
┌───────────────────────┴─────────────────────────────────────┐
│ corex-strategy-engine (domain truth)                        │
│  Strategy · ctx · params · indicators · introspection       │
│  → derives method/ctx/indicator registry                    │
└───────────────────────▲─────────────────────────────────────┘
                        │
┌───────────────────────┴─────────────────────────────────────┐
│ Runtime (engine)                                            │
│  compile · boot · warmup(+indicators) · dispatch · fills    │
│  · stop/recovery · single registry                          │
└─────────────────────────────────────────────────────────────┘
```

### 10.2 Decisions

1. **One truth, derived.** The package owns a runtime registry of methods/ctx/indicators. The manifest is generated, not hand-written. A CI parity test is mandatory.
2. **One dispatch contract.** Host calls `onMarketData`; hooks remain the five. `next` and dead entrypoints are removed from validation. `generateSignal` is either documented as a compatibility alias with a removal date or removed.
3. **Fills are real or removed.** Implement the `ORDER.FILLED → instance.onFill` bridge, or remove `onFill` from the contract until implemented. Do not advertise dead hooks.
4. **Warmup is one owner** (`RuntimeLifecycle`) and must ingest history **through the indicator pipeline**, so `ctx.indicators` is warm at ACTIVE. Legacy `warmupStrategy` is deleted after the E5 decision.
5. **Settings envelope.** Keep `params/`; add scope/type/validation/apply/audit metadata. One write path per scope. Runtime-scope params must be persisted when hot-patched.
6. **No DSL** (L3). The syntax spec is normative documentation of idiomatic JS + declared surface, enforced by the validator.
7. **Security claims stay honest.** No sandbox claim. SEC-01 (process escape) and SEC-03 (worker bypass) remain open blockers for untrusted strategies; the worker pool is not a supported execution path until its registry and scanner gaps are fixed.
8. **Performance is measured, not asserted.** Add an end-to-end harness and correct claims in `AGENTS.md`/docs; no "zero-allocation"/"O(1)" blanket statements.

### 10.3 Non-goals

- New authoring language or DSL.
- Moving execution/risk/persistence into the package.
- A second runtime ledger or worker registry.
- Live-mode enablement as part of this work.
- Multi-symbol aggregation inside one runtime.

---

## 11. Migration strategy

### 11.1 Retain

- `Strategy` + `ContextBuilder` persistent context.
- `params/` pipeline and schema serialisation.
- 50-indicator registry and lazy loading.
- Server-authoritative validation and Monaco editor.
- `RuntimeRegistry` as the single runtime owner; broker abstractions; 5,000-candle limit; runtime identity.
- Forward-only lifecycle vocabulary.

### 11.2 Rewrite

- `StrategyManifest.js`: from hand-maintained lists to a generated contract with metadata overlay and versioning.
- `StrategyValidator.js`: align to real surface; remove `safeRule`, literal `isWarmedUp`, empty-symbol rejection; fix indicator scan to `ctx.indicators`; resolve `next`.
- Warmup: one implementation, indicator-aware.
- Frontend completion/hover: manifest-driven Monaco providers.
- Performance harness: end-to-end dispatch and allocation measurement.

### 11.3 Migrate

- Any out-of-repo strategies importing retired `@utils/BaseStrategy` (UNKNOWN count; requires DB/disk inspection with Owen).
- Runtime-scope params into the single persistence path.
- Legacy settings into typed, validated envelopes.
- Existing stored strategies: compile-check every row before any validator tightening (P5 gate).

### 11.4 Remove (only after gates)

- Dead `signalAdapter`, unreachable `runPipeline`/`SignalGenerationEngine` (D1/P6 evidence first).
- Legacy `warmupStrategy` (E5 decision).
- Deprecated `validateAndExtractClass` if truly unused.
- Legacy `front_end` from runnable paths (product decision).
- Phantom manifest entries and `next`.
- Stale claims in docs (`zero-allocation`, worker-pool citation, CodeMirror record).

### 11.5 Preserve

- Uncommitted work in the dirty tree; no destructive git operations.
- All audit history; superseded records get headers, not deletion.
- Backtest adapter path until its own migration is approved.

---

## 12. Implementation roadmap (proposed; not scheduled)

> Per roadmap rules, these are proposals. They do not receive IDs, task files, or authorization until Owen approves. The two-workstream limit still applies.

| Phase | Scope | Depends on | Acceptance evidence |
|---|---|---|---|
| **R0 — Record reconciliation** | Reconcile roadmap P4/P5, decisions log, closeout (CodeMirror), missing audit file; record the dirty-tree baseline | Owen approval | Updated roadmap/decision entries; no code change |
| **R1 — Contract truth** | Generated method/ctx/indicator registry; versioned manifest; CI parity test; remove phantoms; resolve auth/serve route | R0; P3/P5 state confirmed | Manifest every entry resolves; no `next`; 50 indicators match; tests |
| **R2 — Runtime contract correctness** | `onFill` bridge or removal; indicator-aware warmup; single warmup owner; stop/restart lifecycle; listener/timer cleanup; in-flight drain; double-indicator-advance fix | R1 (contract decisions) | Lifecycle tests: fills observed, warm indicators at ACTIVE, stop leaves no timers/listeners, restart delivers ticks |
| **R3 — Settings envelope** | Typed scope schema; audit/provenance persistence; runtime param persistence on hot patch; validate user/broker settings; enforce or remove declared limits | R1 | Validation tests; restart preserves effective params; audit rows |
| **R4 — Syntax spec + validator** | Normative authoring spec; validator aligned; deprecate aliases; define error contract and async policy | R1 | Template validates with zero warnings; stored strategies compile (DB evidence) |
| **R5 — Frontend consumption** | Monaco completion/hover from manifest; diagnostics mapping; remove legacy hardcoded API; freeze legacy UI | R1, R4 | Browser acceptance: completion matches contract; no phantom suggestions |
| **R6 — Performance baseline** | End-to-end dispatch harness; allocation probe; correct claims; P6 latency evidence | R2 | Recorded artifacts, machine/runtime, repeatability |
| **R7 — Dead-path retirement** | Remove/replace dead pipeline, worker path or isolate; single warmup; dead manifest code | R2, R4, R6 | Reference check; full suite; no dual registries |
| **R8 — Boundary enforcement** | Dependency rules for package purity and manifest consumers | R1, R7 | madge/dependency-cruiser rules green |

### Sequencing rationale

- **Contract before consumers:** wiring Monaco or validation to the current manifest would ship broken suggestions.
- **Runtime before performance:** measuring a lifecycle that drops fills and cold-starts indicators produces misleading numbers.
- **Settings before UI:** the parameter panel already works; the gaps are scope/validation/persistence, which are server-side.
- **Cleanup last:** dead paths are evidence, not just noise; remove them only after the reference check and latency benchmark required by P6/D1.

### Proposed backlog entry (for Owen's approval)

> **STRAT-API — Strategy API standardization (research → implementation)**  
> Evidence: this document. Scope: generated contract, runtime lifecycle correctness, settings envelope, validator/syntax spec, frontend consumption, performance baseline. Non-goals: DSL, live enablement, package extraction. Risk: high (touches runtime hot path, validation, and public authoring surface). Requires: R0 record reconciliation; P5 compile-all evidence; SEC-01/SEC-03 threat-model decision before any untrusted execution claim.

---

## Appendix A — Evidence index (primary sources)

- Rules/roadmap: `AGENTS.md` §§6–7, `plans/ROADMAP.md`, `plans/decisions.md`, `plans/KNOWN_ISSUES.md`, package `AGENTS.md`.
- Contract: `packages/corex-strategy-engine/{index.js,docs/API.md,docs/AUTHORING_GUIDE.md,docs/ARCHITECTURE.md,docs/KNOWN_ISSUES.md}`; `src/{Strategy.js,ContextBuilder.js,StrategyIntrospection.js,StrategyRuntimeUtils.js,validation/StrategyManifest.js,validation/StrategyValidator.js,params/**}`.
- Runtime: `engine/strategyLoader.js`, `engine/core/loader/StrategyLoader.js`, `engine/core/engine.js`, `engine/core/runtime/{RuntimeLifecycle.js,RuntimeRegistry.js,SymbolBinder.js}`, `packages/corex-market-data/src/MarketFeed.js`, `engine/services/strategyCompiler.js`, `engine/routes/strategyController.js`.
- Persistence: `db/migrations/{002,003,009,010,015,016,017,018,022,024,035,036}`, `engine/services/runtimeDesiredStateRepository.js`.
- Frontend: `front_end_next/src/features/strategies/**`, `front_end_next/src/core/api/**`, `front_end/src/components/strategies/EditorPanel.tsx`, `front_end/src/views/StrategyView.tsx`.
- Performance: `packages/corex-strategy-engine/bench/**`, `scripts/bench/engine-micro-bench.js`, `test/ContextBuilder.test.js`.

## Appendix B — Explicit unknowns

1. Production migration state (035/036) and whether all stored strategies compile under the current contract.
2. Out-of-repo strategies still importing retired `@utils/BaseStrategy`.
3. Whether the dormant worker pool is enabled in any deployed environment.
4. Real-provider overlap frequency and live-broker (MetaApi) fill behaviour.
5. Whether `strategy_versions` and `validateAndExtractClass` are used by external tooling.
6. Whether legacy `front_end` is deployed/used by anyone.
7. Whether Monaco's default TS worker currently flags strategy globals in practice.
8. Provenance and reproducibility of historical performance numbers.

## Appendix C — Corrections to delegated findings

- The `/api/strategies` router (including `/manifest`) **is** behind `authGuard` (`engine/server.js:63`); the route file itself does not add a guard.
- The current editor is **Monaco**, not CodeMirror; the 2026-11-27 closeout record is stale on this point.
- Manifest counts reconciled: 40 entries = 23 truthful + 11 absent + 6 wrong-owner/signature; `next` is an extra phantom entrypoint.
- No `utils/strategy`, `BaseStrategy`, `StrategyContract`, or `adapt()` exists in this checkout; related roadmap rows are stale.
