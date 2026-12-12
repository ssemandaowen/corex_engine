# CoreX Console — F0 Contract Inventory

**Prepared:** 2026-11-26  
**Checkout:** local `engine/s0-safety-net` working tree  
**Purpose:** record contracts actually inspected for the replacement frontend. This inventory is not a promise that uninspected routes are stable.

## 1. Authentication

Server registration: `/api/auth` is mounted before the authenticated domain routers. The auth controller handles bearer tokens itself for session-aware routes.

| Method | Route | Request | Success |
|---|---|---|---|
| POST | `/api/auth/signin` | `{ email, password }` | `{ success:true, payload:{ token, sessionId, user } }` |
| GET | `/api/auth/me` | Bearer token | `{ success:true, payload:user }` |
| POST | `/api/auth/ws-ticket` | Bearer token | `{ success:true, payload:{ ticket, expiresAt } }` |
| POST | `/api/auth/signout` | Bearer token | `{ success:true }` |

The sign-in user includes `id`, `email`, `name`, `role`, `status`, `subscriptionTier`, and `lastLoginAt`. The backend's public registration endpoint is `POST /signup` (also `/register`), accepting `{ name, email, password }`. `front_end_next` now exposes this as a Create account flow and parses the same sign-in response envelope; new registrations receive the backend's standard user role. Existing users/accounts remain untouched.

**Session decision:** keep the access token in memory only. The inspected auth routes issue a JWT and support signout/revocation, but no refresh-token or browser session-restoration endpoint was found in the inspected controller. A full page reload therefore requires sign-in again. Do not add localStorage/sessionStorage persistence to work around this gap.

**WebSocket ticket:** F0 adds `POST /api/auth/ws-ticket` behind the existing `authGuard`. It returns a cryptographically random ticket with a 30-second expiry. The server stores the original JWT only in process memory, consumes the ticket once, and revalidates the JWT/session at upgrade time. Restarting the server invalidates outstanding tickets.

## 2. Accounts

The local checkout has an authenticated account router mounted at `/api/accounts`. This differs from the proposal's GitHub-main inspection, which did not see the local account-list route.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/accounts` | List accounts owned by the authenticated user |
| POST | `/api/accounts` | Create a `paper` or `live` account; optional label |
| PATCH | `/api/accounts/:accountId/default` | Set the user's default account |
| PATCH | `/api/accounts/:accountId/archive` | Archive owned account |
| GET | `/api/accounts/connector-types` | Read connector schema catalogue |
| GET | `/api/accounts/:accountId/connections` | List account connections |
| POST | `/api/accounts/:accountId/connections` | Create connection using `connectorType`, `config`, `secrets` |
| GET | `/api/accounts/:accountId/connections/:connectionId` | Read public connection |
| PUT | `/api/accounts/:accountId/connections/:connectionId` | Update connection configuration/secrets |
| DELETE | `/api/accounts/:accountId/connections/:connectionId` | Revoke connection |

Account create accepts `{ type, label }`, with type normalized to lowercase `paper` or `live`. Public connection responses are produced by `toPublicConnection`; do not expect stored secret values to be returned. Multiple connections, including multiple connections of the same connector type, are supported. New frontend code must use connection IDs rather than legacy provider-type addressing.

The current F0 UI reads the account list only. Account creation, default/archive changes and connection management are deferred to the Accounts feature phase.

## 3. REST operational snapshots inspected

| Method | Route | Observed payload |
|---|---|---|
| GET | `/api/system/heartbeat` | `status`, `uptime`, `uptimeSeconds`, `db`, `worker`, `resources`, `connectivity` |
| GET | `/api/system/feed/metrics` | `broker` and `engine` feed metrics |
| GET | `/api/run/status` | User-scoped strategy/runtime status map |

These routes are authenticated by the server's `authGuard` and per-user limiter. Overview should use the WebSocket snapshot when realtime authentication is safe; REST snapshots are for initial/recovery reads and should not be polled on timers.

## 4. WebSocket contract observed

- Endpoint: `/ws`, on the same HTTP server.
- Envelope: `{ type, payload, meta }`.
- `meta` includes `server`, `ts` (milliseconds), `schema: "corex.ws.v1"`, `eventId`, `userId`, `channel`, and `category`.
- On connection the server sends a `STATUS_UPDATE` and `FEED_METRICS` directly to the new socket.
- Default subscription is `status`. The default channel set is configurable by environment variable, but frontend code must not assume every channel is enabled.
- Subscription messages: `{ type: "SUBSCRIBE" | "UNSUBSCRIBE", payload: { channels: string[], symbols: string[] } }`.
- Market ticks/candles require a matching symbol subscription.
- No snapshot is sent after a later subscription change. No entity revision/sequence is present. Reconnect must re-subscribe and refetch the visible route's REST snapshots.
- Event IDs are generated by the server and can be used for deduplication. `ts` is a wall-clock timestamp, not an authoritative entity revision.

### Event types and observed channel/category

| Event family | Types | Channel/category |
|---|---|---|
| System snapshot | `STATUS_UPDATE` | `status` |
| Feed snapshot | `FEED_METRICS` | `feed` |
| Market data | `DATA_TICK`, `DATA_CANDLE`, `MARKET_LOST` | `market` |
| Execution | `ORDER_CREATED`, `ORDER_FILLED`, `ORDER_CANCELLED`, `ORDER_UPDATED`, `POSITION_UPDATED`, `PORTFOLIO_UPDATED`, `BACKTEST_PROGRESS` | `execution` |
| Strategy | `STRATEGY_SIGNAL`, `STRATEGY_PARAMS_UPDATED`, `STRATEGY_METRICS_TICK`, `STRATEGY_PLOT_UPDATE` | `strategy` |
| Lifecycle/system | `STRATEGY_LOADED`, `STRATEGY_UNLOADED`, `STRATEGY_START`, `STRATEGY_STOP`, `STRATEGY_STATE`, `WORKER_STATE`, `SYSTEM_ERROR`, `SYSTEM_LOG`, `PARAM_UPDATE` | `system` |
| Runtime | `RUNTIME_MEMORY_WARNING` | `runtime` |

The broadcaster maps event categories to subscription channels. The new frontend intentionally does not subscribe to or render retired MT5/bridge event families, even though legacy MT5 constants remain in the current constants file.

### Snapshot shapes observed

- `STATUS_UPDATE.payload`: `systemStatus`, `pulse`, `strategies`, `accounts`. The current `accounts` field is explicitly `null`; use `GET /api/accounts` for the account list.
- `systemStatus`: `status`, `uptime`, `db`, `worker`, `resources`, `connectivity`.
- `FEED_METRICS.payload`: `broker` and `engine`.

## 5. Browser WebSocket authentication

The local checkout now implements `POST /api/auth/ws-ticket`. The route is protected by the existing `authGuard`; ticket issue therefore uses the same bearer JWT and session-revocation check as other authenticated routes. Tickets expire after 30 seconds, are cryptographically random, are stored only in process memory, and are deleted before the original JWT is returned for upgrade-time session revalidation. A ticket cannot be replayed and does not survive a server restart.

The WebSocket upgrade handler checks the one-time `ticket` parameter first and validates the associated JWT using `authGuard.validateTokenForWs`. Legacy Authorization-header and `?token=` paths remain temporarily for the existing frontend during replacement rollout. The new frontend uses only the ticket endpoint; it never places a reusable JWT in a URL. Remove the legacy query-token fallback after the old frontend is retired.

Tickets are held in a process-local Map with a 10,000 pending-ticket cap. This assumes one engine process. If CoreX later runs multiple engine instances without sticky upgrade routing, move ticket state to a shared atomic store before enabling that topology.

Remaining acceptance: exercise ticket issue, expiry, replay rejection and session revocation against the running HTTP/WebSocket server. Unit tests cover route protection, service-level expiry and one-time consumption.

## 6. Explicit frontend constraints

- No MT5 bridge, terminal or MT5 execution switch in the new UI.
- No account-mode toggle independent of the selected server-owned account.
- No hardcoded connector list; connector forms must consume the server catalogue/schema.
- No browser-side accounting or authoritative runtime-state calculation.
- No fake balances, positions, P&L, candles, runtime status or feed metrics.
- No localStorage/sessionStorage for access tokens.
- Backend changes in F0 are restricted to the one-time WebSocket ticket security contract; no trading, provider, accounting, runtime or strategy contracts are changed.
