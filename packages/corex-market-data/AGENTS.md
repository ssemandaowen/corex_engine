# AGENTS.md — corex-market-data

Package: `corex-market-data` — provider contracts, evidence-gated v1 plugin registry (Twelve Data, Yahoo Finance, File and OANDA data), MarketFeed and source-aware runtime subscriptions.

## Conventions
- Node.js >= 18. CommonJS modules (`require`/`module.exports`).
- Tests: `npm test` runs `jest --passWithNoTests --testTimeout=20000`. All specs in `test/**/*.test.js`.
- Path aliases via `moduleNameMapper` in `package.json` jest config: `@root`, `@core`, `@data` (self), `@events`, `@utils`, `@config`, `@strategies`, `corex-broker-contract`.
- For SymbolNormalizer and DataPaginationLayer from the broker-contract package, use the public API: `require("corex-broker-contract")`.

## Boundaries (do not violate without asking Owen)
- PAPER/LIVE runtime identity is account-scoped (`userId::strategyName::symbol::mode::ACCOUNT::<accountId>`); BACKTEST remains user-scoped. Never bypass RuntimeRegistry ownership.
- 5000-candle global backtest cap, enforced at three gates — factory, backtestDataResolver, DataProviderFactory.fetchHistorical.
- Symbol normalization at each provider's boundary, before emitting ticks.
- Provider errors are caught and logged, never surfaced to user strategy code.
- PAPER/LIVE runtime warmup and subscriptions require an explicit runtime-owned provider instance from `ProviderPluginRegistry.create()`; MarketFeed must never fall back to `DataProviderFactory` or a process-wide active provider. `DataProviderFactory` is a compatibility API only and must not be used by new runtime code.
- Provider IDs and capabilities are trusted, explicitly registered and evidence-gated; never load arbitrary packages or module paths from user input.
- Data account-connector schemas are contributed by `ProviderConnectorSchemas.js` and registered by the engine connector-settings bootstrap. New trusted plugins can contribute manifests and schemas dynamically. Account connectors require an explicit `none` or `read-only` side-effect risk; `can-trade` providers are blocked. File remains dataset-owned and OANDA remains withheld.
- Historical data must not invent OHLCV values. Missing volume stays null; malformed OHLC rows are rejected or skipped with a typed failure.

## Human verification required
- TwelveDataProvider: requires an encrypted account-owned API key and real Twelve Data REST/WebSocket session to verify end-to-end.
- OANDA data adapter: mocked tests cover candle mapping, pricing-stream framing, quote validation, cancellation, heartbeat timeout, reconnect and capped backoff. A practice account is still required for live conformance; keep side-effect risk `can-trade` and do not register an account connector until read-only scope is proven.
- YahooFinanceProvider: a narrow unauthenticated live sample now covers AAPL, BTC/USD and EUR/USD daily bars. Broader interval/history/rate-limit/terms verification remains open; Yahoo is historical-only.
- FileDataProvider: fixture-backed CSV/JSON/JSONL tests cover parsing, timestamp normalization, OHLC validation, multi-symbol filtering, AbortSignal replay cancellation and source-tagged replay ticks; real user dataset identity/storage integration remains separate.
- The v1 registry has per-runtime adapter construction. Package tests cover isolated runtime provider subscriptions and source-aware tick delivery. Runtime/process restart and long-duration real-provider conformance still require controlled workstation verification.
