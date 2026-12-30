# CoreX Strategy Authoring Guide

This guide describes the strategy contract implemented by `corex-strategy-engine`. It is intended for developers writing, validating, backtesting and operating CoreX strategies.

> Source of truth: the versioned package contract in `src/contract/registry.js`, checked against the implementation by contract-conformance tests. The runtime, authoring, editor and parameter views are generated from that contract and the actual indicator registry. CoreX's application engine owns data connections, runtime scheduling, broker execution, database persistence, risk controls and event transport. Strategy code must not replace those services.

## 1. Mental model

A strategy is a CommonJS JavaScript module that exports one class extending the package-owned `Strategy` class. CoreX constructs that class, feeds it normalized market packets and calls its lifecycle hooks. A hook may return a signal/intent or `null`.

The normal candle-based path is:

1. The host supplies market data to the strategy runtime.
2. The strategy normalizes the packet through its Frame boundary.
3. Completed bars enter the strategy's per-symbol candle history.
4. Configured indicators advance when a completed bar is processed.
5. The persistent context object is refreshed.
6. CoreX calls `onStart` once before the first selected data hook, then calls `onBar` for completed bars (or `onTick` for tick processing).
7. A returned signal is passed back to the host execution pipeline.

The package does not open provider connections, send broker orders, write application database rows or publish WebSocket events.

## 2. Minimal working strategy

Create the strategy from the Strategies workspace so CoreX stores the source under the authenticated user's strategy identity. The package template is the canonical starting point at `src/strategyTemplate.txt`.

```js
"use strict";

const { Strategy } = require("corex-strategy-engine");

class ExampleStrategy extends Strategy {
  static symbols = ["BTC/USD"];
  static timeframe = "1m";
  static lookback = 100;

  onBar(ctx, bar) {
    if (!ctx.hasBars(2)) return null;

    // Decide from completed-bar data.
    return null;
  }
}

module.exports = ExampleStrategy;
```

Important:
- Keep the class name and exported class aligned for readable diagnostics.
- Use `module.exports = ExampleStrategy`; do not use browser-style `export default`.
- The strategy module is loaded by the CoreX server-side compiler/loader.
- One strategy runtime instance is configured for one symbol. Multi-symbol orchestration belongs to the host.
- `lookback` must be a positive finite number and cannot exceed 100,000 bars.

## 3. Static strategy declarations

Declare metadata as static class properties:

| Property | Contract |
|---|---|
| `symbols` | Default declared symbol list. The runtime can also receive symbols from host configuration. |
| `timeframe` | Default bar timeframe, for example `1m`, `5m` or `1h`. |
| `lookback` | Positive history requirement. The engine enforces the 100,000 maximum. |
| `params` | Parameter schema collected from the class and validated by the package. |
| `indicators` | Named indicator definitions instantiated by IndicatorManager. |

The constructor accepts host configuration. Static defaults are used when the host does not supply the corresponding symbol/timeframe/lookback values.

## 4. Parameters: schema, defaults and runtime values

Define parameters in `static params`. The schema supports these types: `integer`, `number`/`float`, `boolean`, `string`, `array` and `object`.

```js
static params = {
  fastPeriod: {
    type: "integer",
    default: 9,
    min: 2,
    max: 100,
    description: "Fast EMA lookback"
  },
  riskPct: {
    type: "number",
    default: 1,
    min: 0.1,
    max: 5,
    step: 0.1
  },
  useTrendFilter: {
    type: "boolean",
    default: true
  },
  signalMode: {
    type: "string",
    default: "balanced",
    enum: ["conservative", "balanced", "aggressive"]
  }
};
```

Supported constraints include:
- `default`: initial value when no saved value or override is supplied.
- `min` / `max`: numeric bounds. The schema normalizer also accepts `minimum` / `maximum` aliases.
- `step`: numeric step snapping before bounds are checked.
- `enum`: allowed exact values.
- `required`: reject a missing or null value.
- `minLength` / `maxLength` / `pattern`: string constraints.
- `label` / `description`: authoring metadata.

Parameter resolution order is default → saved user value → runtime override. Unknown runtime override keys are errors; stale saved keys are warnings and are dropped. Integer parameters reject fractional values. Startup `config.params` overrides use the same schema validation as `updateParams`; invalid values fail startup instead of entering the strategy. Use `this.params.fastPeriod` or `ctx.params.fastPeriod` inside hooks. Do not assume a parameter exists unless it is declared.

## 5. Lifecycle hooks and timing

| Hook | Invocation | Recommended responsibility |
|---|---|---|
| `onStart(ctx)` | Once when the first selected data hook is about to run | Initialise state and mark startup. |
| `onBar(ctx, bar)` | For every completed bar, whether supplied directly or closed by a tick | Bar-close signal and indicator logic. |
| `onTick(ctx, tick)` | Every accepted live tick, including the tick that closes a bar | Intrabar stops, guards and tick-sensitive logic. |
| `onFill(ctx, fill)` | When the host reports a fill | Record fill details and update local state. |
| `onStop(ctx)` | During strategy destruction/shutdown | Final marker and strategy-local cleanup. |

Incoming ticks are accumulated into a candle for bar construction, but this does not suppress `onTick`: every accepted tick invokes `onTick`. When a later tick closes the previous candle, that same accepted tick invokes `onBar` as well. A timer also closes a quiet active candle shortly after its timeframe boundary, so `onBar` does not depend on another market tick arriving. Timer closes invoke `onBar` without synthesising an `onTick`. A direct completed-bar packet invokes `onBar` without invoking `onTick`. If both hooks return a signal on the closing tick, the tick signal takes precedence so an intrabar stop or exit is not overridden by a bar-close entry.

For tick hooks, `ctx.price` represents the current tick price. Configured indicators advance once per completed candle, not once per tick. On the tick that closes a candle, `onTick` sees the indicator state after that candle has been applied; on other ticks, indicator values remain unchanged.

A strategy runtime binds to exactly one symbol. The same strategy class may declare a supported symbol universe, but each runtime instance is scoped to one selected symbol; a runtime that reaches boot with multiple active symbols is rejected. Run separate runtimes for separate symbols.

`onPlot(ctx, bar)` is a separate plotting hook. On live bars it runs after `onBar`, is bound to the strategy instance (so `this.params` is available), and receives a restricted plot context. Plot failures are logged and isolated from trading. Historical warmup plotting also isolates failures per candle.

### Execution isolation limit

Strategy hooks execute on the Node.js event loop. The runtime can time out an asynchronous hook after it returns a Promise, but it cannot interrupt a synchronous infinite loop or a blocking native call. Such code can freeze the entire engine process, not just its runtime. Keep hooks bounded and non-blocking; hard worker/process isolation is a separate deferred engineering task.

`onFill` receives a context built from the fill symbol, fill timestamp (or current time fallback) and fill price, plus the original fill object.

## 6. Context object reference

CoreX builds one persistent context object and refreshes its values for each packet.

| Member | Actual meaning |
|---|---|
| `ctx.symbol` | Current packet symbol (or strategy default). |
| `ctx.price` | Current packet price. |
| `ctx.close` | Current packet close. |
| `ctx.time` | Current packet timestamp. |
| `ctx.isBar` | Whether the current hook packet is a bar. |
| `ctx.barTime` | Current bar timestamp; for non-bar packets it uses the current completed bar timestamp or zero. |
| `ctx.position` | Latest broker position snapshot: side, entryPrice, size and unrealizedPnL. Pending or rejected local signals do not change this value. |
| `ctx.engine` | Runtime mode, barsReceived indicator and connected flag. |
| `ctx.params` | Resolved strategy parameter object. |
| `ctx.state` | StrategyStateStore instance. |
| `ctx.indicators` | Named configured indicator instances. |
| `ctx.ta` | Small TA helper object from `src/ta.js`. |
| `ctx.util` | Utility object from `src/util.js`. |

### History guards

```js
if (!ctx.hasBars(30)) return null;
if (!ctx.requireBars(30, "trend")) return null;
```

- `ctx.hasBars(count = 1, symbol = ctx.symbol)` checks whether the data manager has enough completed bars.
- `ctx.requireBars(count = 1, indicatorName = null, symbol = ctx.symbol)` first checks history. If an indicator name is supplied, that indicator must exist and have `ready === true`. If no name is supplied, every context indicator exposing a boolean `ready` field must be ready.
- The second argument to `requireBars` is an indicator key, not a descriptive label.

### State, plots and marks

```js
onStart(ctx) {
  ctx.state.set("startedAt", ctx.time);
  ctx.mark("lifecycle", "Started");
}

onBar(ctx, bar) {
  const count = ctx.state.get("barCount") || 0;
  ctx.state.set("barCount", count + 1);
  ctx.plot("close", bar.close);
  return null;
}
```

`ctx.state` is the strategy-local state store. `ctx.plot(name, value)` writes a named plot point. `ctx.mark(name, message)` writes a timestamped marker. These are telemetry outputs, not broker actions.

### Optional plotting-only `onPlot`

```js
onPlot(ctx, bar) {
  ctx.plot("ema", ctx.indicators.ema.value, {
    placement: "overlay",
    type: "line",
    color: "#22c55e",
    thickness: 2
  });

  ctx.plot("momentum", bar.close - bar.open, {
    placement: "pane",
    pane: "Momentum",
    type: "histogram"
  });
}
```

`onPlot(ctx, bar)` is plotting-only: historical plotting invokes it for chronological candles, and live plotting invokes it after a completed bar updates indicators. It may read market data, parameters and indicators and call `ctx.plot()`. It cannot submit orders, change positions or strategy state, create marks, or invoke trading hooks. Historical warmup never invokes `onStart`, `onBar`, `onTick`, `onFill`, or `onStop`.

## 7. Configured indicators

Declare indicators statically. Each property name becomes the key under `ctx.indicators`.

```js
static params = {
  fastPeriod: { type: "integer", default: 9, min: 2 },
};

static indicators = {
  fastEma: {
    type: "EMA",
    periodKey: "fastPeriod",
    source: "close"
  },
  atr: {
    type: "ATR",
    period: 14
  }
};
```

Indicator configuration behavior:
- `type` is resolved through the package's global indicator registry. Unknown types fail during initialization.
- `periodKey` resolves its period from the current strategy parameter value when present.
- `period` is used when there is no usable `periodKey`; the default period is 14.
- `source` selects the source field for indicators that consume a single source. Supported source mapping includes `open`, `high`, `low`, `close`, `volume`, `hl2`, `hlc3` and `ohlc4`.
- Multi-input indicators receive the OHLC/volume fields required by their registered update mode.

Readiness is mandatory:

```js
const ema = ctx.indicators.fastEma;
if (!ema || ema.ready !== true) return null;

const current = ema.value;
const previous = ema.prev;
```

For frame-based indicators, `value` and `prev` are `NaN` before readiness. Multi-output indicators expose their component outputs as well; check readiness before consuming any output. Parameter changes can reseed configured indicators from stored candle history.

The registry currently has 50 documented package types; the complete names and current correctness status are in [Indicator catalogue](INDICATORS.md). Registration does not guarantee mathematical parity: known divergences are tracked in [Known issues](KNOWN_ISSUES.md).

## 8. TA and utility helpers

The `ctx.ta` facade is intentionally small. Its implemented methods are:

| Method | Behavior |
|---|---|
| `crossover(a, b)` | True when previous A ≤ previous B and current A > current B. |
| `crossunder(a, b)` | True when previous A ≥ previous B and current A < current B. |
| `highest(values, length)` | Highest value in the trailing window; returns 0 for empty/invalid windows. |
| `lowest(values, length)` | Lowest value in the trailing window; returns 0 for empty/invalid windows. |
| `rising(values, length = 1)` | True when each checked value is greater than its predecessor. |
| `falling(values, length = 1)` | True when each checked value is lower than its predecessor. |
| `change(values, length = 1)` | Difference between latest value and the value `length` places earlier. |

For crossover helpers, an indicator object is read through its `value` and `prev` properties; a scalar is treated as the same current/previous value. For series helpers, pass an array-like numeric series.

The `ctx.util` methods are:
- `round(value, decimals = 2)`: decimal rounding.
- `positionSize(capital, riskPct, stopLossPips)`: simple risk amount divided by stop distance; returns 1 when stop distance is falsy or non-positive.

These helpers are not a substitute for the engine's account-level risk and execution controls.

## 9. Trade intents and position helpers

Use the context commands to return an intent from a hook:

```js
onBar(ctx, bar) {
  if (entryCondition) {
    return ctx.go.long(this.params.quantity, bar.close);
  }

  if (exitCondition) {
    return ctx.flat(this.params.quantity, bar.close);
  }

  return null;
}
```

Context commands implemented by ContextBuilder:

| Command | Effect |
|---|---|
| `ctx.go.long(qty?, price?)` | Calls the strategy long-entry helper. Defaults quantity to 1 and price to `ctx.close`. |
| `ctx.go.short(qty?, price?)` | Calls the strategy short-entry helper. Defaults quantity to 1 and price to `ctx.close`. |
| `ctx.go.scale(qty?, price?)` | Calls long entry with `allowScaling: true`. |
| `ctx.flat(qty?, price?)` | Calls the strategy close/flat helper. |
| `ctx.go.protect({ sl?, tp?, trailPct? })` | **Experimental — not editor-supported.** Returns a PROTECT object that is not in the canonical intent set and is not normalized by the host signal path. Do not rely on it for protection or risk enforcement; see OD-03. |

The base Strategy also exposes signal helpers such as `entryLong`, `entryShort`, `exitLong`, `exitShort`, `exitAll`, `flipToLong` and `flipToShort`. These create normalized signals and update the package's local position manager. The host still owns actual order routing, risk checks, broker acknowledgement, order state and fill confirmation.

A returned signal is not proof that an order was accepted or filled. Use `onFill(ctx, fill)` to react to a fill reported by the host.

## 10. Strategy methods and helpers

The base Strategy includes additional public helpers inherited from its runtime utilities. The exact public method surface can be inspected from the package's strategy API introspection. Important methods include:

- `series(symbol, field = "close", n?)`: returns the requested trailing numeric series from the data manager.
- `getActiveCandle(symbol?)`: returns the active candle for a symbol.
- `getLatestCandle(symbol?)`: returns the latest stored candle.
- `getPlotDelta()`: returns plot-buffer deltas.
- `updateParams(newParams)`: validates and applies a parameter patch; configured indicators are reseeded when values change.
- `pos(state, symbol, set = false)`: checks or mutates the package-local position state. Prefer reading `ctx.position` for telemetry; do not use this to bypass host risk controls.

The base class also has convenience aliases `buy`, `sell`, `exit`, `long`, `short` and `close`. Prefer the documented context commands in declarative hooks for readability.

## 11. Debugging and validation workflow

Recommended development loop:

1. Write a small strategy with one clear responsibility.
2. Declare symbols, timeframe, lookback and all tunable values.
3. Add one indicator at a time and guard its readiness.
4. Return `null` on every path where no action is intended.
5. Use `ctx.mark` to explain why a setup passed or failed.
6. Use `ctx.plot` to expose the series used by the decision.
7. Run the Strategy workspace's Validate action. It uses the authoritative CoreX compiler and returns diagnostics; validation is not a backtest.
8. Save only after resolving compiler errors and reviewing warnings.
9. Backtest with a known dataset. Inspect trade list, equity, drawdown and logs.
10. Run PAPER and confirm that runtime market data, strategy callbacks, signals, orders and fills are visible.
11. Use LIVE only after the strategy and account configuration have been independently reviewed.

Common failures:
- **No signals:** check that the hook is being called, the runtime symbol matches the strategy's symbol, enough completed bars exist and all required indicators are ready.
- **NaN indicator values:** the indicator is still warming up or its input history is insufficient.
- **No `onBar` calls:** candle-based strategies run on completed bars, not every raw tick.
- **Repeated or unexpected signals:** inspect bar timing and crossover previous/current values; use state or a once-per-bar gate where appropriate.
- **Signal but no fill:** a signal is only a strategy output. Inspect host risk checks, execution routing, broker response and order lifecycle.
- **Wrong strategy parameters:** verify the declared schema and resolved runtime parameter values; undeclared override keys are rejected.
- **Missing plots/marks:** confirm that the hook reaches the relevant line and that the runtime telemetry consumer is connected.

## 12. Security and ownership boundaries

Strategy code is server-side executable JavaScript and is not sandboxed by this package. Only run source you trust. Do not put credentials, API keys, database queries, filesystem operations, provider sockets or broker clients in strategy source.

Keep responsibilities separated:
- **Strategy:** deterministic decisions from the market/context it receives.
- **Strategy engine package:** lifecycle, history, indicators, parameter validation, local state and signal construction.
- **CoreX application engine:** authenticated strategy ownership, compilation/loading, runtime lifecycle, data provider selection, execution authority, risk, persistence and transport.
- **Broker/provider adapters:** external connections and protocol-specific behavior.

Never treat `ctx.position` or the package-local position manager as the authoritative account ledger. Never treat a signal as a broker fill.

## 13. Related references

- [Package overview](../README.md)
- [Architecture and boundaries](ARCHITECTURE.md)
- [Public API](API.md)
- [Indicator catalogue and status](INDICATORS.md)
- [Known issues](KNOWN_ISSUES.md)
- [Canonical strategy template](../src/strategyTemplate.txt)
