# RT — Runtime market-data observability

## Status: IMPLEMENTED IN ISOLATED SNAPSHOT; LIVE CUTOVER NOT RUN

Working copy: `C:\Users\SBUM\Desktop\corex-observability`
Branch: `fix/runtime-marketdata-observability-20261130`
Base: `de33ad8`, overlaid with the current dirty `Desktop\corex` source snapshot. The original `Desktop\corex` worktree was not modified.

## Problem

The console showed a global Twelve Data `DISCONNECTED` / `WS_CLOSE:1006` state while individual PAPER runtimes remained `ACTIVE` with historical candle data and previously received ticks. A single aggregate state obscured which runtime's provider was connecting, connected, reconnecting, or disconnected. Runtime tick age was not exposed beside provider state.

## Implemented

- Twelve Data WebSocket client now reports explicit `DISABLED`, `NOT_CONFIGURED`, `CONNECTING`, `CONNECTED`, `CLOSING`, `RECONNECTING`, `DISCONNECTED`, or `IDLE` state based on the actual socket and reconnect lifecycle.
- Transport/provider status carries that state.
- MarketFeed provider telemetry now includes runtime-scoped mode, symbol, lifecycle state, received/processed/failed tick counters, last tick timestamp, and calculated tick age.
- `getProviderStatuses({ userId })` filters runtime provider records to the authenticated user's runtime entries. It does not expose account credentials or provider config.
- `getMarketStatus({ userId })` returns per-runtime statuses and an aggregate fleet state (`CONNECTED`, `CONNECTING`, `RECONNECTING`, `DEGRADED`, `IDLE`, `DISCONNECTED`, `DISABLED`).
- `GET /api/system/heartbeat` and `GET /api/system/feed/metrics` include the richer status. The feed metrics broker projection now carries provider and runtime status records.

## Verification

- Focused provider/runtime group: **7 suites / 87 tests PASS**.
- Syntax: `node --check` passed for all eight changed implementation/test files.
- Full market-data package plus runtime connection suites: **18 suites passed, 2 failed; 272 passed / 3 failed tests**.
- The 3 failures are pre-existing provider evidence-gate assertions in `ProviderPluginContract.test.js` (2) and `ProviderPluginRegistry.test.js` (1). They concern provider evidence promotion and are unrelated to the observability changes.
- ESLint is unavailable in the current dependency tree; `npx eslint` attempted an ephemeral install and failed with `Invalid Version`. No dependency installation was performed.
- A workstation DNS lookup and TLS connection to `ws.twelvedata.com:443` succeeded. This proves DNS/TLS reachability only; it does not prove the account's API key, plan entitlement, WebSocket upgrade, or subscribed-symbol authorization.

## Still open

- Do not claim the observed vendor `1006` disconnect is fixed. The exact remote handshake/close cause is not established.
- No credentials, provider settings, DB rows, runtime state, or running engine process were changed.
- The isolated snapshot has not been deployed or restarted. The running console still uses the original local engine until a separately approved integration/cutover.
- Next live verification must inspect each account-owned runtime's new status and tick age, then correlate Twelve Data WebSocket open/error/close events with redacted close metadata and provider request outcomes. Never log API keys or credential-bearing URLs.

## Current working-tree integration (2026-12-11)

The active `Desktop/corex` working tree now includes the following integration work; it has not yet been restarted against the running engine:

- Twelve Data WebSocket diagnostics retain structured transport error metadata (`code`, bounded message, `errno`, `syscall`, and hostname), close code/reason, last successful connection time, and connection-attempt count. Credential-bearing URLs and API keys are not included.
- Provider/runtime market status carries these fields through `GET /api/system/feed/metrics`.
- The Overview feed panel displays the last transport error and close details so DNS failures can be distinguished from abnormal socket closure.
- Data Culler successful cycle messages have been reduced to debug level. Errors remain visible. Its admin-only status endpoint is `GET /api/system/maintenance/data-culler`.
- The Strategy Plots guide is served by the existing authenticated strategy-docs API as the `plots` document.
- Focused verification: 4 suites / 28 tests pass; after the final diagnostic-sanitization edit, the affected 3-suite subset / 20 tests passes. Frontend TypeScript checking still reports three existing errors in `RuntimePanel.tsx` and `StrategiesPage.tsx`; none point to the Overview changes.
- Live provider behavior is not yet verified. Restart the engine, restore internet connectivity, then inspect the feed metrics for the next actual connection attempt.
