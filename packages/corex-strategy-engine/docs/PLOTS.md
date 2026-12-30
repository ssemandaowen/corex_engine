# Strategy Plots and Chart Telemetry

This guide explains how to publish strategy values and event markers into the CoreX Analysis workspace. Plotting is telemetry: it does not place orders, change risk, or alter the broker/account ledger.

## 1. The plotting pipeline

A strategy calls `ctx.plot(name, value)` or `ctx.mark(name, message)` from a lifecycle hook.

1. The strategy context writes the point into the strategy instance's bounded `PlotBuffer`.
2. The buffer schedules one change notification per microtask, even if several values are written in the same turn.
3. The runtime registry drains the plot delta when the buffer changes.
4. The engine publishes the delta as `STRATEGY_PLOT_UPDATE`.
5. The WebSocket broadcaster sends the event to the authenticated console.
6. The Analysis workspace associates the event with its runtime and renders named series and marks.

The frontend does not read strategy files or package internals. It consumes runtime telemetry from the backend.

## 2. Publish a numeric series

Use a stable, descriptive name. The same name appends points to the same series.

```js
onBar(ctx, bar) {
  ctx.plot("close", bar.close);
  ctx.plot("fast-ema", ctx.indicators.fastEma.value);
  ctx.plot("slow-ema", ctx.indicators.slowEma.value);
  return null;
}
```

Plot only values that are ready and finite. The PlotBuffer converts values to numbers and silently ignores `NaN`, `Infinity`, and other non-finite values. For indicators, check readiness before plotting:

```js
onBar(ctx, bar) {
  const ema = ctx.indicators.fastEma;
  if (!ema || ema.ready !== true) return null;

  ctx.plot("fast-ema", ema.value);
  return null;
}
```

The timestamp comes from the current strategy context (`ctx.time`). The context helper does not accept a custom timestamp argument. Points therefore align with the packet/bar currently being processed.

## 3. Publish event markers

Use `ctx.mark(name, message)` for discrete events that explain the strategy's decisions.

```js
onBar(ctx, bar) {
  const ema = ctx.indicators.fastEma;
  if (!ema || ema.ready !== true) return null;

  if (bar.close > ema.value) {
    ctx.mark("trend", "Close crossed above the fast EMA");
  }

  return null;
}
```

A mark contains a timestamp, a name and a message. Marks are useful for entry/exit explanations, filter decisions, regime changes and lifecycle milestones. They are not trade records and do not prove that an order was accepted or filled.

## 4. Complete example: EMA crossover telemetry

```js
"use strict";

const { Strategy } = require("corex-strategy-engine");

class EmaPlotExample extends Strategy {
  static symbols = ["EUR/USD"];
  static timeframe = "5m";
  static lookback = 100;

  static params = {
    fastPeriod: { type: "integer", default: 9, min: 2 },
    slowPeriod: { type: "integer", default: 21, min: 3 }
  };

  static indicators = {
    fastEma: { type: "EMA", periodKey: "fastPeriod", source: "close" },
    slowEma: { type: "EMA", periodKey: "slowPeriod", source: "close" }
  };

  onBar(ctx, bar) {
    const fast = ctx.indicators.fastEma;
    const slow = ctx.indicators.slowEma;
    if (!fast?.ready || !slow?.ready) return null;

    ctx.plot("price", bar.close);
    ctx.plot("ema-fast", fast.value);
    ctx.plot("ema-slow", slow.value);

    if (ctx.ta.crossover(fast, slow)) {
      ctx.mark("signal", "Fast EMA crossed above slow EMA");
    } else if (ctx.ta.crossunder(fast, slow)) {
      ctx.mark("signal", "Fast EMA crossed below slow EMA");
    }

    return null;
  }
}

module.exports = EmaPlotExample;
```

This example only publishes chart telemetry. It deliberately returns `null` and does not create trade intents.

### Historical and live plot evaluation

For a strategy that must display its indicator history immediately when a runtime starts, implement the optional `onPlot(ctx, bar)` hook. CoreX walks the fetched historical candles in chronological order, advances each configured indicator once for that candle, and then invokes `onPlot` with a read-only plotting context. It does not replay `onStart`, `onBar`, `onTick`, `onFill` or `onStop` during this pass. For live data, the order is `onStart`, then `onBar` for the completed candle, then `onPlot`. The plot hook therefore observes state updated by the bar hook. Keep calculations shared between `onPlot` and trading hooks where possible, but keep orders, marks and state changes out of `onPlot`.

`onPlot` is not a sixth trading lifecycle hook. It is a separate plotting surface. Its context exposes read-only snapshots of parameters and indicator outputs plus `ctx.plot()`. The hook is bound to the Strategy instance, so `this.params` and instance methods are available; the supplied plot context remains restricted. Historical plotting isolates a failing frame and continues with later candles.

## 5. Buffer limits and performance

Each strategy instance owns its own PlotBuffer. Current defaults are:

| Limit | Default | Meaning |
|---|---:|---|
| Series per strategy | 20 | Maximum distinct plot names |
| Points per series | 1,000 | Rolling in-memory points retained per series |
| Marks | 200 | Rolling in-memory markers retained |

The limits can be changed when constructing a strategy through `plotBufferOptions`, but normal user strategy source should not attempt to replace the runtime's buffer. Once a buffer reaches capacity, new points overwrite the oldest points in that series. Plot data is bounded telemetry, not a permanent historical database.

Prefer plotting only values that help explain the strategy. Avoid creating a new series name for every bar, plotting large objects, or emitting duplicate markers on every tick. A repeated write to the same series at the same timestamp replaces that point; the last value wins. `onBar` is called for completed bars; `onTick` is called for every accepted tick.

## 6. Where to view plots

1. Open the Analysis workspace in the CoreX development console.
2. Select the runtime you want to inspect.
3. Open the Plots panel to see the named series received for that runtime.
4. Open the Marks panel/list to inspect timestamped strategy annotations.
5. If no series appear, verify that the runtime is receiving market data, the hook is executing, and the plotted values are finite.

Plot events are runtime-scoped. Select the correct active runtime; telemetry from another strategy/account runtime should not be expected in the selected runtime's panel.

## 7. Troubleshooting

| Symptom | Checks |
|---|---|
| No plot series | Confirm the selected runtime, hook execution, and that `ctx.plot` is reached. |
| Series exists but no points | Check indicator readiness and ensure values are finite numbers. |
| Values appear delayed | Candle-based strategies publish from completed-bar hooks; wait for the bar to close. |
| Marks are missing | Confirm the relevant branch executes and the marker name/message are non-empty. |
| Too many series | Reuse a stable series name; do not include timestamps or values in the name. |
| Plot transport error | Inspect runtime WebSocket connectivity and backend `STRATEGY_PLOT_UPDATE` events. Strategy execution is designed not to fail because a plot transport callback fails. |
| Plot history is short | The buffer is intentionally bounded and keeps only the most recent points. |

## 8. Architectural boundaries

- Strategy source decides what values and markers are useful.
- The strategy-engine package validates and buffers telemetry.
- RuntimeRegistry drains deltas and the application engine publishes events.
- The broadcaster transports events to the authenticated console.
- The Analysis workspace renders the data for the selected runtime.

Do not open sockets, import frontend components, or publish WebSocket events directly from strategy source. Keep plots observational and keep order execution in the host execution pipeline.
