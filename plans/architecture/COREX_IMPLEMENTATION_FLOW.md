# CoreX — System Architecture & Implementation Flow

**Status:** Working architecture map derived from approved repository contracts  
**Snapshot:** 2026-11-27  
**Authority:** Owen Ssemanda  
**Companion tracker:** `plans/PROJECT_IMPLEMENTATION_SCOPE.md`

> This document maps the current and target implementation boundaries. It does not replace the specific approved contracts. If details conflict, use the more specific/approved document listed in each section and record a dated decision before changing a locked boundary.

---

## 1. System shape

CoreX is a modular monolith. The engine is the composition root and infrastructure boundary; packages own their domain responsibilities. The browser is a client of authenticated APIs and event streams, never a financial or execution authority.

```mermaid
flowchart TD
    UI[front_end_next Console] --> API[Engine HTTP API]
    UI <-->|Authenticated snapshots and events| WS[Engine WebSocket broadcaster]
    API --> AUTH[corex-auth]
    API --> GATE[corex-gateway]
    API --> ACC[corex-accounts]
    API --> RUNTIME[Runtime orchestration and RuntimeRegistry]
    RUNTIME --> DATA[corex-market-data]
    RUNTIME --> STRAT[corex-strategy-engine]
    STRAT --> INTENT[Normalized trade intent]
    INTENT --> AUTHZ[Single ExecutionAuthority]
    SOCKET[Socket_X transport] --> AUTHZ
    MANUAL[Manual order API] --> AUTHZ
    AUTHZ --> BROKER[corex-broker-contract]
    BROKER --> ADAPTER[Selected execution adapter]
    ADAPTER --> EXT[External broker / Paper driver]
    EXT --> FILL[Confirmed economic events]
    FILL --> LEDGER[corex-accounting]
    LEDGER --> PROJ[Balances, positions, PnL, equity, margin projections]
    PROJ --> API
    DATA --> STRAT
    DATA --> BT[corex-backtest]
    STRAT --> BT
    BT --> SIM[Deterministic simulation adapter]
    SIM --> RUNBOOK[Isolated backtest run book]
    RUNBOOK --> LEDGER
    API --> DB[(PostgreSQL)]
    RUNTIME --> DB
    LEDGER --> DB
    BT --> INFRA[Engine worker, queue, datasets, artifacts]
    INFRA --> DB
```

**Important:** the diagram expresses target event/data flow. It does not mean the entire flow is currently wired. In particular, provider resolution, the shared ExecutionAuthority, Socket_X delegation and the accounting package remain implementation gates.

## 2. Ownership map

| Component | Owns | Must not become |
|---|---|---|
| `engine/` | Composition, HTTP routes, WebSocket transport, workers/queues, DB repositories/migrations, configuration wiring, runtime orchestration and risk policy | A second copy of package domain logic |
| `corex-auth` | JWT/session/secret cryptographic primitives and vault behavior | Express routes, DB repositories or account ownership |
| `corex-gateway` | Account identity/resource boundary and Socket_X protocol/gateway | Financial ledger or independent order authority |
| `corex-accounts` | Trading-account identity, account-owned connector records, credentials references and versioned settings | Cash/balance/position ledger |
| `corex-market-data` | Data-provider contracts/registry, historical data, live sessions, normalization, pagination and source provenance | Execution routing, risk or account credential ownership |
| `corex-strategy-engine` | Canonical Strategy API, lifecycle hooks, params, indicators, validation/introspection and template | DB, network, provider credentials or order settlement |
| `corex-broker-contract` | Broker contracts, mode drivers, adapter capabilities, normalized broker operations and shared fill simulation primitives | Global provider selection, strategy signals or the application-level authorization authority |
| `ExecutionAuthority` (application-level; package/file placement to be decided) | Single authorization/risk/idempotency/routing/persistence path for strategy, Socket_X and manual orders | A second broker factory or market-data subsystem |
| `corex-backtest` | Pure backtest domain, deterministic simulation, specs, analytics and use-cases | Express, DB, filesystem, queues, credentials or HTTP |
| Engine backtest adapters | Dataset/provider/strategy/broker/report/progress ports and compatibility with existing worker/API | Client-controlled file paths or hidden DB side effects in the domain package |
| `corex-accounting` (planned) | Pure accounting domain, journal/posting invariants, lot/cost basis, valuation and balance contracts | PostgreSQL, broker SDKs, UI, connection resolution or execution routing |
| `corex-portfolio` | Historical reporting and analytics projections consuming accounting outputs | Authoritative balance, cost-basis or journal calculations |
| `front_end_next/` | Operator experience, API/event validation, query/UI state and user commands | Provider selection authority, risk decisions, balance calculations or execution state |

### Planned versus present

- Present package directories include `corex-auth`, `corex-broker-contract`, `corex-gateway`, `corex-accounts`, `corex-market-data`, `corex-portfolio`, `corex-strategy-engine` and `corex-backtest`.
- `corex-accounting` does not exist yet; its architecture is approved.
- `corex-execution` appears in the older target package map, but a single ExecutionAuthority is the required application behavior. Its final package placement must follow the current execution contracts and not create a competing authority.
- `corex-risk` is prohibited by the locked roadmap decision; risk remains engine-owned.
- `corex-jobs` and `corex-settings` are older target-map proposals, not approved new packages for this delivery.

## 3. The main trading flow

### 3.1 User and account identity

1. User authenticates through `corex-auth` and engine session middleware.
2. `corex-gateway` / account repositories resolve the authenticated user's trading account.
3. `corex-accounts` returns account-owned connections and their safe public configuration.
4. The client selects an account and exact connection IDs; it never supplies trusted owner, mode or broker identity.
5. The engine validates ownership and resolves the exact account + connection + settings version.
6. The runtime/job stores a non-secret immutable snapshot of the selected configuration. Decrypted credentials remain in server memory only.

**Required invariant:** account identity, provider connection identity and runtime identity remain distinct but explicitly linked. No "latest provider connection" or global active provider fallback is allowed for new runtime/job paths.

### 3.2 Market-data flow

1. Runtime requests a specific data connection and canonical instrument.
2. The market-data subsystem resolves the provider adapter and creates/leases a source-scoped session.
3. Provider-specific symbols, timestamps, bid/ask/last semantics and intervals are normalized at the provider boundary.
4. Every bar/tick carries source and connection provenance plus canonical instrument and event time.
5. Only runtimes subscribed to that session receive its events.
6. Reconnect, stale data, missing history, rate limits and provider errors are explicit health states.
7. Historical requests use the same selected source and validated account/user ownership; backtests use frozen source identity/config snapshots.

**Current gap:** `ConnectionRuntimeResolver` exists in the dirty checkout, but runtime/job consumers and source-isolated provider instances are not complete. The process-wide provider/MarketFeed path remains a known blocker.

### 3.3 Strategy flow

1. The engine loads and validates a stored Strategy against the package-owned canonical API.
2. `corex-strategy-engine` owns construction, params, indicators and lifecycle hooks: `onStart`, `onBar`, `onTick`, `onFill`, `onStop`.
3. Strategy receives normalized market events and emits an intent; it does not talk directly to brokers or credentials.
4. Runtime ownership/lifecycle is coordinated by the single `RuntimeRegistry`.
5. Package completion still requires P3 contract acceptance, P4 repatriation, P5 legacy deletion, P6 risk/pipeline cleanup and remaining indicator parity/purity work.

### 3.4 Execution flow

1. Strategy intent, Socket_X command and manual order request enter the same ExecutionAuthority.
2. The authority resolves authenticated principal, account, mode, runtime, exact execution connection and adapter capability.
3. It performs server-side authorization and the one authoritative risk/policy check.
4. It validates instrument/order constraints and idempotency key.
5. It records the command lifecycle and dispatches to the selected `corex-broker-contract` driver/adapter.
6. An acknowledgement means accepted/received, not filled.
7. Only confirmed execution data creates a fill/economic event.
8. The event is durably ingested, deduplicated and posted/reconciled before authoritative account state is published.
9. Account-scoped events are sent over internal authenticated WebSockets; Socket_X is an external command/terminal transport and delegates to the same authority.

**Current gap:** Socket_X is present in `corex-gateway` tests but the known-issues record says it is not mounted and no safe account/runtime binding to the common execution path is complete. MetaApi is documented as a structural skeleton; do not advertise LIVE capability.

## 4. Accounting flow

The approved source of truth is `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`.

- Every economic event is normalized with source identity, event time, account/book scope, currency/instrument denomination and stable idempotency identity.
- `corex-accounting` validates the event and produces immutable balanced journal postings.
- PostgreSQL adapters commit journal lines, idempotency records and outbox entries atomically.
- Corrections and broker busts create reversal/adjustment journals; posted history is never edited/deleted.
- Cash, position lots, settlement, fees, PnL, equity, exposure and margin are projections/subledgers derived from journal activity and timestamped market/FX observations.
- Missing/stale prices are explicit; they are never silently replaced with zero.
- LIVE uses broker state as an external reconciliation observation; CoreX keeps its own auditable internal book.
- PAPER has a CoreX-owned isolated book.
- BACKTEST has a deterministic isolated book per run and can never post into a PAPER/LIVE book.

**Current gap:** A0 discovery is captured, but A1 decisions remain open and there is no accounting package or journal migration. Do not add mutable balance fields to account records or expose Funds & Risk write controls before this foundation exists.

## 5. Backtest flow

1. User uploads or selects a user-owned dataset, or chooses an authorized online data source.
2. API validates identity and configuration; queue payload carries dataset identity and digest, never a client filesystem path.
3. Worker creates a job-scoped cancellation signal and immutable BacktestSpec.
4. Engine adapters resolve the selected dataset/provider, Strategy lifecycle, broker simulation, progress/events and report persistence.
5. `corex-backtest` runs deterministic simulation and analytics without importing DB/filesystem/Express.
6. Every run uses an isolated book; output contains stable metrics, trades and artifacts.
7. Engine persists the report/artifact metadata and exposes a versioned API to the console.
8. Cancellation and persistence failures are observable and idempotent.

**Current gap:** package core and several adapters/tests exist, but the active worker still uses the legacy `BacktestManager`. BT-2 is explicitly closed at a safe boundary; package cutover must wait for all remaining integration gates.

## 6. Console flow

- REST loads authenticated snapshots and durable resources.
- A single authenticated WebSocket transports live updates.
- TanStack Query owns server state; Zustand is for local UI/realtime state only; Zod validates API/event boundaries.
- On reconnect, the client restores subscriptions and invalidates/refetches visible snapshots.
- Account context is explicit; all data is scoped to the selected account where the API requires it.
- UI renders only server-owned balances, positions, connection health, runtime state and backtest results.
- The six destinations are Overview, Strategies, Runtimes, Backtests, Accounts and Settings.
- Keep `front_end/` until `front_end_next/` passes authenticated browser and end-to-end cutover acceptance.

## 7. Non-negotiable boundaries

1. No global active provider as the source of runtime selection.
2. Data provider and execution adapter are independent capabilities.
3. One ExecutionAuthority; Socket_X is transport only.
4. RuntimeRegistry remains the single runtime lifecycle owner.
5. Account identity and financial ledger identity are separate.
6. `corex-accounts` owns connections, not balances.
7. Journal is the only financial source of truth.
8. Broker drivers report confirmed events; they do not silently create accounting truth.
9. Backtest books are isolated per run.
10. Strategy package is pure domain code; no credentials, DB or network.
11. Engine owns HTTP, DB, workers, orchestration and risk policy unless a newer approved contract says otherwise.
12. No MT5 bridge compatibility path; no `corex-risk` package; no invented provider capability.
13. Preserve legacy history and existing accounts; migrations are additive and explicitly approved.
14. Backend contracts are authoritative; the replacement UI must adapt to them, not redefine them.

## 8. Architecture-to-workstream crosswalk

| System area | Primary delivery records | Completion condition |
|---|---|---|
| Strategy package | `ROADMAP.md` P3–P6; `tasks/P3-strategy-authoring-surface.md` | Canonical authoring API, legacy removal and parity evidence |
| Runtime orchestration | `ROADMAP.md` E2–E5; B9; `KNOWN_ISSUES.md` | One runtime owner, safe recovery and cleanup |
| Account management | `tasks/ACCOUNTS-WORKSPACE-CLOSEOUT.md` | Authenticated account lifecycle and explicit connection ownership |
| Provider runtime | `KNOWN_ISSUES.md` §§17, 20–21; provider architecture | Per-runtime isolated data/execution connection resolution |
| Execution / Socket_X | `BROKER_RESOURCE_MODEL.md`; `BROKER_OWNERSHIP_AND_SOCKETX_AUDIT.md` | One authority, secure account binding, durable event lifecycle |
| Accounting | `ACCOUNTING_ENGINE_ARCHITECTURE.md`; `tasks/ACCOUNTING-A0-DISCOVERY.md` | Journal-backed balances and tested reconciliation |
| Backtesting | `tasks/BT-0.md`–`BT-4.md`; `KNOWN_ISSUES.md` §17 | Package runner safely replaces legacy worker |
| Console | `FRONTEND_CONSOLE_BUILD_PLAN.md`; `FRONTEND_F0_CONTRACT_INVENTORY.md` | All six destinations pass authenticated E2E acceptance |
| Production hardening | `KNOWN_ISSUES.md`; `ROADMAP.md`; `tasks/RT.md` | Security, reliability, migration and deployment gates closed |

---

**Primary architecture authorities:**  
- `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` — financial domain authority.  
- `plans/architecture/BROKER_RESOURCE_MODEL.md` — account/execution resource and LIVE readiness contract.  
- `plans/architecture/MARKET_DATA_EXECUTION_SOCKETX_BACKTEST_PROPOSAL.md` — data/execution separation and one-authority invariants, subject to approved roadmap reconciliation.  
- `plans/target-architecture.md` and `plans/ROADMAP.md` — modular package boundaries and delivery dependencies.  
- `plans/decisions.md` — append-only locked decision history.
