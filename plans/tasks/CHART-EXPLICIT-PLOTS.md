# CHART — Explicit ctx.plot() Series

**Status:** IN_PROGRESS
**Owner:** Owen Ssemanda / implementation owner: OpenCode
**Branch:** r2/runtime-correctness-and-security
**Authority:** plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md §3.4.2, §4.4.2, §4.4.5

## Objective

Polish the existing explicit `ctx.plot()` pipeline so only values explicitly plotted by strategy hooks become chart series. Plot series must be immediate, incremental, timestamped, runtime-scoped and recoverable by snapshot plus live delta.

## Scope

- Optional display metadata on `ctx.plot()`.
- Sensible defaults compatible with existing `ctx.plot(name, value)` calls.
- Explicit plot types: price overlay, oscillator pane, histogram, and custom/line series.
- Multiple named series sharing an optional group/pane.
- Immediate per-call publication through the existing PlotBuffer/onChange pipeline.
- Bounded historical plot snapshot and live delta recovery.
- Main-chart overlay/pane/histogram rendering.
- Keep warmup from executing hooks or producing strategy plots.
- Keep partial warmup as DEGRADED until sufficient history and indicators are ready.

## Non-goals

- No automatic plotting of configured indicators.
- No automatic indicator discovery or history generation.
- No frontend indicator mathematics.
- No new lifecycle hooks or strategy methods.
- No runtime identity, broker mode or candle-cap change.

## Proposed contract

```js
ctx.plot("fastEma", fast.value);
ctx.plot("rsi", rsi.value, { pane: "oscillator", min: 0, max: 100, color: "#..." });
ctx.plot("macd", macd.value, { group: "macd", pane: "oscillator", type: "line" });
ctx.plot("signal", signal.value, { group: "macd", pane: "oscillator", type: "line" });
ctx.plot("histogram", histogram.value, { group: "macd", pane: "oscillator", type: "histogram" });
```

Existing two-argument calls remain valid. The metadata argument is additive and optional.

## Acceptance

- Only `ctx.plot()` calls create plot series; indicator configuration alone creates none.
- The first call creates the series immediately.
- Subsequent calls append the timestamped value and extend the same named series.
- Optional metadata controls pane/type/style without frontend name inference.
- Existing two-argument calls default to overlay line behavior.
- Snapshot recovers the complete bounded plot history at reconnection.
- Live plot events are incremental deltas and do not replay or manufacture warmup data.
- Warmup does not invoke hooks or create plot points.
