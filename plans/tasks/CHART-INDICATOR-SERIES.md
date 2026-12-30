# CHART — Indicator Series and Warmup Completeness

**Status:** IN_PROGRESS
**Owner:** Owen Ssemanda / implementation owner: OpenCode
**Branch:** r2/runtime-correctness-and-security
**Authority:** plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md §4.4.2, §4.4.5, §8

## Objective

Add separate configured-indicator output history that is populated during warmup and live completed-bar updates without executing strategy hooks. Keep `ctx.plot()`/`ctx.mark()` as the independent strategy-authored telemetry system.

## Scope

- Package-owned bounded indicator output history.
- Historical candle timestamp on each captured indicator point.
- Readiness, current value, previous value and missing-value behavior.
- Snapshot plus live delta transport metadata.
- Partial warmup must mark the runtime DEGRADED and must not claim full readiness.
- Reconnection snapshots for indicator and strategy plot data.
- Main-chart overlay/pane rendering contract for the reference frontend.

## Non-goals

- No warmup execution of `onStart`, `onBar`, `onTick`, `onFill` or `onStop`.
- No synthetic strategy signals, marks or plots during warmup.
- No strategy-sandbox change.
- No runtime identity or broker-mode change.
- No 5,000-candle limit change.

## Implementation evidence

- Package indicator history test: `2/2` PASS.
- Warmup lifecycle test: `5/5` PASS, including partial-history rejection and hook isolation.
- Plot broadcaster test: `4/4` PASS, including indicator-only live publication.
- Frontend TypeScript: `npm run typecheck` PASS.
- Backend JavaScript syntax: changed lifecycle, registry and route files pass `node --check`.

## Remaining limitations

- Oscillator and histogram metadata is parsed and transported, but the chart currently renders only `overlay` indicator series. Dedicated pane layout and controls remain work to complete.
- Live indicator deltas are carried in `STRATEGY_PLOT_UPDATE`; reconnect snapshot is provided by the runtime telemetry route.
- Full browser WebSocket replay/reconnect and real-provider verification remain human/operational work.

## Acceptance

- Warmup updates indicator state once per bar and records each configured named output with the original candle timestamp.
- Warmup that receives fewer bars than requested returns incomplete and leaves runtime DEGRADED.
- Indicator values unavailable before readiness are represented explicitly, not as fabricated zero values.
- Live updates append/replace the current candle timestamp without strategy-hook execution.
- Strategy plot and indicator outputs remain separate payload structures.
- Opening/reconnecting to a runtime receives an authoritative snapshot followed by live deltas.
- The frontend renders indicator series on chart-owned overlays/panes, with metadata-based placement.
