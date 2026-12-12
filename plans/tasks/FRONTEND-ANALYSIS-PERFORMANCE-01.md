# FRONTEND-ANALYSIS-PERFORMANCE-01 — Analysis, realtime and editor lifecycle

> Status: IN_PROGRESS
> Owner: ChatGPT implementation; Owen is product/architecture approver.
> Scope: all five phases below, including backend contracts, persistence, events, APIs and `front_end_next/`.
> Legacy `front_end/`: read-only reference; do not modify unless Owen explicitly changes this boundary.
> Repository state: existing dirty checkout on `engine/s0-safety-net`; preserve every pre-existing change. No reset, clean, broad staging, stash-overwrite or unrelated commits.
> Scope approval: Owen explicitly expanded this workstream to all five phases on 2026-11-30.

## Product outcome

Make CoreX a backend-authoritative, realtime-first console. Analysis is the charting and run-inspection workspace for PAPER/LIVE runtime instances and BACKTEST jobs/reports. Strategies remains the authoring workspace. Runtime ownership and execution continue independently of browser navigation, account selection and user sign-out.

## Confirmed findings (2026-11-29)

1. `AnalysisPage.tsx` has no backtest launch mutation/form. `backtestsApi` implements only GET report list/detail, despite backend POST `/api/backtest/:strategyId`, job list/detail/cancel, uploads and progress routes existing.
2. Analysis labels BACKTEST as a runtime mode filter; backend runtime registry only lists broker runtimes. Backtests are jobs and persisted reports, not broker runtime modes.
3. Analysis polls `GET /api/run/runtimes` every 15 seconds and exposes a manual Refresh button. This is contrary to the realtime-first requirement.
4. The global authenticated WebSocket already exists. It invalidates runtime/strategy query prefixes on lifecycle events and caches BACKTEST_PROGRESS by job ID. Analysis currently does not consume the job cache or subscribe to backtest job state.
5. Runtime uptime is server-derived from `startedAt` in `GET /api/run/runtimes`; a UI can display a continuously advancing elapsed duration locally from the server timestamp without polling the server.
6. Monaco is actually used in `front_end_next` (not CodeMirror). StrategiesPage uses `key={activeDoc.id}` and conditionally renders one editor, forcing editor teardown/remount when switching open strategy documents. React Router also unmounts StrategiesPage when navigating to another route.
7. `front_end_next` package baseline tests pass (49/49) and TypeScript typecheck passes. A production build attempt via the local command tool failed internally; prior task notes document a high-memory Vite build requirement.
8. The running frontend is on port 5174. Its captured Vite logs contain repeated ECONNREFUSED proxy failures for API and WebSocket-ticket requests during periods when the engine was unavailable. Engine port 3000 currently responds. Browser inspection is blocked because UI_BASE_URL is not configured in the local UI inspection service.
9. Runtime account API distinguishes trading accounts (`paper` / `live`) from account-owned connector connections. Runtime start currently accepts only an active PAPER trading account; LIVE is explicitly rejected by the backend. Connector labels/providers must not be mistaken for runtime modes or trading account types.
10. The current frontend's realtime event handlers are partial: strategy lifecycle events invalidate runtime lists; plot/metric events are cached under runtime-specific keys, but Analysis currently reads only the bounded session activity array. This can lose plot history and causes charts to depend on event retention/session lifetime.

## Required architecture

- Keep one authenticated WebSocket client per signed-in user, scoped by backend ticket/session. Do not create per-tab sockets.
- Use REST for initial snapshots, user-authorized commands, and reconciliation after reconnect. Use WebSocket events for live deltas. No periodic runtime polling and no manual refresh control in Analysis.
- Keep server-owned state (runtime identity, status, account, start time, uptime basis, backtest jobs, results, metrics) authoritative. Local UI state may format elapsed time but must not invent lifecycle transitions.
- User sign-out/account switch must never send runtime stop. Backend user ownership and account authorization remain the security boundary.
- Strategies editor must preserve its mounted Monaco editor and models across document/tab changes and navigation away/back; preserve unsaved buffers, diagnostics, cursor/scroll and per-user workspace state.
- Analysis layout: runtime selector and PAPER/LIVE runtime monitor; TradingView-style chart region for verified market candles plus strategy plots/trade markers; side panel for current trades/positions/metrics when authoritative APIs provide them; backtest launch and job progress in Analysis; bottom dock for activity and persisted reports; expandable chart/workspace.
- Backtests are job entities, not runtime modes. A backtest launch creates a server-owned job and a report when complete. Progress/cancellation is keyed to the authenticated user's job.
- Do not fabricate candle/equity/trade series. Use verified engine/API event contracts only; record missing backend contracts as known issues rather than synthesizing data.
- Remove verbose marketing/observability helper copy and stale “refresh/live stream/runtime updates enabled” labels. Show compact server-health and WebSocket connectivity indicators in the shell.

## Five-phase delivery plan (Owen-approved 2026-11-30)

These phases are sequential. A phase is not DONE until its acceptance checks, evidence, and task/handoff updates are complete. Keep one coherent implementation branch/workstream and do not claim browser or live-runtime acceptance without actually exercising it.

### Phase 1 — Shared performance pipeline (foundation)
- Reuse one package-owned metric contract/accumulator for PAPER runtime and BACKTEST; remove the active PAPER dependency on the older competing metrics implementation only after consumer inventory and parity tests.
- Feed the accumulator authoritative account-equity observations and closed-trade records. Open-position unrealised P&L affects equity/drawdown on price updates; trade count, win rate and closed-trade statistics change only on close.
- Preserve explicit gross P&L, commission/fees, net P&L, initial capital, currency, event timestamps and source/runtime identity. Do not infer missing prices, fees or currency.
- Publish versioned, user/account/runtime-scoped metric snapshots on open, market valuation changes, close and relevant account changes. Reconnect must reconcile from an authoritative snapshot.
- Persist snapshots as rebuildable analytics projections, not as a competing financial ledger. Conform to `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`; do not use JS Number as authoritative accounting arithmetic or bypass the approved accounting journal direction.
- Acceptance: PAPER/BACKTEST parity tests for equivalent inputs; open-position MTM/drawdown tests; closed-trade/fee tests; no duplicate or cross-user events; persistence/restart/reconnect tests; event-contract tests.

### Phase 2 — Complete backtest report pipeline
- Return full timestamped per-bar equity history from `corex-backtest` and preserve timestamps, currency and provenance through engine persistence and report APIs.
- Reconcile summary metrics, equity curve, drawdown/underwater series and trade ledger to the same run-scoped source of truth. Do not reconstruct the per-bar curve from closed trades.
- Add time-axis/currency-axis equity chart with initial-capital reference and useful hover details; add drawdown percentage and absolute peak-loss chart; add chronological per-trade net P&L graph with execution markers only where real data exists.
- Persist the complete trade ledger; remove the 20-trade truncation. Add user-scoped server pagination, collapsible table and CSV/JSON exports backed by real authorized API operations.
- Acceptance: deterministic golden report; summary/curve/ledger reconciliation; >20-trade regression; user-scope and pagination tests; export content/authorization tests; frontend chart and report browser checks.

### Phase 3 — Activity and alerts
- Audit event producers, schema, broadcaster routing, frontend subscriptions and reconnect behavior end-to-end. Correct missing event types without leaking across users/accounts/runtimes.
- Add durable, user-scoped activity history with filters for strategy, runtime, account, category and severity; distinguish empty history from disconnected transport and incomplete synchronization.
- Implement structured risk/operational alerts with severity, event time, affected account/runtime, explanation, acknowledgement and resolution lifecycle. Cover only conditions backed by real engine signals (e.g. drawdown/daily-loss breach, margin, broker/feed disconnect, rejected order, unexpected runtime stop).
- Wire notification preferences through existing settings services. Do not invent producers or report a risk condition that the backend has not actually evaluated.
- Acceptance: producer-to-database-to-API-to-WebSocket tests, authorization/isolation tests, replay/reconnect tests, acknowledgement/resolution tests and UI browser checks.

### Phase 4 — Strategy workspace cleanup
- Simplify Runtime controls while preserving capability gates and runtime ownership. Remove duplicate mode notices; keep Start Runtime primary, per-instance Stop, and Restart instances in the existing Runtime tab.
- Remove duplicate Validate/Save controls. Save remains the primary compile-and-save operation; Revert remains an icon action; Diagnostics displays compiler results without duplicating actions. Preserve actionable compiler errors/warnings and separate them from static capability notices.
- Make editor controls icon-led with accessible labels/tooltips; improve spacing, responsive layout and diagnostics readability without hiding useful information.
- Acceptance: interaction tests, keyboard/accessibility checks, no duplicate actions/notices, save/compile regression tests and browser checks at desktop/tablet/mobile widths.

### Phase 5 — Settings and recovery
- Centralise Monaco font size, theme, minimap, word wrap and application appearance in the existing Settings/user-preferences architecture. Keep UI preferences separate from execution/risk/provider settings; validate and persist per user.
- Improve page-error recovery with bounded retries only for known transient/lazy-load failures, useful diagnostics/correlation details, and working navigation. Persistent rendering defects must be fixed rather than hidden by retry loops.
- Reproduce and resolve the Save-hover/loading behavior in a real browser; distinguish editor loading from active save requests.
- Acceptance: settings persistence and identity-isolation tests, theme/editor preference restoration, retry-bound tests, navigation recovery tests, Save-hover browser reproduction and production build.

## Cross-phase engineering gates
- Follow the accounting architecture; metric snapshots/reports are projections and never a second financial source of truth.
- Do not change database/accounting contracts merely to fit a frontend. Do not touch LIVE/PAPER runtime state or restart the engine without a safe maintenance window and explicit approval.
- No fabricated market, equity, trade, risk or alert data. Missing contracts are documented and block the affected acceptance claim.
- Preserve all unrelated dirty/untracked files. Stage explicit task paths only; do not commit or push without a separate explicit instruction.
- At each pause, update this task's handoff, `plans/KNOWN_ISSUES.md` where appropriate, and `plans/context-handoff-summary.md` with exact next action and verification state.

## Work packages

### F1 — Editor lifecycle and navigation performance
- Remove strategy-ID React key from the Monaco host and switch Monaco models by stable per-strategy URI/path.
- Verify `keepCurrentModel`/model disposal semantics; no leaked editor models when strategy tabs close or identity changes.
- Preserve StrategiesPage after first visit while other routes are selected (hidden mounted workspace), or use an equivalent stable editor host.
- Avoid reinitializing worker/bootstrap configuration and theme on every editor mount.
- Add regression tests for editor host stability/model switching and navigation persistence where feasible.

### F2 — Realtime state correctness
- Remove Analysis 15-second polling and manual refresh.
- Update runtime snapshots from lifecycle events or invalidate only when a server event is a delta/incomplete snapshot; reconcile once after reconnect.
- Derive displayed uptime from server-provided `startedAt` with a lightweight display clock, not network polling.
- Keep event history and chart series in bounded user/runtime-scoped stores; do not rely solely on the generic activity bell buffer.
- Consume BACKTEST_PROGRESS in Analysis using the authenticated user/job identity.
- Remove the “Realtime updates enabled” static wording from Runtimes; show actual transport state.

### F3 — Backtest workflow in Analysis
- Implement typed API contracts for dataset uploads, job submit/list/detail/cancel and report list/detail, matching current backend routes.
- Add schema-driven strategy selection/parameters, symbol/timeframe, capital/range, online/offline dataset selection, and account-owned data-connection selection for online jobs.
- Submit multipart only for a new CSV upload; otherwise submit uploadId or online connection pin as required by the backend.
- Show job queue/running/progress/cancel/error/success state from authenticated job events and REST reconciliation.
- Open completed report in Analysis chart/detail view; keep report list in bottom dock.
- Validate report chart data against actual report structure and engine artifacts before drawing market/equity curves.

### F4 — Analysis workspace and layout
- Separate runtime filters (ALL/PAPER/LIVE) from backtest jobs/reports.
- Provide an obvious Start Backtest action in Analysis.
- Provide selected runtime chart with symbol/timeframe/strategy identity, metrics, trade/position panel when supported.
- Expand/collapse chart workspace to fill the available content container.
- Move Start Runtime to an accessible central/lower runtime workspace action; retain backend capability gating.
- Remove unnecessary helper copy and redundant summary tiles; use compact health/connectivity icons.

### F5 — Identity and runtime isolation acceptance
- Preserve existing per-user cache/session cancellation and backend owner checks.
- Verify two-user browser scenario: User A runtime remains ACTIVE after logout; User B cannot list, inspect, receive events for, or control User A's runtime.
- Verify account switch only changes account-scoped selection/forms and never terminates a runtime.
- Do not restart the engine while a live runtime could be interrupted without an explicit maintenance window.

## Verification / acceptance

- `front_end_next`: tests, typecheck and production build.
- UI browser checks for Strategies tab/document switching, navigation away/back, Analysis, Runtimes and Backtest submit/progress/report.
- API contract tests against current backend route payloads.
- WebSocket tests for runtime lifecycle, metrics/plots, backtest progress and reconnect reconciliation.
- Confirm no frontend periodic runtime polling or manual refresh remains.
- Confirm no files in legacy `front_end/` are modified.
- Confirm runtime continuity across account/user changes with authenticated two-user acceptance.
- Keep unresolved backend chart/position contracts in `plans/KNOWN_ISSUES.md`.

## Execution note

This repository already contains substantial uncommitted work. Make narrow, reviewable edits only inside `front_end_next/` and this task plan. Do not commit/push or alter unrelated dirty files during this workstream.
