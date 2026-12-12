# corex-backtest

Pure backtesting domain core. The package does not own HTTP, authentication, credential storage, PostgreSQL, filesystem paths, job queues, scheduling, or WebSocket transport. Those remain engine adapters.

## Implementation status

Production cutover is complete (BT-2, 2026-11-29). The engine's `backtestRunner` composes the infrastructure ports; this package owns the domain:

- Immutable BacktestSpec resolution, canonical SHA-256 idempotency key, typed errors and injected ports.
- Provider request descriptor pins provider ID, connection ID, settings version, safe effective options and settings hash. Secret-bearing fields are rejected.
- Provider and dataset sources have distinct ports and both return the same streaming BarSource protocol. The runner passes a distinct frozen bar object to broker and strategy for each bar.
- Versioned domain event envelope, event types, sequence numbers and sensitive-field rejection.
- Canonical bar-row normalization (OHLC validation, sort, de-duplication) and range selection over arrays or streaming chunks.
- Versioned incremental metrics contract and SimulationRunner with cancellation, strategy budget enforcement and injected execution.
- runBacktest orchestrates source selection, strategy/broker adapters, metrics, report commit and structured events.
- Market-calendar catalogue and annualisation (`crypto-24x7`, `fx-24x5`, `equity-us-regular`). There is no default calendar: gold, indices and unresolved instruments fail with `MARKET_CALENDAR_REQUIRED` unless an explicit supported calendar is supplied.
- Authoritative execution adapter (position state, SL/TP, trailing stops, entry/exit, partial exits, equity and trade snapshots) over an injected `BacktestDriver`.
- Strategy lifecycle adapter (runtime attachment, callback adaptation, signal normalization, deferred flip ordering, log capture, exactly-once teardown).

## Package ownership boundaries

Package-owned domain:

- calendar resolution and annualisation;
- canonical data normalization and range selection;
- strategy lifecycle, callback adaptation and signal normalization;
- execution/protection/position state and mark-to-market equity snapshots;
- simulation loop, metrics v1 and the result contract.

Engine-owned infrastructure:

- HTTP routes, authentication and enqueue-time selection/pinning;
- PostgreSQL, queue/worker lifecycle and provider credential vaults;
- strategy source retrieval, compilation, parameter resolution, symbol binding;
- physical provider/dataset retrieval and file/gzip streaming;
- report persistence and legacy report projection;
- WebSocket/event transport.

One authoritative implementation exists for each responsibility. There is no parallel legacy simulation path and no second protection or metrics implementation.

## BacktestSpec v1

Created only through `resolveSpec(input)`. The returned object is JSON-serialisable and deeply frozen.

Required fields:
- `strategy`: `id` and immutable `sourceHash` or `versionId`, plus optional resolved params.
- `market`: symbol, timeframe and explicit positive `barsPerYear` annualisation assumption.
- `data`: `kind: "dataset"` with `datasetRef.id/contentHash`, or `kind: "provider"` with `provider.providerId`, `connectionId`, `settingsVersion` and non-secret `options`.
- `account`: positive initialCapital and optional leverage.
- `costs`: non-negative commissionPct (fraction), slippageBps and spread.
- `limits`: maxBars, maxBytes, batchSize, barBudgetMs and barBudgetStrikes.

Provider settings are immutable for the run. The engine resolves the referenced connection through its secret vault and validates provider-specific options. Credentials never belong in a request, event, log, metrics snapshot or report. See [docs/PROTOCOLS.md](docs/PROTOCOLS.md).

## Ports

- `provider.open(providerDescriptor, { signal, market, range, userId })` returns a BarSource; `userId` is optional authenticated engine context, never request-body authority.
- `dataset.open(datasetRef, { signal })` returns a BarSource for content-addressed dataset jobs.
- `strategy.load(strategyRef, context)` returns an adapter exposing `evaluateBar(bar)`, which may return one intent or an ordered intent list for same-bar flips; the engine adapter owns pinned source resolution and CoreX Strategy lifecycle mapping.
- `broker.create(spec, { signal })` returns an execution adapter exposing `onBar(bar)`, `execute(intent, bar)`, `getEquity()`, `getPositionSnapshot(symbol)`, optional `getTrades()` and optional `destroy()`. The execution adapter is intended to be the sole owner of fills, costs, position accounting and protections. It must preserve partial quantities.
- `report.begin(spec, context)` returns a writer with `commit(summary, trades)` and optional `abort(error)`; context carries requestId, runtimeId and authenticated userId.
- `progress.emit(event)` receives internal progress projections.
- Optional `events.publish(event)` receives the versioned domain event envelope.

Provider-specific settings validation, strategy warmup lifecycle, broker protection parity and partial-exit correctness are exercised by the package suite. Live vendor connectivity remains an engine/integration concern and is not claimed by package tests.

## Metrics v1

Metrics declare `metricsVersion: 1`, fractional units, account-currency units, and explicit `barsPerYear`. Sharpe uses per-bar arithmetic returns, population variance, zero risk-free rate and the declared annualisation assumption. Drawdown is peak-to-trough on mark-to-market equity.

Current metrics: initial capital, ending equity, total return, max drawdown, Sharpe, bars processed, trade count, winning/losing trades, win rate, gross profit/loss and total commission. Balance, realized/unrealized PnL, profit factor, exposure, average trade and duration are not yet part of v1. Do not fabricate these fields.

## Execution and cutover

`ExecutionAdapter` is the single authoritative implementation of backtesting position state and protections. It owns same-side suppression, opposite-side close-before-open, signal SL/TP priority, config SL/TP fallbacks, trailing high/low water marks, partial-exit handling and mark-to-market equity. The injected `BacktestDriver` owns fills, commissions, slippage, spread and cash accounting; the engine converts legacy percent units at the port boundary.

The legacy `BacktestManager` and the engine-local `LegacyExecutionAdapter`/`legacySignal` copies were deleted at cutover. There is no second simulation or protection implementation.

All ports are injected. Package code must not reach into engine infrastructure.
