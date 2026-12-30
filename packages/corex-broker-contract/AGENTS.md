# AGENTS.md — corex-broker-contract

Package: `corex-broker-contract` — BrokerContract interface, drivers (Backtest / Paper / Live), BaseBroker, RuntimeBrokerFactory, and supporting utilities.

## Conventions
- Node.js >= 18. CommonJS modules (`require`/`module.exports`).
- Tests: `npm test` runs `jest --passWithNoTests --testTimeout=20000`. All specs in `test/**/*.test.js`.
- Path aliases via `moduleNameMapper` in `package.json` jest config: `@events`, `@utils`, `@config`, `@core`, `@broker`.
- One commit per component change (contract, driver, util, test). Run tests after each commit.

## Architecture

### BrokerContract Layer
This package defines the abstract broker interface and its concrete implementations:

```
User strategy code → normalized intent
                     ↓
       ExecutionAuthority (trusted engine)
                     ↓
          BrokerContract / driver
```

### Components
- `src/base/BrokerContract.js` — Abstract interface (submit/modify/cancel/query_status)
- `src/base/BaseBroker.js` — Base class with risk floor enforcement
- `src/base/UnsupportedOperationError.js` — Typed error for unsupported operations
- `src/RuntimeBrokerFactory` — Creates broker instances per (mode, symbol)
- `src/drivers/BacktestDriver.js` — Historical simulation
- `src/drivers/CoreXPaperDriver.js` — PAPER fill simulation and execution adapter; reads all financial state from CoreX Accounting
- `src/drivers/MetaApiDriver.js` — Live trading via MetaAPI/MT5
- `src/connectors/MetaApiConnector.js` — MetaAPI connection
- `src/connectors/MT5MQL5Connector.js` — MT5/MQL5 connection
- `src/utils/SharedFillSim.js` — Fill simulation (shared by Backtest + Paper)
- `src/utils/SymbolNormalizer.js` — Symbol normalization at boundary
- `src/utils/DataPaginationLayer.js` — Data pagination for large requests
- `src/mt5Bridge.js` — MT5 WebSocket bridge

## Boundaries (do not violate without asking Owen)
- BrokerContract interface: `submit`/`modify`/`cancel`/`query_status` are the primary async methods. `placeOrder`/`getPosition`/`getAccount` are deprecated delegates.
- **No driver owns a financial ledger.** CoreX Accounting is the sole financial authority for PAPER, LIVE and BACKTEST.
- `CoreXPaperDriver` owns fill simulation and ephemeral execution metadata only. It must use the accounting state provider for account initialization, snapshots and margin decisions; it must await a POSTED journal before reporting a simulated fill as completed. It must not keep cash, positions, equity, P&L or trade-history ledgers.
- `MetaApiDriver` reports identified broker executions and external account observations. Broker custody remains external, but CoreX financial state is journaled by CoreX Accounting. `setCash`/`setInitialCash`/`resetAccount` return `false`.
- **Integration plugins and connections are distinct:** plugin installation/version/capabilities belong to Plugin Manager; URLs, API keys, broker accounts, local bridge endpoints and connection health belong to Connection Manager. Runtime pins an account + connection + plugin/settings version.
- Broker plugins and local terminal bridges submit normalized execution events through the central accounting ingestion contract. They never mutate accounting journals or projections directly.
- Never pass a broker/driver reference into user-authored strategy code. Strategy instances receive only immutable, minimal account/position snapshots; all strategy intents return to the trusted engine and are submitted through ExecutionAuthority. Direct driver submit is not a strategy API.
- `SymbolNormalizer`: every driver AND every data source normalizes at its boundary before anything reaches the internal event bus.
- `SharedFillSim`: single fill-simulation module shared by BacktestDriver and CoreXPaperDriver — never duplicate fill logic.
- `RuntimeBrokerFactory`: same-symbol-one-driver rule enforced at session creation, not at order time.

## Related Packages
- `corex-gateway` — Socket_X protocol, account model, connection lifecycle (depends on this package for BrokerContract/drivers)
- `corex-auth` — JWT signing/verification, AES-256-GCM encryption
- `corex-market-data` — Market data providers

## Human verification required
- MetaApiDriver: needs Owen's real broker credentials (MetaAPI token, MT5 terminal) to verify end-to-end. Skeleton connector is functional but untested against real broker. Flag, don't self-certify.