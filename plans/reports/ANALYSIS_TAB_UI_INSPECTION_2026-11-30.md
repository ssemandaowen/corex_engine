# Analysis tab UI inspection — 2026-11-30

## Scope and method
- Inspected the authenticated CoreX Console at `http://localhost:5174/analysis` using the visible UI only.
- Navigated the Analysis workspace, runtime inspector tabs, Backtest Reports panel, report detail, and New Backtest dialog.
- Did not inspect backend routes or make source-code changes. Did not submit a new backtest or upload a CSV.
- This is a UI observation record, not proof of the underlying API/data correctness.

## Observed workspace state
- One PAPER runtime is listed: Rapid / EURUSD / 5m; UI status ACTIVE.
- Runtime inspector showed 0 ticks received, 0 processed, 0 delivery failures, 0 activity events.
- Chart rendered 100 candles and displayed an EURUSD price, while the selected runtime reported no live ticks.
- Plots tab showed 0 and the empty state said no strategy plot series had arrived in the current session.
- Metrics tab showed 0 and explicitly described its dependency on `STRATEGY_METRICS_TICK`.
- The UI warns that events from before socket connection are not replayed. This makes a clear distinction between current-session live telemetry and historical chart candles important.

## Backtest Reports observations
- Reports panel shows 72 saved reports.
- The selected latest RapidFireTest report (EURUSD, 1m, 2026-11-30 1:14 PM) reports 1,000 bars processed and 19 trades.
- Summary includes Sharpe 9.5124, win rate 0.5789, gross loss 0.0036, gross profit 0.0065, max drawdown 0, total return 0, ending equity 10,000.0029, 11 winning trades and 8 losing trades.
- Equity curve says 20 verified points.
- Trades section explicitly says “first 12” and renders only Symbol, Side and Profit. No next/previous/page-size control was visible in the report detail. Seven trades are therefore not accessible from the visible table in this report view.
- The report table does not visibly expose trade timestamp, entry/exit time, entry/exit price, quantity/size, fees, duration, exit reason, or trade/position ID. Those fields are needed to investigate fills and render reliable entry-to-exit boxes.
- Selecting the second report (same strategy/symbol/timeframe, earlier run) changes the report metrics and trade values, but it still shows “first 12” with no visible pagination controls. The 12-row limitation is therefore not unique to the latest report.
- Treat the metric combinations as a reconciliation candidate, not a confirmed calculation defect: total return is displayed as 0 while ending equity is 10,000.0029 against 10,000 starting capital; rounding/formatting may explain it. Max drawdown 0 should also be reconciled against the listed losing trades and equity series.

## New Backtest dialog
- Strategy selector defaulted to Rapid.
- Symbol selector defaulted to EURUSD.
- Timeframe choices visible: 1m, 5m, 15m, 30m, 1h, 4h, 1d.
- Data source choices: Online provider and CSV dataset.
- Defaults displayed starting capital 10,000 and data points 1,000.
- Trading account selector displayed DEMO ACCOUNT · PAPER.
- Online connection selector displayed twelvedata · v1; helper text states credentials remain server-side and resolve from the account-owned connection.
- CSV mode displayed saved datasets:
  - EURUSD · AUDCAD M1.csv · 30,469 bars
  - TEST · test.csv · 10 bars
  and an Upload CSV input. Helper text says the engine validates the CSV and stores it under the user's identity.
- “Include trades in the saved report” checkbox was checked.
- No job was submitted. Floating/minimize/drag/resize behavior during an actual running job was therefore not tested.

## Confirmed UI gaps / work items
1. **Trade pagination (high):** report says 19 trades but only first 12 are shown. Add server-backed cursor/page pagination, total count, page size, next/previous navigation, and stable ordering. Preserve report identity and avoid loading every trade into the browser.
2. **Trade detail contract (high):** expand rows/details to include trade ID, symbol, side, entry/exit timestamps, entry/exit prices, size, gross/net P&L, fees/commission, duration, and exit reason. Keep values sourced from the saved report, not reconstructed from display-only signals.
3. **Chart trade overlays (high):** derive entry/exit markers and position rectangles from persisted execution/fill lifecycle records, with stable trade IDs and entry/exit timestamps/prices. Do not infer trades from strategy signals.
4. **Runtime market-data health (high):** chart shows historical candles while selected ACTIVE runtime has zero live ticks. Expose separate historical-data and live-feed freshness indicators, last-tick age, and explicit states (connecting/live/stale/disconnected/disabled); show a visible empty/stale warning when no live tick is arriving.
5. **Strategy plot delivery (high):** Plots remains empty. Define plot payload contract (runtime ID, series ID/name, timestamp, value, plot type/scale, optional style), distinguish price overlays from oscillator/secondary-pane series, and show per-runtime received/processed/dropped counters or last-update age.
6. **Strategy metrics delivery (medium):** Metrics empty state explains event dependency but gives no last-event timestamp or delivery status. Add last update, metric names/units, stale state and event health.
7. **Runtime Activity (medium):** Activity count is 0 and no events arrived this session. Add event category filters, timestamp, severity, runtime correlation ID and a clear distinction between no events vs disconnected/not subscribed.
8. **Report list management (medium):** 72 reports are shown in the panel; no visible report-list pagination, filtering, search, sorting or date range controls appeared in the inspected state. Add server-side pagination and filters (strategy, symbol, mode, status, date range) with deterministic sorting.
9. **Backtest workspace lifecycle (medium):** setup dialog is a modal. The intended draggable/resizable/minimizable persistent floating workspace was not demonstrated. Preserve one workspace across configuration → queued → running → terminal → report, with progress stage, cancellation, runtime/job activity and a minimized state.
10. **Report metric consistency (medium):** verify return, ending equity, drawdown, Sharpe and win/loss figures against the same persisted trade/equity ledger and document display precision. Current screen alone does not prove a calculation bug.

## Management protocols to establish
- **Report identity and ownership:** every report and trade query is scoped by authenticated user/account and immutable report ID; reject cross-user/report access.
- **Snapshot immutability:** a completed report pins strategy revision, symbol/instrument identity, timeframe, dataset identity/content hash or provider connection/settings version, initial capital, execution assumptions, and engine/package version.
- **Trade query protocol:** stable ordering by (entry timestamp, trade ID); cursor pagination; total trade count; page size cap; consistent snapshot token/report version; explicit empty/loading/error states.
- **Execution lifecycle:** distinguish order submitted, accepted, partially filled, filled, position opened/adjusted/closed, rejected and cancelled. Persist fill IDs and position/trade correlation IDs. Partial exits must be represented without fabricating one-to-one order/trade relationships.
- **Chart overlay semantics:** overlays reference canonical execution records and exact timestamps/prices; strategy annotations remain a separate layer. Idle periods must come from explicit runtime-active/paused/disconnected intervals, not inferred from missing signals.
- **Realtime telemetry:** all events carry runtime ID, account/user scope, symbol, provider connection/version where relevant, event ID and event timestamp. Track last event age, sequence/gap and delivery counters independently for market data, strategy plots, metrics, execution and activity.
- **Backtest job lifecycle:** job ID and report ID remain correlated; explicit QUEUED/RUNNING/CANCELLING/SUCCEEDED/FAILED/CANCELLED states; monotonic progress; cancellation is idempotent; terminal state and artifacts are durable; UI reconnect can recover current job/report state.
- **Data-source selection:** online jobs pin the account-owned connection and settings version; CSV jobs pin dataset ID and content hash. UI selection is a request, while the server validates ownership and freezes the exact revision.
- **No silent inference:** missing data, missing plots, absent fills, stale feed and unavailable history are explicit states. Do not substitute signals for fills, live data for historical data, or a global provider for an account-owned connection.

## Priority order
P0: fix trade pagination and expose complete persisted trade details.
P1: establish execution/fill lifecycle and chart overlays; resolve zero-tick runtime visibility and strategy plot delivery.
P2: improve report list management, metric reconciliation, activity/metrics observability.
P3: persistent floating Backtester workspace and interaction polish.

## Verification still required
- Inspect older reports and compare trade-table behavior across report shapes.
- Test next/previous trade pages once implemented, including exactly 12, 13, 19 and 0 trades.
- Verify the report list pagination/filter behavior beyond the currently visible 72-item state.
- Submit a controlled PAPER/offline backtest only with explicit approval; inspect queued/running/completed UI and ensure no live order path is involved.
- Verify trade rows against persisted report data and reconcile summary metrics with the full equity/trade ledger.

## Development checkpoint — P0 trade report UI
- **IMPLEMENTED IN CURRENT WORKTREE:** Removed the hard-coded first-12 slice from the Analysis report view. The trade table now paginates the rows available in the saved report payload (12 per page), resets to page one when the selected report changes, and exposes Previous/Next controls with a visible row range.
- **TRADE DETAILS:** Added columns for trade ID, symbol, side, entry/exit timestamps, entry/exit prices, quantity, gross P&L only when the report supplies a gross value (otherwise shown as unavailable), fees/commission, net P&L, derived holding duration, and exit reason/reason. The wide table scrolls horizontally rather than compressing fields.
- **BOUNDARY:** This is client-side pagination over the trade rows already returned in the report. The current report builder retains at most 20 trades in the report snapshot; reports with more than that still require a durable full-trade ledger and a user-scoped cursor-paginated API. Do not describe that backend requirement as solved.
- **BROWSER VERIFIED:** The authenticated Analysis UI displayed the selected 19-trade report as page 1 (1–12); Next displayed page 2 (13–19); Previous returned to page 1. Switching between the two existing 19-trade RapidFireTest reports reset pagination to page 1. Trade ID, symbol, side, entry/exit timestamps and prices, quantity, fees, net P&L and derived duration rendered. No new backtest was submitted.
- **DATA LIMIT CONFIRMED:** Gross P&L and exit reason are absent from the existing persisted trade rows and therefore display as unavailable. These require backend/report-ledger support rather than UI inference.
- **NOT RUN:** No build, automated test, database query, or service restart was performed.
