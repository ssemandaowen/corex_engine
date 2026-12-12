# CoreX Analysis Workspace

**Status:** UI foundation implemented in `front_end_next`; API-driven backtest reports and runtime registry are wired; chart coverage is currently limited to telemetry the engine actually emits.

## Ownership

- `front_end_next/` is the authoritative frontend.
- The legacy `front_end/` remains untouched during the transition.
- Analysis is the single destination for strategy observability and historical run review. It is not a second execution engine.
- The backend remains authoritative for runtime identity, status, account binding, metrics and report contents.

## Workspace structure

1. **Mode filter:** All, PAPER, LIVE and BACKTEST. The filter reflects server-returned runtime modes; it does not enable a mode.
2. **Runtime registry:** Lists registered runtime instances with strategy, symbol, account, mode, status, uptime and delivery telemetry.
3. **Selected runtime monitor:** Displays the selected runtime's current identity and tick-delivery counters.
4. **Metric trends:** Builds small time-series views from numeric fields in `STRATEGY_METRICS_TICK` events, ordered chronologically. These are runtime metrics, not fabricated market candles.
5. **Strategy plots:** Reconstructs named time-series from the engine's `STRATEGY_PLOT_UPDATE` `series` deltas and displays their timestamped points; plot marks are listed alongside the charts.
6. **Bottom report dock:** Switches between the selected runtime's session activity and persisted backtest reports. The dock is collapsible, and report detail is fetched only for the selected report.

## Navigation and execution handoff

- A successful PAPER runtime start from Strategies navigates to `/analysis?runtimeId=<runtimeId>`.
- The Analysis page selects that runtime when it appears in the registry.
- `/backtests` redirects to `/analysis` to preserve existing bookmarks.
- LIVE remains visibly gated while the engine rejects LIVE execution. The frontend must not make it appear available.
- BACKTEST is represented by saved reports in Analysis; a BACKTEST tab is not treated as a running broker runtime.

## Strategies workspace decisions

- Strategy creation is owned by the Explorer. The duplicate header and tab-strip create actions are removed.
- Each open strategy tab owns its close action; the duplicate “close active tab” action is removed.
- Explorer and output dock remain independently collapsible.
- Parameters/Properties inspector is independently collapsible from the editor toolbar.
- The page no longer subscribes to the high-frequency activity array. Runtime and Activity panels subscribe only when mounted.
- Account data is fetched when the Runtime dock is opened; runtime data is fetched only when a strategy document is active.
- The editor remains CodeMirror 6 in `front_end_next`. The old frontend's Monaco editor is not part of this authoritative workspace.

## Data and capability boundaries

- Backtest report list: `GET /api/backtest`.
- Backtest report detail: `GET /api/backtest/:reportId`.
- Runtime registry: `GET /api/run/runtimes`.
- Live metrics and plot updates are consumed from the existing authenticated WebSocket stream.
- Analysis charts include numeric runtime metric trends from `STRATEGY_METRICS_TICK` and actual named strategy plot series from `STRATEGY_PLOT_UPDATE` (`series[name][] = {time,value}`). True market-candle/equity charting still requires a verified candle/equity event or API contract; do not infer candles from strategy plot or activity payloads.
- Backtest launch configuration, job cancellation/progress controls and full report charting are follow-on implementation work. Do not duplicate legacy UI logic without first reconciling it with the new backtest package and current backend routes.
- Realtime activity is session-scoped and capped by the shared client store. It is not a durable audit/history source and events that predate the current socket session are not replayed.

## Verification performed

- `npm run build` in `front_end_next`: passed (TypeScript and Vite production build).
- `npm run test` in `front_end_next`: 43 tests passed.
- Vite dev server returned HTTP 200 on the local preview port.

## Remaining acceptance work

- Verify the UI against a running authenticated CoreX engine with real runtime, metrics, plot and backtest report records.
- Add contract tests for report list/detail response shapes and runtime-to-event matching.
- Add verified market candle/equity chart data sources when their contracts are ready.
- Port the backtest launch and job workflow into Analysis only after reconciling it with `packages/corex-backtest`; do not simply copy the legacy BacktestSubTab.
- Add browser-level tests for collapsing the Explorer, inspector and bottom report dock, navigating after a PAPER start, and selecting a saved report.
