# CoreX Broker Resource Model

Status: Adopted as the account and execution contract target
Date: 2026-11-25

## Decision

CoreX adopts the published TradingView Broker REST resource model as the external shape for broker accounts and trading operations. CoreX remains the execution authority. Provider adapters (MetaApi or future broker connectors) implement the provider-specific protocol behind CoreX; the frontend and strategy runtime do not call providers directly.

This is a compatibility target for CoreX's own broker API. It does not claim TradingView partner approval or that the TradingView integration can be enabled without the required TradingView-side onboarding and conformance testing.

## Resource model

The canonical resources are:

| Resource | CoreX responsibility |
|---|---|
| Accounts | User-owned paper/live subaccounts, selection, status and default account |
| Config | Supported trading capabilities, order types, time-in-force, currencies and feature flags |
| Instruments | Account-authorized instruments and trading constraints |
| Orders | Place, list, modify and cancel orders through the execution authority |
| State | Account balance, equity, margin, currency and trading state |
| Positions | Open positions and position lifecycle |
| Executions | Fills/trades and their immutable execution details |
| Orders history | Historical order lifecycle |
| Quotes | Current executable bid/ask and quote freshness |

The TradingView Broker REST documentation identifies /accounts, /config, /instruments, /orders and /state as required trading endpoints. /positions, /executions, /ordersHistory, /quotes and other feature endpoints are enabled only when their corresponding capabilities are declared.

## CoreX API namespace

The initial CoreX resource namespace is /api/broker/v1.

- GET /accounts
- POST /accounts
- GET /accounts/{accountId}
- PATCH /accounts/{accountId}
- GET /config
- GET /accounts/{accountId}/instruments
- GET /accounts/{accountId}/state
- GET /accounts/{accountId}/orders
- POST /accounts/{accountId}/orders
- PATCH /accounts/{accountId}/orders/{orderId}
- DELETE /accounts/{accountId}/orders/{orderId}
- GET /accounts/{accountId}/positions
- GET /accounts/{accountId}/executions
- GET /accounts/{accountId}/orders-history
- GET /accounts/{accountId}/quotes

The TradingView-compatible adapter may expose the exact path layout expected by TradingView separately. Do not leak CoreX internal IDs, connector credentials, runtime IDs or database shapes into that adapter.

## Identity and ownership

- Every account is owned by one authenticated CoreX user.
- Account IDs are stable (cx_pap_* or cx_liv_*).
- A paper account has its own initial cash, currency, execution realism, orders, fills and positions.
- A live account is not execution-ready until an active execution-purpose provider connection is bound and validated.
- Data-purpose and execution-purpose connections are distinct. Twelve Data is a data provider, not an execution broker.
- A runtime must carry accountId from the start request through runtime identity, broker construction, orders, fills, positions, reports and event metadata.
- No fallback may silently select a different account's provider connection. Provider resolution uses the exact account ID and connection ID.

## Execution and events

All order mutations go through the single CoreX execution authority. The provider adapter returns normalized acknowledgements and execution results; CoreX persists them before publishing the corresponding events.

Internal WebSocket events are the real-time UI transport. They include account-scoped updates such as:

- ACCOUNT_STATE_UPDATED
- ORDER_CREATED, ORDER_UPDATED, ORDER_CANCELLED
- ORDER_FILLED
- POSITION_UPDATED
- EXECUTION_RECORDED
- BROKER_CONNECTION_STATE

Every event must carry accountId, event ID, event time, schema version and an idempotency/correlation key where applicable. Credentials and raw provider tokens must never appear in events or logs.

The TradingView REST integration specification also defines streaming resources. Those are an external adapter concern and must not be confused with CoreX's internal authenticated WebSocket event transport.

## Capability and safety rules

- Advertise only capabilities implemented and tested by the selected execution adapter.
- Reject unsupported order types, time-in-force values and instrument constraints explicitly.
- Use idempotency keys for order creation and deterministic handling of retries.
- Persist the broker request, normalized acknowledgement, fills and resulting position changes.
- Do not mark an order filled from an acknowledgement alone; use confirmed execution data.
- Fail closed when an account is archived, unowned, disconnected, missing an execution connection, or attached to an unsupported adapter.
- Do not enable live mode while the MetaApi adapter remains a structural skeleton.

## Migration boundary

The legacy MT5 bridge, its terminal receiver protocol, bridge-specific environment variables, routes, status events and UI are retired. They are not compatibility layers for the new provider adapters.

The old user-wide paper and live settings are not the source of truth for multiple accounts. Account-level configuration must replace them before independent account execution is enabled.

## Implementation gates

1. Account CRUD and per-account provider connection ownership.
2. Account-specific paper state and ledger persistence.
3. Account ID propagation through runtime and execution persistence.
4. Provider adapter contracts, health state and capability declaration.
5. Broker resource endpoints and schema validation.
6. WebSocket account-scoped event publication.
7. TradingView conformance tests and provider integration tests.
8. Live trading stays disabled until all relevant gates pass.
