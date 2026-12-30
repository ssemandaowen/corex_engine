# CHART — onPlot Historical and Live Plot Evaluation

**Status:** IN_PROGRESS
**Owner:** Owen Ssemanda / implementation owner: OpenCode
**Branch:** r2/runtime-correctness-and-security
**Approved:** 2026-12-14 — additive optional plotting surface
**Authority:** Owen explicit approval; target architecture amendment required after implementation

## Objective

Add an optional `onPlot(ctx, bar)` plotting surface separate from the five trading lifecycle hooks. Historical plotting reuses `IndicatorManager`, `ContextBuilder` and `PlotBuffer` to produce timestamp-aligned plot snapshots without invoking trading hooks or exposing trading operations.

## Scope

- Optional `onPlot(ctx, bar)` captured separately from trading hooks.
- Restricted plotting context: data, indicators, params, utilities and `ctx.plot()` only.
- Historical warmup pass over chronological bars.
- Historical indicator state per candle and custom calculation support.
- Live `onPlot()` evaluation for completed bars/ticks where declared.
- Live `ctx.plot()` from `onBar()`/`onTick()` remains supported.
- Complete snapshot first, incremental live deltas after.
- Overlay, pane, line and histogram metadata.
- Runtime-scoped plotting identity.

## Non-goals

- No invocation of `onStart`, `onBar`, `onTick`, `onFill`, `onStop` during historical plotting.
- No trading signals, orders, marks or state mutations in the plotting context.
- No second indicator engine.
- No unrelated lifecycle/runtime changes.
- No automatic plotting of indicators.

## Acceptance

- Existing strategies without `onPlot()` are unchanged.
- Historical bars produce chronological timestamp-aligned plot points.
- EMA values match existing IndicatorManager semantics at each historical candle.
- Custom calculations can call `ctx.plot()` from `onPlot()`.
- `onPlot()` cannot access state writes, marks, position/trading methods or broker operations.
- Snapshot is available before live update deltas.
- Live plotting appends/updates by timestamp without duplicate series or points.
- Reconnection restores plot snapshot and merges live deltas.
