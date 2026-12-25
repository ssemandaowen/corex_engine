# AGENTS.md — corex-backtest

Package: `corex-backtest` — the owner of backtest-domain contracts, simulation and analytics.

## Conventions
- Node.js >= 18; CommonJS (`require` / `module.exports`).
- Package tests live in `test/**/*.test.js`; `npm test` runs the package suite.
- Keep the public surface explicit through the root `index.js`.
- Do not introduce runtime dependencies without a separately reviewed need.

## Architecture
- This is a pure domain package. It must not import the engine, Express, PostgreSQL, SQL, filesystem/storage, worker queues, broker SDKs, market-data provider SDKs, credentials, WebSocket/event-bus infrastructure or frontend code.
- All I/O and application orchestration enter through injected ports.
- The engine resolves/compiles the strategy, supplies a BarSource and execution factory, delivers progress/cancellation, and persists reports/artifacts.
- The package owns simulation and analytics logic only. It does not own upload/dataset lifecycle, durable jobs, report persistence or API serialization.
- Do not import private files from other CoreX packages. Cross-package consumers use deliberate public contracts.
- No clock, randomness, environment reads, network access or database access inside the package. Time and run identity are injected.

## Phase boundary
- BT-1 defines public contracts, injected ports, dependency direction and package tests only.
- BT-2 implements BarSource-independent simulation and analytics behind these contracts.
- BT-3 supplies engine adapters and performs cutover only after parity and rollback evidence.
- Do not implement BT-2/BT-3 behavior in BT-1.
- Preserve BT-0R financial semantics. No profit-factor or other metric semantic changes without separate approval.