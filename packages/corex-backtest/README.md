# corex-backtest

Pure backtest-domain package. BT-1 establishes the public contracts and package boundary; BT-2 will add the concrete simulation runner and analytics.

## Dependency direction

The engine calls this package and supplies infrastructure through injected ports:

```text
Engine / application
  ├─ resolves and compiles StrategyPort
  ├─ supplies BarSource
  ├─ supplies ExecutionFactory
  ├─ supplies Clock and optional ProgressSink
  └─ persists the returned report and artifacts
            │
            ▼
      corex-backtest
  ├─ validates run inputs and bars
  ├─ runs simulation (BT-2)
  └─ computes backtest analytics (BT-2)
```

The package has no runtime dependencies and must not import engine modules, Express, PostgreSQL, filesystem/storage, job workers, broker or provider SDKs, credentials, event buses, or frontend code.

## Public contract

The root entry point exports:
- `BacktestRunner`: abstract runner contract.
- `SimulationRunner`: concrete deterministic runner; it consumes only injected ports.
- `BarSource`: abstract injected data-source port; application adapters implement `loadBars`.
- `ArrayBarSource`: pure in-memory source with stable chronological ordering and inclusive date / tail-N points selection.
- `buildBacktestAnalytics`: pure scalar, risk and time-series analytics using BT-0R profit-factor semantics.
- `BacktestContractError`: stable contract error with a machine-readable `code`.
- `validateBacktestRunRequest`, `validateBacktestPorts`, `validateStrategyPort`, `validateExecutionPort`, `validateBar`, `validateBars`, `validateProgressEvent`, and `validateBacktestReport`.

A run request contains a caller-supplied `runId`, `symbol`, `timeframe`, explicit `range`, and positive finite `initialCapital`. Optional execution and risk settings are carried as explicit values. Existing simulation resource defaults are retained: 100 ms per bar, five consecutive slow-bar strikes and 500-bar yields.

Injected ports:
- `barSource.loadBars({ symbol, timeframe, range, signal })` returns normalized OHLCV bars.
- `executionFactory.create({ request, signal })` creates a fresh per-run execution port.
- `clock.now()` returns epoch milliseconds. No wall-clock access is allowed inside the package.
- `progress.publish(event)` is optional and is the only progress boundary; the package does not publish to WebSockets or event buses.

The strategy instance is supplied by the engine and must implement synchronous `onBar(bar)`. Optional `onStart`, `onStop`, and `consumeDeferredSignal(symbol)` methods keep lifecycle and deferred-flip adaptation explicit.

The execution instance must implement `onBar(bar)` and `execute(signal, bar)` (either may be asynchronous), `getPerformanceMetrics()`, `getAccount()`, and `destroy()`.

`BacktestRunner.run({ request, strategy, signal })` remains the abstract contract and rejects with `BACKTEST_RUNNER_NOT_IMPLEMENTED`. `SimulationRunner` loads normalized bars, validates and stably orders them, runs strategy/execution ports, handles stop/take/trailing protection, emits best-effort progress, checks cancellation and destroys the execution port in all terminal paths. The legacy quota defaults (100 ms per bar, five consecutive strikes, 500-bar yields) are retained. Its report retains the top-level compatibility envelope: `meta.id`, `performance`, and `trades`; additional report fields remain allowed. The runner never persists reports or loads strategy source.

## Phase boundary

- BT-1: contracts, ports, validators, package metadata and package-level tests.
- BT-2: concrete simulation loop, abstract injected BarSource port, domain analytics and deterministic parity against BT-0c.
- BT-3: engine adapters and cutover after parity/rollback evidence.

No engine consumer imports this package until BT-3. Fill, commission, spread, slippage, sizing and accounting semantics are unchanged; the only approved analytics correction is BT-0R profit-factor behavior (no losses/no trades = null; losses with no profit = 0).