# CoreX Console — Frontend Build Plan

**Prepared:** 2026-11-26  
**Status:** F0 IN PROGRESS — `front_end_next` is authoritative; Strategies workspace and Analysis foundation implemented; runtime/report integration verification remains open  
**Source:** CoreX Console: Front-End Proposal (2026-11-26), reconciled against the current local checkout.

## 1. Objective

Build a new operator console as a clean frontend implementation. The console presents server-owned state and sends explicit commands; it does not calculate authoritative trading/accounting state, infer runtime state, invent missing data, or own provider selection.

`front_end_next/` is the authoritative frontend for all new UI work. The legacy `front_end/` is read-only during this transition: preserve it and do not duplicate new features there. Do not delete, overwrite, or archive it until the replacement reaches cutover acceptance.

## 2. Adopted design baseline

- Six destinations: Overview, Strategies, Runtimes, Analysis, Accounts, Settings. Analysis combines live runtime monitoring with completed backtest reports.
- Persistent application shell: collapsible sidebar, top bar, account context, explicit PAPER/LIVE mode, realtime connection state, notifications and user menu.
- REST loads durable/current snapshots; one authenticated WebSocket transports live changes.
- TanStack Query owns server-state caching; Zustand is limited to UI-local and high-frequency stream state.
- Zod validates API and event payloads at boundaries.
- Feature modules own their page queries, types, components and routes. Shared transport, contracts, formatting and UI primitives live in core.
- Every data view handles loading, empty, error and loaded states. Refreshes retain prior data until replacement data is ready.
- LIVE actions require explicit confirmation that identifies account, runtime/strategy, symbol and action.
- No placeholder market, account, runtime, balance, position or performance data.

## 3. Reconciliation with the current checkout

### Confirmed locally

- The backend mounts authenticated `/api/accounts` routes. `GET /api/accounts` lists the caller's accounts; create, default and archive operations are also present.
- Account-scoped connection routes exist under `/api/accounts/:accountId/connections`, including list, create, read, update and revoke.
- A trading account can own multiple connections, including multiple instances of the same provider. Connector schemas are available through `/api/accounts/connector-types`.
- Connector secrets are not part of the public connection representation. The UI must never expect to read stored credentials back.
- The backend exposes an authenticated `/ws` endpoint. The broadcaster defaults clients to the `status` channel; additional channels and symbol subscriptions are explicit.
- WebSocket events include user-scoped execution, position, portfolio, strategy and backtest event families. The exact event/channel map and payload schemas must be extracted from the current constants and broadcaster before feature implementation.
- The current frontend is already React + TypeScript + Vite, with React 19, Zustand, Tailwind 4, Axios and Lightweight Charts. It currently has Monaco and Recharts as well.

### Corrections to the proposal

1. **Account switcher is not blocked by a missing account-list route in this checkout.** Use `GET /api/accounts` and the account-scoped resource model. Do not assume the proposal's GitHub-main snapshot describes unpublished local changes.
2. **Do not model connectors as a single provider toggle.** The account owns multiple connection resources. A connection has a connector type and versioned configuration; provider-specific forms are generated from the server's connector schema registry. Keep connection identity explicit in requests and displayed diagnostics.
3. **Remove all MT5 bridge assumptions from the new UI.** Do not show an MT5 health light, terminal selector, MT5 channel, bridge setup, or MT5 execution switch. Use the supported broker/account connection health model. Any future terminal integration is a separate approved design, not a hidden fallback.
4. **Do not treat the old frontend's mode toggle as authority.** Account identity and mode are server-resolved. The UI may request a selected account/context, but it must never fabricate or override account mode in broker commands.
5. **Do not implement the old proposal's mode-only balance/settings assumptions without checking the account resource contract.** Bind balances, positions, connection settings and actions to the selected account ID wherever the backend contract requires it.
6. **No frontend-driven backend redesign.** Record genuine missing contracts as blockers. Do not add convenience endpoints or change server ownership merely to match a component.

### Known transport/security issue

The original browser WebSocket path accepted reusable JWTs in the query string. F0 now adds `POST /api/auth/ws-ticket`, protected by the existing auth guard, issuing a 30-second single-use ticket. The upgrade handler consumes it once and revalidates the original JWT/session. The replacement client uses only this ticket flow. The legacy `?token=` fallback remains temporarily for the old frontend and must be removed after cutover. Ticket storage is process-local; shared storage is required before multi-process engine scaling. Live upgrade/replay/session-revocation verification remains an F0 acceptance item.

## 4. Stack decision proposal

Use the proposal's recommended stack, subject to a short F0 dependency/build spike:

- React + TypeScript + Vite
- React Router
- TanStack Query for server state
- Zustand only for UI state and high-frequency stream state
- Zod for runtime contract validation
- Tailwind CSS + Radix primitives
- TanStack Table + TanStack Virtual for large datasets
- CodeMirror 6 for strategy editing (verify diagnostics, completion and editing needs before locking)
- TradingView Lightweight Charts for candles and equity curves
- React Hook Form + Zod for schema-driven forms
- Vitest + Testing Library + MSW; Playwright for critical end-to-end flows

Do not install dependencies or replace the existing frontend package until the implementation location and branch/worktree are selected. Avoid retaining multiple chart libraries or editors without a demonstrated feature need.

## 5. Frontend module boundaries

```
front_end/
  src/
    app/                 providers, router, shell, boot sequence
    core/
      api/               HTTP client and typed endpoint functions
      auth/              session, guards, role checks
      realtime/          single socket, reconnect, subscriptions, dispatch
      config/            runtime configuration and shared constants
      ui/                design-system primitives
      lib/               formatting, dates, decimal-safe display helpers
    contracts/           Zod schemas for REST and WebSocket boundaries
    features/
      overview/
      strategies/
      runtimes/
      analysis/
      accounts/
      settings/
```

Feature-to-feature imports are forbidden. Shared code moves into `core` or `contracts`. No network request may run at module import time. The app root owns one socket for the authenticated session.

A future shared contracts package is desirable only after the API/event schemas are stable and both server and frontend can consume it without introducing a dependency inversion.

## 6. Delivery phases and acceptance gates

### F0 — Foundation

- Confirm the active frontend location and isolate implementation from the current dirty tree.
- Establish Vite/TypeScript config, lint/typecheck, design tokens, theme and shared UI primitives.
- Implement typed API client, normalized ApiError, auth/session boundary and login.
- Implement the single WebSocket adapter, subscription registry, dedupe, reconnect/backoff and visible connection state.
- Implement shell, route structure, lazy page boundaries and empty feature routes.
- Define REST/WS schemas from the actual backend; unknown payloads are contained and logged, not trusted.
- Add MSW tests for API/auth/socket behavior.

**Exit:** login/session works; one socket survives route changes; reconnect reloads visible-page snapshots; no import-time network calls; no fabricated state; no query-token production auth; build, typecheck and tests pass.

### F1 — Overview

- Server health and worker state, feed/provider status, account summary, runtime summary and persistent alerts.
- Health indicators must reflect actual server contracts. No MT5 bridge indicator.
- Use the default status stream and only fetch detail data when the view needs it.

**Exit:** all displayed values trace to an API response or validated event; disconnected/stale data is visibly marked; no polling loop is added to compensate for missing events.

### F2 — Strategies

- Strategy list and detail routes; create, rename, save and delete.
- Code editor with server compile diagnostics and line/column markers.
- Parameters rendered from the strategy manifest/schema.
- Runtime status is joined from the authoritative runtime state, not the strategy list's potentially stale status field.

**Exit:** compile errors map to correct source locations; delete conflict is explained; no client-side claim that a strategy is running without runtime evidence.

### F3 — Runtimes

- Runtime list/detail, explicit account and mode context, start/stop/restart, parameter patching, chart, positions, orders/fills and bounded logs.
- Subscribe to required strategy/execution/market channels and only the symbols in view.
- LIVE confirmations identify the exact target and action.

**Exit:** runtime state is consistent across Overview, Strategies and Runtimes; reconnect restores a fresh REST snapshot; charts use actual subscribed candle data; command results are not optimistic success.

### F4 — Backtests

- Dataset registration/upload/list/archive/delete and quota view.
- Backtest form built from the immutable BacktestSpec contract.
- Job list/detail, progress, cancellation, report detail and artifact download.
- Respect dataset identity, content hash, pinned strategy source and report artifact contracts.

**Exit:** upload → run → progress → report → artifact download is verified end-to-end; cancellation and failures are represented honestly.

### F5 — Accounts and Settings

- Account list/create/default/archive and account switcher.
- Multiple account-scoped connections, connector schema forms, secret write-only fields, connection version/status and revoke.
- Engine, run, chart and notification settings only where a real read/write API exists.
- Admin-only areas are gated in the UI and remain enforced by the server.

**Exit:** account and connection operations use opaque server-issued IDs; switching account invalidates/refetches account-scoped data; no credentials are echoed or persisted in browser storage.

## 7. Cross-cutting rules

- REST is the initial snapshot and recovery source. Events patch complete known state; partial events invalidate the relevant query.
- Do not use event timestamps as a substitute for server revisions where ordering correctness matters. Deduplicate by event ID; treat conflicting/out-of-order updates conservatively.
- After reconnect, restore subscriptions and refetch the visible route's queries before declaring the view current.
- Ticks/candles use a bounded per-symbol store and batched rendering; slow-changing server data remains in TanStack Query.
- Use decimal strings/decimal-safe formatting for monetary values. The frontend is a presentation layer and must not recalculate authoritative ledger balances, realized/unrealized P&L, margin or exposure.
- Opaque IDs remain opaque. Never parse composite IDs or infer account/runtime ownership from string structure.
- Every feature has loading, empty, error and loaded states; refreshes do not flash empty placeholders.
- Keep accessibility, keyboard navigation and responsive layout in the shared component system.
- Add telemetry for socket reconnects, schema failures, command latency/failure and query recovery without logging secrets or tokens.

## 8. Backend contract verification checklist

Before each feature starts, inspect and record the exact route, method, request, response envelope, auth/role requirement, event type, channel, scope, and error codes. Current known work items:

- Confirm the browser WebSocket ticket mechanism and event schema/version behavior.
- Confirm status snapshot fields and the channel for backtest progress.
- Confirm runtime start/stop/patch request contracts and runtime/account identity semantics.
- Confirm account-scoped balance, positions, order/fill and settings endpoints against the published broker resource model.
- Confirm connector schema shape, secret write semantics, connection version and provider assignment resolution.
- Confirm backtest artifact download route and report shape.
- Confirm whether any missing endpoint is a true backend gap or only absent from the proposal's older GitHub snapshot.

Backend work is restricted to the security prerequisite needed for browser WebSocket authentication: a short-lived, single-use ticket exchange. No trading, provider, accounting, runtime or strategy contracts are changed by F0.

## 9. Immediate next actions

1. Select an isolated implementation location/branch without disturbing the current dirty checkout. Keep the existing `front_end/` intact until cutover.
2. Produce an F0 contract inventory from current auth, accounts, strategy, runtime, settings and WebSocket code.
3. Run a small build spike for React Router, TanStack Query, Zod, Radix/Tailwind and CodeMirror 6.
4. Implement F0 only. Do not start F1 until F0 acceptance is green.
5. Record any server-side prerequisites as explicit blockers; do not quietly change backend contracts.

## 10. Explicit non-goals

- Reusing or cosmetically refactoring the old UI.
- Building a generic integration catalogue or hard-coding a fixed provider list.
- Reintroducing MT5 bridge/terminal features.
- Duplicating accounting, portfolio, risk or execution logic in the browser.
- Adding polling timers to mask missing WebSocket events.
- Making backend changes solely to simplify frontend components.
- Deleting the existing frontend before the replacement passes acceptance.

## 11. F0 implementation progress (2026-11-26)

### Completed in `front_end_next/`

- Clean React 19 + TypeScript + Vite scaffold, separate from the dirty legacy frontend.
- React Router route structure for all six primary destinations.
- TanStack Query provider and conservative query defaults.
- Axios API client with in-memory bearer token, normalized API errors and 401 session invalidation.
- Zod schemas for sign-in, public user and trading-account list payloads.
- Sign-in connected to the verified `POST /api/auth/signin` contract; Create account added using the existing `POST /api/auth/signup` registration contract.
- Account list connected to `GET /api/accounts`; shared account selection and PAPER/LIVE badge derive from the selected server account.
- Responsive operator shell, route-level error boundaries, explicit empty/awaiting-data states and six lazy-loaded feature page boundaries.
- App-root singleton realtime client using the authenticated one-time ticket exchange, status/feed/strategy/system/execution/runtime subscriptions, reconnect/backoff and event-ID deduplication. It never sends reusable JWTs in URLs.
- Overview and Strategies no longer expose routine Refresh buttons. Server-pushed status/feed events update the Overview cache; domain events invalidate the affected resource queries. Reconnect triggers a full query reconciliation.
- README, environment example and local ignore rules.
- F0 shell styling currently uses a small CSS-variable token layer and semantic native controls. Tailwind/Radix and the final shared component primitives remain a deliberate F0/F1 design-system spike rather than unused dependencies added prematurely.

### Validation

- `npm install --prefer-offline --no-audit --no-fund` completed in `front_end_next/`.
- `npm run build` passes after the realtime event routing changes: TypeScript no-emit check and Vite production build.
- `npm test` passes: 9 frontend tests. `node --check engine/services/broadcaster.js` passes, and `npx jest --runInBand engine/test/plotBroadcaster.test.js` passes (1 suite / 3 tests).
- `npm test` passes: 4 frontend tests covering observed auth/account envelopes, invalid account modes, ticket-only WebSocket URL construction, subscription, event-ID deduplication and cancellation during ticket acquisition.
- Backend `engine/test/wsTicketService.test.js` and `engine/test/authWsTicketRoute.test.js` pass: 2 suites / 5 tests covering cryptographic ticket issue, one-time consume, expiry, missing-token rejection and authGuard-protected route behavior; server/auth-controller syntax checks pass.
- Vite dev server starts on `http://127.0.0.1:5174`; HTTP smoke check returns 200. API proxy is configured for `/api` and `/ws` to avoid the backend's 5173-only default CORS origin.
- The legacy `front_end/` package and dependency tree remain unchanged.
- Backend changes are limited to `POST /api/auth/ws-ticket`, one-time ticket storage/consumption and upgrade-time session revalidation. No trading/provider/accounting contracts changed.
- The engine was not running, so live API integration remains unverified. I did not start it because the current bootstrap invokes `dbMigrator.run()`; with the working tree containing unapplied migrations, starting it could mutate the local database outside this frontend task.

### Remaining F0 acceptance work

- Add a browser smoke test for login, route persistence, socket reconnect and session invalidation; current Node unit tests cover REST response schemas and ticket-based socket subscription/deduplication.
- Verify that expired/replayed tickets are rejected by the running HTTP upgrade path; the ticket service unit tests cover expiry and one-time consumption.
- Verify the UI against a running local CoreX API, including account-list failure and expired-token paths; the engine was not running during this pass.
- Confirm account switch selection is applied consistently to subsequent account-scoped feature queries as those feature modules are implemented.

### F0 realtime transport extension (2026-11-26)

- The existing server broadcaster already maps domain bus events to authenticated, user-scoped WebSocket envelopes. The new console now subscribes to the relevant status, feed, strategy, system, execution and runtime channels.
- The server emits one shared operational status snapshot every 10 seconds by default (`COREX_WS_STATUS_INTERVAL_MS`, minimum 2 seconds). This is server-side fan-out, not per-browser REST polling. The timer is cleared during broadcaster shutdown.
- `STATUS_UPDATE` is validated against `SystemHeartbeatSchema` and written directly to the Overview query cache. `FEED_METRICS` is validated against `FeedMetricsSchema` and written directly to its cache; the high-frequency feed telemetry path therefore does not trigger a REST request per event.
- Strategy/runtime/worker/backtest/execution/settings events invalidate only their relevant query families. Reconnect still invalidates all queries as a recovery reconciliation because the current event stream does not provide durable replay.
- Routine Refresh buttons were removed from Overview and Strategies. REST remains responsible for initial snapshots and user commands/mutations.
- Validation: frontend build passes; 9 frontend tests pass; broadcaster syntax check passes; plot broadcaster Jest suite passes (3 tests).
- Limitation: WebSocket events are not yet durable/replayable across server restarts or multi-process deployments. Before horizontal scaling, introduce a shared event transport/pub-sub and a sequence/cursor-based replay contract; do not pretend process-local event delivery is durable.


### Runtime data callback and compile-probe correction (2026-11-26)

- The supplied boot log showed `STRATEGY_COMPILER ... OK` immediately followed by `RapidFireTest finished. Bars: 0, Signals: 0`, but no `Runtime booted`, MarketFeed listener, or runtime subscription evidence. The zero-bar completion line was traced to `strategyLoader._compileToClass()` calling `destroy()` on the temporary compiler probe. `Strategy.destroy()` invokes the user's `onStop()`, so compile-time validation was incorrectly emitting a real-looking strategy completion message. The compile probe is now allowed to become collectible without invoking user lifecycle hooks.
- A separate live-dispatch defect was found: MarketFeed supplies quote ticks, but candle-based Strategy instances previously waited for a candle close and still routed the closing tick through the tick hook. User `onBar()` hooks were therefore skipped on the live feed path. On timeframe rollover, the completed OHLCV candle is now passed to `onBar()`; tick-only strategies retain their previous callback behavior.
- Added `packages/corex-strategy-engine/test/StrategyLiveBarDispatch.test.js`. Focused verification: 1 suite / 2 tests PASS. The Overview provider state now uses status icons with accessible labels/tooltips instead of visible Connected/Disconnected words.
- The supplied log alone does not prove a PAPER runtime was started or that live market ticks were delivered. Live verification still requires an explicit runtime start against an active trading account and observation of feed delivery metrics; do not infer success from the compiler's former `onStop()` log.


### F2 runtime operations surface (2026-11-26)

- Added authenticated `GET /api/run/runtimes`. It reads the authoritative in-process RuntimeRegistry, filters strictly by the authenticated `userId`, and returns only runtime identity, strategy/account/symbol/mode, lifecycle status, start/uptime and per-runtime tick-delivery counters. It does not expose broker objects, credentials or other users' runtime identifiers.
- Added replacement-console runtime Zod contract and API client. The Runtimes page lists instances for the selected account (or all of the user's accounts), displays received/processed/failed ticks and last tick time, and supports an explicit confirmation before stopping one exact runtime via its composite runtimeId.
- Runtime stop success invalidates runtime, strategy and Overview feed snapshots. Existing WebSocket lifecycle event invalidation remains in place.
- Validation: execution route `node --check` PASS; focused `engine/test/runtimeListRoute.test.js` **1/1 PASS** (asserts authenticated-user filtering); frontend tests **11/11 PASS**; frontend TypeScript `tsc --noEmit` PASS. No full production build or broad backend suite was run.
- Live authenticated endpoint/browser validation remains pending because the currently running engine has not been restarted to load these local backend changes.


### F3 account and provider connection management (2026-11-26)

- Replaced the Accounts placeholder with server-backed account management: create PAPER/LIVE accounts, select the active account, set a per-type default, archive accounts with an explicit confirmation, and inspect archived records.
- Added provider connection management scoped to the selected account: load the connector catalog dynamically, add multiple connections (including multiple instances of one provider), edit a connection by its exact connectionId, rotate credentials without reading existing secrets, and revoke a connection.
- Connector form fields are generated from the server's schema (config fields, types, defaults, required flags and secret field names). No provider-name switch statement or hardcoded provider form was added. Only masked secret metadata is rendered; raw credentials remain server-side.
- Added Zod contracts for account records, connector catalog entries, and public connection records. The account selector is updated when a new account is created or a default changes.
- Added archive safety: the backend returns HTTP 409 `ACCOUNT_HAS_ACTIVE_RUNTIMES` and refuses to archive an account while a non-terminal runtime still references it. The UI requires confirmation before archive.
- Validation: frontend TypeScript check PASS; frontend tests **14/14 PASS** including three account/connector contract tests; focused backend `settingsController.test.js` **10/10 PASS**; backend route syntax check PASS.
- Live database/API/browser validation remains pending; the running engine has not been restarted to load the backend archive guard. No accounts, credentials or historical data were modified by this implementation.


### F4 user engine settings (2026-11-26)

- Replaced the Settings placeholder with a server-backed editor for user-level engine defaults: operating mode, default timeframe, maximum concurrent strategies, default PAPER balance, optional daily-loss and position-size percentage limits, and flexible notification JSON.
- Added typed API/Zod contracts for `GET/PATCH /api/settings/engine`. These settings remain user-level defaults; account credentials and connector configuration stay account-scoped under Accounts. The UI does not write the legacy mode-only account settings endpoints.
- LIVE is shown as unavailable because the current execution API deliberately disables LIVE order execution. Existing server values are not silently rewritten by the UI.
- Validation: frontend typecheck PASS; frontend tests **16/16 PASS**, including settings response/range contract tests. No production build or broad test suite was run.
- Follow-up scope correction: remove PAPER starting balance and percentage risk controls from the global Settings UI. Account funding and account risk profiles belong to Accounts; the legacy user-level values remain preserved server-side until they can be migrated safely to account-scoped contracts.
- Accounts discovery found `trading_accounts` currently stores identity/ownership/provider binding/status only. No journal-backed account funding, balance, equity or risk-profile API is implemented yet. Do not add a direct balance column/editor: the approved `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` requires journal-backed postings and real-time projections.
- The Runtimes page now has an explicit PAPER start ticket (account, strategy, symbol and timeframe) and account selector for runtime filtering. LIVE remains blocked by the existing execution API.

### Immediate next step

Perform authenticated browser integration using an approved test account: verify ticketed socket connection through Vite, status/feed cache updates, strategy/runtime event invalidation, forced disconnect, ticket renewal and subscription restoration. Do not restart the engine or apply migrations merely for this test; the currently running engine process must be restarted deliberately when its database/bootstrap safety is confirmed so it loads the broadcaster changes.

### Runtime identity and event propagation correction (2026-11-26)

- `strategyLoader.startStrategy()` now requires an explicit active `trading_accounts.account_id` owned by the authenticated user for PAPER/LIVE starts. It no longer substitutes `userId` for `accountId`.
- `RuntimeLifecycle` rejects PAPER/LIVE profiles without an account ID. `RuntimeRegistry` preserves a missing account as `null` rather than silently recording the user ID.
- Runtime recovery snapshots now preserve and pass `accountId` when restarting the exact runtime.
- Runtime desired-state persistence errors are no longer swallowed. A persistence failure is logged, the just-started runtime is terminated, and the start returns `RUNTIME_PERSISTENCE_FAILED` rather than reporting success.
- Strategy lifecycle bus events now route through the `strategy` channel. Missing backtest upload WS event constants were added; runtime stopped has an explicit event contract; default `all` subscription includes runtime events and excludes the retired MT5 category.
- WebSocket envelopes now preserve `accountId`, `runtimeId` and `strategyId` metadata. The new console's envelope schema accepts those ownership fields, and runtime stop/lifecycle/metrics/plot events are recognised for UI activity and cache reconciliation.
- Runtime registry exclusivity now compares PAPER/LIVE instances by `accountId` only (not `userId`), while BACKTEST remains user-scoped. Runtime IDs include the account suffix so one user can run the same strategy/symbol/mode on separate accounts.
- Feed health remains global, but `FEED_METRICS.engine.strategies` is now filtered per authenticated WebSocket user; account/runtime identifiers are not broadcast across users.
- Default `all` WebSocket subscription no longer adds the retired `mt5` category.
- Added `engine/test/runtimeAccountIdentity.test.js`; expanded `websocketEventContract.test.js`.
- Validation: targeted backend suites pass (3 suites / 12 tests); `front_end_next` TypeScript/Vite production build passes. The WebSocket contract test initially exposed undefined `BACKTEST_UPLOAD_*` event types; these constants are now defined and the test passes.
- Remaining verification: run a real authenticated PAPER start against a known active account and observe its `strategy_runtimes.account_id`; confirm the event envelope reaches the matching browser. No database migration was run and no existing account data was modified.


### Account navigation and sequential workspace correction (2026-11-26)

- Replaced the incorrect split-pane/inner-tab layout with one full-width Accounts workspace and a persistent horizontal application-style navigation bar: Overview, Accounts, Data & Connectors, and Funds & Risk. Selecting a section replaces the page content; it does not open a floating side panel.
- Overview is the account landing page: active/PAPER/LIVE/archived counts, default-account summary, clear entry points to account configuration, and the primary Create Account action. The first-account empty state remains prominent and directs the user to create a PAPER account.
- Accounts is the full-width account management list. Selecting an account sets the account context; default selection and archive actions remain available. Archived records are rendered once, in one expandable section on this tab.
- Data & Connectors is a separate page section with an explicit account context selector; connector list/create/edit/revoke operations stay scoped to that account.
- Funds & Risk is a separate account-scoped section. It clearly explains that balances, deposits, withdrawals, equity, P&L and risk limits are not editable until journal-backed APIs are implemented; no simulated financial values are presented.
- Removed duplicate archived-account JSX. The prior component rendered the exact same archived-account list twice, causing the apparent duplicate record in the UI; no database records were changed or deleted.
- Account and connector creation/edit forms remain in modal dialogs. Success alerts and inline form errors remain; account/provider API contracts, credential handling, and ownership semantics are unchanged.
- Validation: `npm run typecheck` PASS; `npm run test` PASS (16/16). A visual browser review at the user's display size remains outstanding.
### Account workspace hardening and sidebar navigation (2026-11-26)

- Sidebar now follows the requested ChatGPT-style priority: CoreX logo at the top without a tile/background, collapse control beside the brand at the top, and logo click reopens the sidebar when collapsed. The bottom collapse control was removed.
- Account Overview adds the selected account's configured-connection count. Archived-account details explain retention and non-selectability for new runtimes.
- Connector discovery now follows ProviderManifest and the server connector schema registry rather than presenting only two providers. Current supported catalogue entries are Twelve Data, Yahoo, File, PAPER and MetaApi; each is labelled by data/execution axis. Future entries require a manifest plus a validated connection schema, not a frontend hardcoded provider list.
- Provider credentials and versioned config continue to be persisted in the account-owned PostgreSQL connections resource. PG* variables are used only for database connectivity; they are not the provider credentials. Public API responses expose only masked secret metadata.
- Archived accounts are rejected by the default-account repository operation.
- Validation: frontend typecheck PASS; frontend tests 16/16 PASS; focused backend suites 3 suites / 20 tests PASS; Vite root and updated App/Accounts TSX transforms return HTTP 200 on port 5174.
- Remaining acceptance: authenticated visual browser review; end-to-end test that an account-owned selected connectionId and settings version are consumed by a runtime/job; ledger-backed Funds & Risk APIs and UI. The connection resolver is not yet wired to runtime/job consumers, and the process-wide data-provider singleton remains. No migration or credential/account data mutation was performed.
