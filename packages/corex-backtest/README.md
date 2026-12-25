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
- `BacktestRunner`: abstract runner contract. BT-2 supplies the concrete `SimulationRunner`.
- `BacktestContractError`: stable contract error with a machine-readable `code`.
- `validateBacktestRunRequest`, `validateBacktestPorts`, `validateStrategyPort`, `validateExecutionPort`, `validateBar`, `validateBars`, `validateProgressEvent`, and `validateBacktestReport`.

A run request contains a caller-supplied `runId`, `symbol`, `timeframe`, explicit `range`, and positive finite `initialCapital`. Optional execution, risk and resource limits are carried as explicit values; the package does not invent defaults.

Injected ports:
- `barSource.loadBars({ symbol, timeframe, range, signal })` returns normalized OHLCV bars.
- `executionFactory.create({ request, signal })` creates a fresh per-run execution port.
- `clock.now()` returns epoch milliseconds. No wall-clock access is allowed inside the package.
- `progress.publish(event)` is optional and is the only progress boundary; the package does not publish to WebSockets or event buses.

The strategy instance is supplied by the engine and must implement synchronous `onBar(bar)`. Optional `onStart`, `onStop`, and `consumeDeferredSignal(symbol)` methods keep lifecycle and deferred-flip adaptation explicit.

The execution instance must implement `onBar(bar)`, `execute(signal, bar)`, `getPerformanceMetrics()`, `getAccount()`, and `destroy()`.

`BacktestRunner.run({ request, strategy, signal })` is abstract in BT-1 and rejects with `BACKTEST_RUNNER_NOT_IMPLEMENTED`. It does not run a simulation yet. BT-2 implements the concrete runner. The returned report retains the current top-level compatibility envelope: `meta.id`, `performance`, and `trades`; additional report fields remain allowed.

## Phase boundary

- BT-1: contracts, ports, validators, package metadata and package-level tests.
- BT-2: concrete simulation loop, BarSource-independent domain execution and analytics; parity against BT-0c.
- BT-3: engine adapters and cutover after parity/rollback evidence.

No engine consumer imports this package during BT-1. No financial semantics are changed; BT-0R remains authoritative for profit-factor behavior.