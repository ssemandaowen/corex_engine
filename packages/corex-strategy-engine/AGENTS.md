# AGENTS.md — corex-strategy-engine

Package: `corex-strategy-engine` — Declarative strategy base class, ContextBuilder, IndicatorManager, ta/util helpers, PlotBuffer, and StrategyValidator.

## Conventions
- Node.js >= 18. CommonJS modules (`require`/`module.exports`).
- Tests: `npm test` runs `jest --passWithNoTests --testTimeout=20000`. All specs in `test/**/*.test.js`.
- Path aliases via `moduleNameMapper` in `package.json` jest config: `@root`, `@core`, `@utils`, `@config`, `@events`, `corex-broker-contract`, `corex-strategy-engine`.

## Architecture

### Locked Principles
- **Zero-allocation hot path**: `ContextBuilder` reuses a single persistent `_ctx` object across packet evaluations rather than instantiating new objects on every tick.
- **Fixed 5-hook lifecycle**: `onStart`, `onBar`, `onTick`, `onFill`, `onStop`. Do not add new lifecycle hooks without explicit architectural approval.
- **No EventEmitters in hot path**: `_processData` and `updateForPacket` must remain synchronous and must not instantiate or emit EventEmitters to preserve high throughput.
- **Incremental O(1) indicator updates**: Indicators update incrementally per tick/bar rather than re-calculating entire historical lookback series.

### Core Modules
- `src/Strategy.js` — Base strategy class handling lifecycle, parameters, position state, data ingestion, and signal generation.
- `src/ContextBuilder.js` — Constructs and updates persistent `ctx` execution context.
- `src/IndicatorManager.js` & `src/IndicatorRegistry.js` — Dispatches and updates incremental indicator state.
- `src/StrategyDataManager.js` & `src/SoACandleStore.js` — Bounded history ring buffer for price bars.
- `src/PlotBuffer.js` — Bounded ring storage for `ctx.plot()` series data and `ctx.mark()` event markers.
- `src/StrategyStateStore.js` — Key-value state persistence store.
- `src/Position.js` — Strategy-level position representation.
- `src/ParamSchema.js` — Strategy parameter collection, schema conversion, patching, and serialization.
- `src/ta.js` & `src/util.js` — Technical analysis and utility helper functions.
- `src/validation/StrategyValidator.js` & `src/validation/StrategyManifest.js` — Static AST and structure verification tools.

## Boundaries (do not violate without asking Owen)
- **No broadcaster / engine coupling**: `corex-strategy-engine` is a pure-logic package. WebSocket broadcasting, event bus wiring, and runtime interval polling are strictly owned by `engine/` (`RuntimeRegistry.js`, `broadcaster.js`). Do not import `broadcaster.js` or `engine/` services into this package.
- **No per-tick I/O or heap allocation in the hot path**: Keep `_processData` and `updateForPacket` allocation-free.
- **No EventEmitters in packet processing**: Do not instantiate or emit EventEmitters inside `_processData`.
- **No network or blocking calls**: Strategy execution must remain strictly synchronous during `onTick` and `onBar`.
- **No broker capability in strategy objects**: Never attach or store a broker/driver reference on a strategy instance, including private-by-convention properties. Runtime hosts may supply only immutable, minimal account/position snapshots. Strategy code returns intents; it never submits orders directly.

## Human verification required
- **Worker Pool / Concurrency Model** (`engine/modules/strategyRuntime/workerPool.js` + `engine/workers/strategyWorker.js`): The mechanism is **present but dormant**; the "fully implemented and functional" claim is **unverified** (R0, 2026-12-12). It is never invoked from any HTTP route, `RuntimeLifecycle`, or any live execution path, and it therefore has not been verified end-to-end under live load. It is dormant deliberately, not unfinished: empirical measurement is cited as a **~2,370x per-tick latency penalty** and a **~40 MB per-fork memory floor**, which would make it the wrong tool for the live trusted-strategy hot path. The cited `plans/Audit/worker-pool-cost-scaling-analysis.md` is **not present** in the repository as of 2026-12-12 and has no Git history; those figures are **unverified** and must not be cited as evidence until the artifact is restored.
  - **Intended future scope:** the current worker pool may inform a future OS-level sandbox host for untrusted/third-party code, but it is **not itself a sandbox**. It is an ordinary child process with inherited host privileges, shares one process across strategies and maintains a separate private strategy map. Do not enable or wire it into runtime until SEC-01 provides container/microVM isolation, strict IPC and single-registry lifecycle ownership. It is **not** a general mechanism for scaling trusted live/paper runtimes.
  - **Open precondition:** `engine/workers/strategyWorker.js` keeps its own private `activeStrategies` Map, separate from the live `engine/core/runtime/RuntimeRegistry.js` — two unconnected sources of truth for the same concept. This **must be resolved before this mechanism is ever wired to anything real**; see `plans/Audit/worker-pool-dual-registry-note.md`.
- **Multi-Symbol Cross-Pair Live Execution**: Execution across multiple concurrent live symbol feeds requires human verification with live broker feeds.
