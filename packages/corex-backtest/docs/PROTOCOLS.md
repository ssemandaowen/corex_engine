# corex-backtest Protocols v1

This document is the normative package boundary. The JavaScript port signatures are enforced in code where practical; engine adapters must not silently weaken them.

## 1. Request and immutable specification

The application request envelope is owned by the engine/API layer:

- `requestId`: unique submission identifier; stable across transport retries.
- `runtimeId`: execution/runtime correlation identifier.
- `userId`: authenticated owner, resolved by the engine and never trusted from an unauthenticated client body.
- `spec`: BacktestSpec v1.

The package receives the validated specification, not HTTP objects or authentication tokens. `resolveSpec()` JSON-clones, validates, freezes and hashes the specification. Its idempotency key is SHA-256 over canonical JSON before the key is attached.

Required spec groups:

- `strategy`: immutable strategy identity (`id` plus `sourceHash` or `versionId`) and resolved parameters.
- `market`: canonical symbol, timeframe and explicit `barsPerYear`.
- `data`: either a content-addressed dataset reference or a provider descriptor.
- `account`: initial capital and optional leverage.
- `costs`: commission fraction, slippage basis points and spread in the documented instrument price units.
- `limits`: maximum bars/bytes, chunk size and strategy execution budget.

## 2. Provider settings and resolution

Provider data requests require:

- `providerId`: manifest/factory identifier.
- `connectionId`: reference to an engine-owned provider connection.
- `settingsVersion`: immutable version of the user's saved provider settings.
- `options`: non-secret effective options for this request.
- `settingsHash`: deterministic SHA-256 fingerprint of the descriptor and options.

The package rejects credential-like option keys (API keys, tokens, passwords, secrets and private keys). The engine resolves the connection through its secret vault and passes credentials only to the provider implementation. Credentials must never enter the BacktestSpec, events, logs, metrics, or reports.

The provider port is `provider.open(providerDescriptor, { signal, market, range, userId }) -> BarSource`; `userId` is optional authenticated engine context and is never taken from an untrusted request body. It must:
1. Resolve the referenced connection and exact settings version.
2. Validate provider-specific options against the provider's own supported settings contract.
3. Verify provider manifest/capability compatibility for symbol, timeframe, range and requested bar count.
4. Fetch/paginate and normalize historical data into the BarSource contract.
5. Preserve provider identity and safe effective settings metadata for the report.
6. Translate provider failures into typed backtest/provider errors and honor cancellation.
7. Close provider resources when the returned source is closed/destroyed.

The existing market-data manifest declares capabilities but currently has no per-provider settings schema. Provider-specific settings validation therefore remains an engine/market-data integration blocker; the package does not guess a Twelve Data or Yahoo option schema.

Dataset requests use `dataset.open(datasetRef, { signal }) -> BarSource`. Provider and dataset paths are mutually exclusive for one run.

## 3. BarSource and data protocol

A BarSource exposes asynchronous `chunks({ signal })`. Each chunk contains equal-length typed arrays for `time`, `open`, `high`, `low`, `close`, and `volume`, plus `length`. Timestamps are epoch milliseconds and strictly increasing. Prices must be finite and positive; OHLC relationships must be valid. Optional `close()` or `destroy()` releases upstream resources.

The source is responsible for bounded streaming, normalization and data diagnostics. The runner copies each row into a distinct frozen bar object shared by broker and strategy for that bar; adapters must treat bars as immutable and must not retain mutable aliases to source chunk buffers. The runner does not know whether the bars came from a provider or stored dataset.

`packages/corex-backtest/src/data/normalization.js` owns canonical row normalization: finite positive OHLC validation, `high`/`low` consistency, chronological ordering, duplicate-timestamp removal and typed-array chunk creation. Physical retrieval (HTTP/SDK, filesystem, gzip) stays in engine adapters. Range selection (`points` tail or date filter) is applied through the same package functions, both for arrays and while streaming.

## 3a. Market calendar and annualisation

The package owns the v1 calendar catalogue:

| id | tradingDaysPerYear | minutesPerTradingDay | tradingDaysPerWeek |
|----|--------------------|----------------------|--------------------|
| `crypto-24x7` | 365 | 1440 | 7 |
| `fx-24x5` | 252 | 1440 | 5 |
| `equity-us-regular` | 252 | 390 | 5 |

Resolution is fail-closed. An explicit `marketCalendar` must be one of these ids (case-insensitive). Otherwise the engine supplies `resolveInstrument(symbol).assetClass`; only `crypto`, `fx` and `equity` map to a calendar. Gold, indices, unresolved symbols and `other` asset classes fail with `MARKET_CALENDAR_REQUIRED` and must supply an explicit supported calendar. There is no default calendar.

Accepted job timeframes are `1m`, `5m`, `15m`, `1h`, `4h`, `1d`. `w` remains parseable but weekly job specs are rejected with `CONTRACT_TIMEFRAME_INVALID` in v1. Intraday annualisation is `floor(tradingDaysPerYear × minutesPerTradingDay / barMinutes)`; daily is `tradingDaysPerYear`; weekly is `floor(tradingDaysPerYear / tradingDaysPerWeek)`.

The engine validates the calendar before enqueue and the runner validates it again at the execution boundary. Only the resolved `barsPerYear` is stored inside the package spec.

## 4. Strategy protocol

`strategy.load(strategyRef, context) -> StrategyAdapter` resolves the pinned strategy version and returns an adapter with `evaluateBar(bar)`. The adapter maps the actual CoreX Strategy lifecycle/API into one normalized intent or an ordered list of intents for a same-bar flip; the runner executes that list sequentially. The Strategy adapter requires the broker position snapshot to preserve same-side suppression and opposite-side close-before-open behavior. The package never loads source files, compiles arbitrary code or expands a sandbox allow-list.

Normalized intents use:
- `intent`: `ENTER` or `EXIT`.
- `symbol`: canonical symbol.
- `side`: `long` or `short` for entry; exit side follows the open position.
- `quantity`: positive finite quantity.
- Optional order type, price, stop price and protection parameters.

The package strategy adapter performs no separate pre-run warmup fetch. It processes the historical dataset in order and calls `Strategy.onBar()` for every bar; the engine's strategy runtime lazily invokes the user's `onStart` hook on the first processed bar. This builds indicator/lookback state from the early bars of the same dataset. The adapter attaches the execution runtime before the first bar, relays captured logs, preserves deferred `_flipNext` ordering, and tears the instance down exactly once across success, failure and cancellation. The engine resolves pinned source, compiles it, resolves parameters and binds the symbol before handing the instance to `strategy.load()`.

## 5. Execution protocol

`broker.create(spec, { signal }) -> ExecutionAdapter` returns the package `ExecutionAdapter` implementing:

- `onBar(bar)`: advance market state and evaluate protections against the bar.
- `execute(intent, bar)`: process an intent and return the driver's execution result.
- `getEquity()`: mark-to-market equity after the bar and any executions.
- `getPositionSnapshot()`: current position side and quantity (delegated to the driver); required for same-side suppression and opposite-side flips.
- `getTrades()`: closed-trade ledger with stable identity, quantities, net PnL, fees and entry/exit timestamps.
- `destroy()`: release the per-run driver.

One authoritative implementation exists: `corex-backtest` owns position state, entry/exit handling, same-side suppression, opposite-side close-before-open, signal SL/TP priority, config SL/TP fallbacks, trailing high/low water marks, partial-exit quantity preservation and mark-to-market equity. The injected `BacktestDriver` owns fills, commissions, slippage, spread and cash accounting. No second protection implementation may run in an engine adapter or strategy adapter.

The engine `packageBrokerPort` supplies the `BacktestDriver` and converts legacy percent cost units to the spec's fraction units. The legacy engine-local `LegacyExecutionAdapter` was deleted at cutover. Partial exits are preserved by the package adapter (`preservePartialExits`); the default legacy behavior of closing the whole position is not the production contract.

Equity is the authoritative mark-to-market account value: initial capital plus realised net trade PnL plus open-position unrealised PnL, less open entry commission. Realised PnL is maintained incrementally from the driver's closed-trade ledger when the driver exposes one, with a full performance-snapshot rescan as the fallback. This keeps `getEquity()` O(1) per bar instead of rescanning the whole ledger each bar; the values are identical to a full rescan and are covered by equality tests.

## 6. Progress and event protocol

Progress events are an internal/UI progress projection. The progress port's `emit(progressEvent)` may be asynchronous; the runner awaits delivery before processing the next bar. When a domain EventPort is configured, each progress projection is published as a `BACKTEST.PROGRESS` domain event and awaited in the same sequence. Domain events are separate and use `createBacktestEvent()` with this envelope:

- `eventId`, `eventType`, `eventVersion`.
- `requestId`, `runtimeId`.
- Monotonic per-run `sequence`.
- `occurredAt`: epoch milliseconds.
- `payload`: structured, credential-free object.

Supported event types: `BACKTEST.ACCEPTED`, `BACKTEST.VALIDATING`, `BACKTEST.PROVIDER_RESOLVED`, `BACKTEST.DATA_LOADING`, `BACKTEST.DATA_READY`, `BACKTEST.SIMULATION_STARTED`, `BACKTEST.PROGRESS`, `BACKTEST.METRICS_UPDATED`, `BACKTEST.COMPLETED`, `BACKTEST.FAILED`, and `BACKTEST.CANCELLED`.

The event port is `events.publish(event)`. The engine adapter maps these domain events onto CoreX's application event bus and WebSocket/job transport. The package does not import `events/bus`, config constants, or WebSocket code. This adapter is a BT-2 integration responsibility and is not implemented in BT-1. Event payloads reject sensitive credential field names. Consumers must deduplicate by `eventId` and detect gaps using `sequence`.

## 7. Metrics protocol v1

Metric snapshots carry `metricsVersion: 1`, `barsPerYear` and explicit units:
- Returns, win rate and drawdown are fractions (0.10 means 10%).
- Currency amounts use the account currency.
- Sharpe is an annualised ratio based on per-bar arithmetic returns, population variance, zero risk-free rate and the declared barsPerYear.
- Drawdown is peak-to-trough on the mark-to-market equity series.
- Win rate is winning closed trade records divided by all closed trade records.

Current v1 metrics include initial capital, ending equity, total return, max drawdown, Sharpe, bars processed, trade count, winning/losing trades, win rate, gross profit/loss and total commission.

Balance, realized/unrealized PnL, profit factor, exposure, average trade and duration are not currently part of the v1 accumulator. Do not invent these values in adapters. Add them only with a versioned definition and golden tests. The trade adapter must state whether partial exits are separate closed trade records or aggregated into one round trip; that decision affects win rate and trade count.

## 8. Report and persistence protocol

`report.begin(spec, context)` returns a writer with `commit(summary, trades)` and optional `abort(error)`. The engine owns file/object storage, database transactions, retention and artifact authorization. The engine report adapter owns the persistence implementation. It must record spec/provider provenance and return API artifact references without exposing filesystem paths. Existing legacy `_saveToDatabase` logs and swallows database persistence failures, so file success is not proof of DB success; the adapter must correct or explicitly represent that behavior before cutover. A successful package result is returned only after the report writer commits. Artifacts are references, not raw filesystem paths. Report metadata must include spec hash, strategy pin, provider/dataset identity, settings version/hash, metrics version, execution assumptions, data range, and software/package versions.

## 9. Failure and cancellation

Failures use typed `BacktestError` codes and safe details. Provider credentials and raw secret-bearing upstream error objects must not be serialized. Cancellation uses AbortSignal and must stop data acquisition, simulation, and resource ownership; report writers must abort uncommitted artifacts. Cleanup is idempotent and best-effort, but cleanup failures should be logged by the engine adapter with the run correlation identifiers.
