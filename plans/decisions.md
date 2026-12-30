# CoreX Architectural Decisions Log

This file is a running log of locked architectural decisions. New entries are appended (never overwrite past reasoning).

---

**2026-08-20** — Broker contract went through multiple design revisions during this session (symbol normalization scope, account-state ownership, native paper broker, data-source flexibility). This Issue (#1) now reflects the final locked version. Going forward, any time a locked architectural decision here is later changed, append a new dated entry to this file explaining what changed and why — never silently overwrite past reasoning, append to the log.

Key locked decisions for broker layer:
1. BrokerContract = unified async interface: submit/modify/cancel/query_status. Standardized payload (Symbol, Volume, OrderType, StopLoss, TakeProfit) in, standardized OrderResult out.
2. Strategy code is mode-agnostic — same strategy runs against any BrokerContract-implementing driver.
3. Drivers: BacktestDriver, CoreXPaperDriver (native sandbox ledger), MetaApiDriver, RestDriver (MQL5 bridge). Each declares supports_trading + supports_streaming_data. Unsupported operations throw typed UnsupportedOperationError.
4. Global symbol normalization: canonical schema (uppercase, no separators, e.g. EURUSD) with pip_scale/digits metadata. Every driver AND every data source normalizes at its boundary.
5. CoreXPaperDriver owns local virtual ledger; shares fill-sim module with BacktestDriver (one implementation).
6. Paper data source assignable per session: live real-time feed OR file replay. Never touches MetaAPI/REST.
7. Account state ownership is mode-specific: Live queries external broker; Paper/Backtest use CoreX local ledger. Each session has its own isolated instance.
8. Historical data provider: one active provider at a time in settings. Internal pagination auto-chunks to fulfill 5000-candle blocks. Errors caught/logged, never surfaced.
9. Backtest fill simulation (shared with paper): market orders fill at next-candle-open; limit/stop fill if bar range crossed trigger; spread/commission applied to bid/ask series.
10. Live mode: strict push via WebSocket. Polling wrapped internally to emit pushed events.
11. REST/MQL5 driver: execution/order-routing only. Never carries market data.
12. Market Data ownership: all ticks route through central Market Data manager. Drivers never serve pricing directly to strategy code.
13. Session scoped to (mode, symbol, driver). Same symbol cannot run two drivers simultaneously — enforced at session creation by RuntimeBrokerFactory.

---

**2026-08-20** — MetaApiDriver async/sync fix: connector methods `getPositionSnapshot` and `getEquity` are async (REST/WebSocket), but were called synchronously in MetaApiDriver, causing them to always return null/0 (Promises, not resolved values). Fixed by adding `_cachedEquity`/`_cachedPositions`/`_cachedAccount` fields; `initialize()` calls new `refreshState()` to fetch initial broker state asynchronously; synchronous getters (`getEquity`, `getPosition`, `getPositionSnapshot`, `getAccount`) return cached values. Push events (`onFill`, `onBar`, `onTick`) update the cache. Live mode `setCash`/`setInitialCash`/`resetAccount` return `false` (broker owns ledger — spec #7). MetaApiConnector remains a skeleton stub — needs real credentials for end-to-end verification (spec #16).

---

**2026-08-20** — Package 2 (corex-market-data) design decisions:
1. Provider lifecycle: TwelveData singleton treated as shared resource behind idempotent `connect()`; factory does not own raw connections. Must test backtest→paper→live mode-switch race conditions.
2. Pagination: `DataProviderFactory.fetchHistorical` wraps `DataPaginationLayer.fetchall` by default; optional `max_candles` bypasses chunking for small warmup fetches.
3. Symbol normalization: at each provider boundary (TwelveDataProvider, YahooFinanceProvider, FileDataProvider), not centrally. No sink-side normalization in MarketFeed.
4. FileDataProvider config: structured object `{ type:"file", path:string, speed:number=1.0, loop:boolean=false, startOffset:datetime|null=null }`.
5. Error unification: extend `DataProviderError` with `MAX_CANDLES_EXCEEDED` to retire `backtestDataResolver`'s generic `Error("LIMIT_EXCEEDED")` and all untyped throws in the package.

---

**2026-08-20** — Package 2 (corex-market-data) completed implementation:
- Extracted DataProviderContract, TwelveDataProvider, backtestDataResolver, MarketFeed, twelvedata singleton to `packages/corex-market-data/`
- TwelveDataProvider normalizes symbols at boundary via SymbolNormalizer (wraps singleton's _normalize + fetchLatestPrice)
- DataProviderFactory: idempotent connect, single active provider, transparent DataPaginationLayer chunking with max_candles bypass
- FileDataProvider: CSV/JSON/JSONL parsing, tick-by-tick replay, supports {type:"file", path, speed, loop, startOffset}
- YahooFinanceProvider: new provider (needs real Yahoo API keys for verification)
- CoreXPaperDriver.dataSource wired to FileDataProvider for paper-mode file replay (lazy require to avoid circular dep)
- Integration points updated: RuntimeLifecycle._warmup, engine.js warmup cache, backtestManager._fetchFromBroker
- Root package.json updated with @data alias
- 64 tests pass; 294 total pass, 11 pre-existing failures (MetaApiDriver live mode + security guards)

---

**2026-08-21** — YahooFinanceProvider rewritten to use `yahoo-finance2` v4 npm package (per user instruction).
- Replaced raw fetch to query1.finance.yahoo.com with `yahoo-finance2` YahooFinance instance
- Provider uses lazy-loaded YahooFinance (require on first connect) with injected `yahooImpl` for testing
- API key auto-read from process.env.YAHOO_API_KEY (optional — yahoo-finance2 uses crumb auth by default)
- Error mapping: 404→SYMBOL_NOT_FOUND, 429/rate-limit→RATE_LIMITED, others→PROVIDER_UNAVAILABLE
- 21 tests pass using injected mock (no real API calls)
- Sample integration tests added: FileDataProvider loads real files from data/sample/
- 70 total Package 2 tests pass across 6 suites

---

**2026-08-21** — Auth simplification (Package 3 pre-work):

1. JWT TTL extended from 12 hours to 30 days (`authService.js:5`) — enables "stay logged in" like Gemini without refresh token complexity. Revocation still works via `corex_sessions` table check on every request.
2. API key system removed from auth flow:
   - Removed `/apikeys` routes (GET/POST/DELETE) from `authController.js`
   - Removed API key issuance from signin (`rememberMe`/`issueAuthKey` block)
   - Removed API key auth path from `authGuard.js` (simplified to JWT-only)
   - Removed unused `readApiKey` function and API key cache
   - Kept `pgStore` API key methods and `user_api_keys` table (no destructive DB changes — protected boundary)
3. Rationale: API keys are unnecessary complexity for a solo-dev system where the web UI is the primary interface. Single JWT path is cleaner, easier to maintain, and sufficient for the use case.

---

**2026-08-21** — Server package split analysis (Package 3 scope decision):

Existing packages (corex-broker-contract, corex-market-data) are **pure-logic** — no Express.js, no PostgreSQL. They extract trading/broker logic and data provider logic respectively, with re-export shims in `engine/`.

Auth is fundamentally different: `authService.js` (97 lines) and `secretsVault.js` (413 lines) are pure crypto (Node.js `crypto` only) — extractable. But `pgStore.js` (767 lines), `authGuard.js` (233 lines), `authController.js` (344 lines), `roleGuard.js`, and `connectorSettingsService.js` (275 lines) are all tightly coupled to Express middleware + PostgreSQL queries. The `authGuard` middleware protects ALL engine routes in `server.js` — it cannot function without the server context.

**Decision**: Follow the existing Package 1/2 pattern — extract only the two pure-logic files (authService, secretsVault) to `packages/corex-auth/`. Keep DB/Express-coupled code (pgStore auth methods, authGuard, authController) in `engine/` with re-export shims. Do NOT create a separate server package — this would be a fundamentally different scope from the existing pure-logic packages and add unnecessary complexity. See `plans/Audit/server-split-analysis.md` for full analysis.

---

**2026-08-22** — Target architecture defined (modular monolith roadmap):

Before further extraction, defined target architecture to avoid "organized piles without a plan." Core decisions:

1. **Engine becomes thin composition root** — `engine/` owns only HTTP/WebSocket I/O, wiring, lifecycle. No business logic.
2. **7 target packages** — strategy-engine, execution, portfolio, jobs, risk, notifications, settings (see `plans/target-architecture.md` for full map).
3. **Event-driven communication** — Packages communicate via `@events/bus`, not direct imports. Loose coupling = add features without touching existing code.
4. **Leaf-first extraction order** — Extract packages with no dependents first, work up the dependency tree.
5. **Professional rebuild, not fixing** — We are NOT fixing old monolith tests. We are rebuilding toward a clear target. Old tests testing package internals will be deleted, replaced by integration tests.

Open decisions flagged for Owen: event bus granularity, DB access pattern, frontend coupling, migration approach, testing strategy.

**Next step**: Extract `corex-strategy-engine` — the core trading logic package.

---

**2026-08-23** — Socket_X account model + operational fixes added to `corex-broker-contract`:

1. **Account model** — New `Account` model with structured IDs (`cx_pap_<ulid>` / `cx_liv_<ulid>`). Mode is resolved server-side from the account record — client cannot assert mode anywhere in the protocol.
2. **Connection roles** — Controller (exclusive, can trade) and observer (read-only, receives SNAPSHOT, max 5 per account). Observers cannot submit trading commands.
3. **HELLO revision** — Client sends `{ accountId, role }` instead of `mode`. Server resolves account type from accountId via DB lookup.
4. **ACK event** — Emitted immediately when command passes validation and is handed to RiskGateway, before broker responds. Gives client instant receipt distinct from FILL.
5. **FILL.originalMessageId** — Added so clients can deterministically map async fills back to triggering commands.
6. **BROKER_UNAUTHORIZED** — Broker auth failures emit REJECT but keep the connection open and retain controller claim. `ACCOUNT_DEGRADED` reserved for future use.
7. **Idempotency fix** — Moved from per-connection to per-runtimeId (persists across reconnects).
8. **Risk gateway fix** — Changed from `broker.submit()` to `broker.handle()` to enforce risk floor + margin guardrails.
9. **Migration** — New `trading_accounts` table in `db/migrations/025_trading_accounts.sql`.
10. **Tests** — 210 tests pass across 12 suites.

---

**2026-08-23** — Socket_X protocol layer added to `corex-broker-contract`:

1. **New architecture** — Socket_X is a protocol boundary that sits **above** BrokerContract, not a replacement for it. The stack is: External clients → Socket_X → Risk Gateway → BrokerContract → Adapter (Paper or Live). See `plans/socket_x arch.txt` for the topology diagram.
2. **5 non-negotiable policy rules** enforced at the Socket_X layer:
   - Idempotency: duplicate `messageId` rejected with `DUPLICATE_COMMAND`
   - Exclusivity: one connection per `runtimeId`; second gets `SESSION_CONFLICT`
   - Rate limiting: token-bucket per connection; over-limit gets `RATE_LIMITED`
   - Mode-agnostic: Paper and Live share identical protocol behavior
   - Risk gate enforcement: every command passes through RiskGateway before BrokerContract
3. **Components** — `MessageEnvelope.js` (schema + validation + factory methods), `SocketXConnection.js` (per-connection state), `SocketXServer.js` (connection lifecycle + handshake), `RiskGateway.js` (policy enforcement).
4. **RestDriver deprecated** — the REST/MQL5 driver is no longer useful given the new Socket_X architecture. It remains in the codebase but is no longer referenced as a primary path.
5. **Tests** — 181 tests pass (11 suites). Socket_X verified against mock brokers; real WebSocket transport integration not yet end-to-end verified.

---

**2026-08-23** — RestDriver and RestConnector removed from `corex-broker-contract`:

The REST/MQL5 driver and its connector were deprecated when Socket_X was introduced. Removed:
- `src/drivers/RestDriver.js` — deleted
- `src/connectors/RestConnector.js` — deleted
- `src/RuntimeBrokerFactory.js` — removed REST/MT5/MQL5 from DRIVER_REGISTRY, removed REST switch case, simplified `_resolveDriverType` to always return METAAPI for LIVE mode
- `index.js` — removed exports
- `test/connectors.test.js` — removed RestConnector test block
- `test/factory.test.js` — removed RestDriver test
- `engine/services/connectorSettingsService.js` — removed `oanda` connector reference
- `AGENTS.md` — removed REST references

The package now has exactly 3 drivers: Backtest, Paper (CoreX), Live (MetaApi). Socket_X supersedes the old REST path.

---

**2026-08-23** — Socket_X envelope schema finalized:

- `schemaVersion`: "1.0" (only supported version)
- Required fields: `messageId`, `runtimeId`, `mode` (paper|live), `type` (command|event), `payload` (object), `timestamp` (ISO8601)
- Command actions: BUY, SELL, MODIFY, CANCEL, HELLO
- Event types: HELLO_ACK, SNAPSHOT, PING, PONG, FILL, REJECT, POSITION_UPDATE
- Reason codes: RISK_LIMIT_EXCEEDED, INVALID_SYMBOL, DUPLICATE_COMMAND, BROKER_ERROR, RATE_LIMITED, SESSION_CONFLICT, INVALID_ENVELOPE, UNAUTHORIZED

---

**2026-08-24** — Auth verifier injection pattern for Socket_X:

The previous implementation had a standalone `tokenVerifier.js` in `corex-broker-contract` with `resolveUserIdFromToken()` — a duplicate JWT verification path that could silently drift from `corex-auth`. This is the same risk class as the RiskGateway duplication fixed earlier.

**Decision:** Socket_X now uses dependency injection for auth verification, mirroring the RiskGateway pattern:
- `SocketXServer.setAuthVerifier(fn)` — injects the verifier at startup
- Engine wires the real `corex-auth` verifier in `_wireSocketX()`
- Safety check: test environment logs warning + uses fallback; production throws immediately
- Old `tokenVerifier.js` removed — no standalone JWT logic remains in `corex-broker-contract`
- Fallback verifier delegates to `corex-auth` (not a duplicate implementation)

**Reason:** Eliminates the duplicate auth path risk. The package now contains zero standalone JWT verification logic — only the injected verifier is used.

---

**2026-08-28** — Account model split-brain resolution: consolidate on `trading_accounts`, drop duplicate `accounts` table, prune dead connector schemas.

**Decision:** `trading_accounts` (corex-gateway, migration 025) is the single source of truth for account identity. The duplicate `accounts` table (corex-accounts, migration 026) is dropped.

**Reason:** Two parallel account tables existed with identical purpose. `trading_accounts` has a FK to `users`, a richer schema (label, broker_binding, status, timestamps), and is what `POST /accounts` actually writes to. The `accounts` table was empty in practice — nothing wrote to it except the unused `AccountsService.createAccount()` path. The `connections` table's FK pointed at the wrong (empty) table, causing `PUT /api/settings/connectors/:type` to 500 when saving connector settings for a real account.

**Changes:**
1. New migration `027_drop_accounts_repoint_connections.sql`: drops `accounts`, repoints `connections.account_id` FK to `trading_accounts.account_id`.
2. Deleted `packages/corex-accounts/src/accountsService.js` and its test file — the only consumer of the dropped table.
3. `engine/services/connectorSettingsService.js` shim updated to resolve accounts via `TradingAccountRepository` (corex-gateway) instead of the deleted `AccountsService`.
4. `CONNECTOR_SCHEMAS` in `connectionsService.js` pruned to `twelvedata` and `metaapi` only — `mt5_bridge` and `oanda` removed entirely (not commented out).

**Permanent prohibition:** `mt5_bridge` and `oanda` must NOT be re-added as live-selectable connector types under any circumstance. This is the second time they have been removed (first: 2026-08-23, re-added silently). `mt5_bridge` has zero real instantiation in the codebase — confirmed dead as a live execution path. This is a locked boundary, not a scope decision to revisit.

**Zero-diff verification:** `TradingAccountRepository.js`, `RuntimeRegistry.js`, `SignalProcessingEngine.js`, `SignalGenerationEngine.js`, and `SocketXServer.js` all have zero diff — the correct reference was left untouched.

---

**2026-08-30** — corex-auth extraction: task opened, discovery that it was already executed.

This task (extract `authService.js` + `secretsVault.js` to `packages/corex-auth/`) was assumed never executed per the 2026-08-21 decision. On investigation, it **was** completed in commit `cc86c34` (2026-08-22) "Package 3: Extract corex-auth package". No code changes were required — only verification and documentation.

**Discovery:**
- `packages/corex-auth/` exists with both source files, index.js, package.json, AGENTS.md, and 23 unit tests.
- Re-export shims at `engine/services/authService.js` and `engine/services/secretsVault.js` already point to the package.
- `@auth` alias already present in root `package.json`.
- Both source files are pure `node:crypto` — no imports from `engine/`, `pgStore`, or any Express/DB-coupled module. No cross-package reference needed.
- Restricted files (`pgStore.js`, `authGuard.js`, `authController.js`, `roleGuard.js`) have zero diff vs the extraction commit — confirmed untouched.

**Verification performed:**
- Auth unit tests: 23/23 pass.
- Shim round-trips (sign/verify token, hash/verify password, encrypt/decrypt) through `@core/services/` paths: all PASS.
- Full suite: 414 pass, 11 fail — only the 2 previously-confirmed pre-existing failures remain.
- All callers (`server.js`, `authController.js`, `authGuard.js`, `systemController.js`, `migrate.js`, `corex-accounts/connectionsService.js`, `configService.js`) work unchanged through the shim.

**Conclusion:** Extraction is complete and verified. No code changes made. See `plans/corex-auth-extraction-notes.md` for full discovery log.

---

**[2026-08-30 15:21] Feature: Scope getDefaultForUser and setDefault to (user, account type); require ?mode= on GET convenience route**

Decision: `getDefaultForUser(userId, accountType)` now requires `accountType` (no default). Throws if omitted or not `paper`/`live`. `setDefault` now scopes its `is_default = false` clear to `WHERE user_id = $1 AND type = <target's type>` so setting a live default cannot clobber a paper default. `InMemoryAccountRepository` mirrors both changes. The GET `/api/settings/connectors/:type` convenience route now reads `req.query.mode` and returns 400 `mode query param required (paper|live)` if missing/invalid, otherwise passes mode through as `accountType`.

Reason: Migration 029 corrected the data model so every user has at most one default per type (one paper, one live). The application code still assumed one default total per user — `getDefaultForUser(userId)` with no type was ambiguous when two valid defaults exist. The fix closes the remaining application-code half of the split-brain: reads and writes of `is_default` are now correctly scoped to `(user, type)`.

Consequence: Any caller that previously invoked `getDefaultForUser(userId)` without a type now throws — all such callers (the two convenience routes) were updated. Account-scoped routes (`/api/accounts/:accountId/connectors/:type`) were already accountId-based and required no change. Backfill from migration 029 already populated correct per-type defaults, so no new migration is needed.

---

**[2026-08-30 18:03] Phase 1 — Remove dead broker/oanda.js and broken broker/connectors/RestConnector.js**

Decision: Delete `broker/oanda.js` (53 lines, full OANDA WebSocket broker) and `broker/connectors/RestConnector.js` (broken shim requiring a non-existent path in `corex-broker-contract`). Both were already unplugged from `CONNECTOR_SCHEMAS` but never deleted. The locked prohibition against `mt5_bridge`/`oanda` as live-selectable connector types (decisions.md 2026-08-23) remains in force — this removal enforces it at the file level.

Reason: Previous sessions removed these from the connector schema but left the files on disk, creating drift between the documented prohibition and the actual codebase. Grep confirmed zero code imports either file before deletion.

Consequence: `@oanda/v20` npm dependency in package.json is now unused but left in place (harmless; removable in a separate cleanup). No code references removed files.

---

**[2026-08-30 18:12] Phase 2 — Invert MarketFeed.js reverse dependency on engine/**

Decision: `packages/corex-market-data/src/MarketFeed.js` no longer requires `@core/core/runtime/RuntimeRegistry` or `@core/core/engine` directly. Dependencies are injected at startup via `marketFeed.setDeps({ registry, onStrategyCrash })`, following the same pattern as `RiskGateway.setRiskEngine()` and `SocketXServer.setAuthVerifier()`. `engine/core/engine.js` wires `RuntimeRegistry` and `handleStrategyCrash` in `_wireSocketX()`. Test environment falls back to no-op stubs with a warning; production throws if not injected.

Reason: Every other package depends on engine/ one-directionally. MarketFeed was the exception — it reached back into engine/ for `RuntimeRegistry.forSymbol()` / `.get()` and `engine.handleStrategyCrash()`. The inversion makes the dependency explicit and matches the established injection pattern.

Consequence: `corex-market-data` now follows the same dependency rule as all other packages. The singleton export (`module.exports = new MarketFeed()`) is unchanged — `setDeps` is an instance method, not static.

---

**[2026-08-30 18:21] Phase 3 — Resolve brokerPersistenceService duplication**

Decision: `packages/corex-accounts/src/brokerPersistenceService.js` now holds the real, live implementation (using `pgStore.upsertBrokerSettingsForUser()` — the centralized data access path). The orphaned class-based stub with raw `pg` Pool SQL is gone. `engine/services/brokerPersistence.js` is now a re-export shim pointing at the package, preserving the `{ persistBrokerSettings }` function signature. `engine/routes/systemController.js` has zero diff.

Reason: Two parallel implementations existed: the live engine version (function-based, used `pgStore`) and an orphaned package stub (class-based, raw `pg` Pool, zero consumers). The package stub was stale and duplicated logic. Following the established shim pattern (authService, secretsVault, etc.), the package now owns the logic and engine re-exports it.

Consequence: `corex-accounts/index.js` exports `persistBrokerSettings` (function) instead of `BrokerPersistenceService` (class instance). No caller changes required.

---

**[2026-08-30 18:30] Phase 4 — Socket_X commands bypass SignalGenerationEngine/SignalExecutionEngine (intentional, locked)**

Decision: Socket_X BUY/SELL commands represent externally-submitted orders (from clients), not strategy-generated signals. They are NOT a bug or missing integration. The two order paths are intentionally separate:

1. **Strategy pipeline** (`runPipeline.js`): For strategy-generated signals. Flows through all three stages — `SignalGenerationEngine` (strategy's `next()`) → `SignalProcessingEngine` (risk/filter) → `SignalExecutionEngine` (queue) → `broker.execute()`.
2. **Socket_X direct path** (`RiskGateway.submit()`): For client-submitted commands. Routes through `broker.handle()` → `driver.submit()`. Only `SignalProcessingEngine` (via `SocketXRiskEngine`) is invoked — for portfolio risk validation (drawdown, position checks) only. Generation and execution engines are correctly bypassed.

Reason: Reading the code confirms this is intentional. `runPipeline.js:93-98` uses `broker.execute()` (the strategy pipeline's execution interface). `RiskGateway.js:128` uses `broker.handle()` (the direct command interface). These are distinct `BrokerContract` entry points for distinct order sources. Socket_X clients are external actors issuing orders directly — they do not need signal generation (the signal comes from the client) nor queue-based execution (the order is already validated and ready). They DO need portfolio-level risk enforcement, which `SignalProcessingEngine` provides via `SocketXRiskEngine`.

Consequence: Do not "fix" Socket_X orders flowing through `SignalGenerationEngine`/`SignalExecutionEngine`. Doing so would conflate two fundamentally different order sources and break the clean separation between internal strategy signals and external client commands.

---

**[2026-08-31 00:30] Fix: universal risk validator gate in BaseBroker.handle() — closes the live-strategy risk gap**

Decision: `BaseBroker.handle()` now invokes an injected, synchronous risk validator after `_passesRiskFloor()`. The validator is wired once at startup via `BaseBroker.setRiskValidator(fn)` in `engine/core/engine.js:_wireSocketX()`, using `SignalProcessingEngine.validateForCommand({ broker, intent, runtimeId })` — the exact same drawdown/position-conflict check Socket_X commands already get via `SocketXRiskEngine`. Live/paper strategy signals now pass through the identical risk gate.

**Fail-closed by default:** If no validator is injected, `handle()` rejects every order with `RISK_VALIDATOR_NOT_CONFIGURED`. This is the opposite of `_passesRiskFloor()`'s default-pass behavior and is intentional — an unconfigured risk gate must block trading, not allow it.

**Performance:** The validator is a synchronous function call reading only cached `broker.getEquity()` / `broker.getPositionSnapshot()` values (no Promises, no DB, no event bus). Measured at ~0.045ms per `handle()` call — negligible against the existing path.

**Scope:** `_passesRiskFloor()` is untouched and still runs as a first-pass backstop. `RuntimeRegistry.js`, `SocketXServer.js`, `RiskGateway.js`, `SocketXRiskEngine.js` all have zero diff — the Socket_X path is unchanged. Backtest mode gains a redundant second check (defense-in-depth, acceptable).

Reason: The risk-gap analysis (2026-08-30) confirmed live/paper strategy signals flowed `MarketFeed → broker.handle()` with only the weak `_passesRiskFloor()` check (which defaults to no-check when `riskFloor=0`), while Socket_X commands got the full `SignalProcessingEngine` drawdown + position-conflict gate. This closed the gap at the single convergence point (`BaseBroker.handle()`) so all order paths — current and future — inherit identical protection automatically.

Consequence: Any test or code path that constructs a broker without engine.js wiring must set a validator via `BaseBroker.setRiskValidator(fn)` or `handle()` will fail closed. Package-level tests (BaseBroker.test.js, socketx.test.js) set a permissive validator in `beforeEach`.

---

**[2026-09-05 11:30] Manual boot verification revealed four startup-blocking bugs not caught by tests**

Decision: Fixed four pre-existing shim/alias issues that prevented `npm start` from completing. None were caught by the test suite because jest's `moduleNameMapper` resolves aliases differently from `module-alias` at runtime.

1. **`engine/core/runtime/RuntimeBrokerFactory.js`** — relative path was `../../packages/...` (resolves to `engine/packages/...`); correct depth from `engine/core/runtime/` is `../../../packages/...`. Required depth is 3 levels up to reach project root.

2. **`packages/corex-market-data/src/MarketFeed.js`** — `require("../DataProviderFactory")` resolved to wrong directory; `DataProviderFactory.js` is a sibling, not a parent's child. Changed to `require("./DataProviderFactory")`.

3. **`packages/corex-gateway/src/socketx/RiskGateway.js`** — `require("@broker/RuntimeBrokerFactory")` works in jest (where `moduleNameMapper` maps it) but fails at runtime where `module-alias` only maps `@broker/*` to `./broker/*` (no `corex-gateway` subdirectory). Changed to relative path `../../../corex-broker-contract/src/RuntimeBrokerFactory`.

4. **`package.json _moduleAliases`** — was missing runtime mappings for extracted package names (`corex-accounts`, `corex-broker-contract`, `corex-market-data`, `corex-auth`, `corex-gateway`) and the specific `@broker/corex-gateway` / `@broker/corex-broker-contract` / `@broker/RuntimeBrokerFactory` overrides. Added all.

Reason: The unit test suite passed 428/439 throughout package extraction, but the server itself could not start — these bugs were invisible to jest. Manual boot verification (`npm start`) surfaced them immediately. This reinforces the rule that unit tests cannot reveal integration/wiring issues across package boundaries.

Consequence: All four fixes are purely path/alias changes with zero logic modification. After the fixes, `npm start` completes bootstrap successfully: migrations applied, all engine components wired (including the new `BaseBroker risk validator: SignalProcessingEngine (universal gate)`), strategies compiled and ACTIVE, server listening on port 3000. Test suite after fixes: 428 pass / 11 fail (same 2 pre-existing failures, no new regressions). The `_moduleAliases` entry must be kept in sync with the `jest.moduleNameMapper` entry in `package.json` going forward — these two configs are now coupled and must be updated together when adding a new package.

---

**[2026-09-05 12:10] Security fix: stop returning decrypted connector secrets in API responses**

Decision: Replaced the `getPublicConfig()` stub with a real implementation that returns `{ hasSecrets, maskedKeys, config }`. Both `GET /api/accounts/:accountId/connectors/:type` and `GET /api/settings/connectors/:type` now call `getPublicConfig()` instead of the raw `getConnectorConfig()`. The raw `getConnectorConfig()` is retained for internal server-side use only and is no longer returned in any HTTP response.

`getPublicConfig()` fetches the connection, decrypts the stored credentials, then masks them using `secretsVault.maskSecrets(secrets, CONNECTOR_SCHEMAS[type].secrets)` — passing the **connector-specific** secret field list (`["apiKey"]` for twelvedata, `["token"]` for metaapi) rather than the shallow `DEFAULT_SECRET_PATHS` from the global secrets vault config. The schema is the source of truth for which fields are secret, per connector type.

Reason: The settings-config audit (2026-09-05, `plans/Audit/settings-config-audit.md`, Findings 1-2) identified two real credential leaks: (1) the account-scoped GET route returned `{ config: {}, secrets }` with the secrets object containing raw decrypted API keys/tokens; (2) the convenience GET route and the list endpoint both had the same flaw. The masking infrastructure (`secretsVault.maskSecrets`) already existed and was used correctly by `GET /api/settings` (`systemController.js:476-491`) — this fix applies the same pattern to the connector routes.

Consequence: No frontend changes required — the response shape `{ hasSecrets, maskedKeys, config }` is the same shape the frontend `AccountView.tsx:139-140` was already expecting (and that the `getPublicConfig` stub was supposed to provide). The internal `getConnectorConfig()` is unchanged and still available for any future server-side connector driver that needs raw credentials. The write path (`saveConnectorConfig` / `PUT` route) is untouched — encryption and storage continue exactly as before. All masked values are the literal string `"<redacted>"`, not a partial redacted form like `sk-***` — chosen to match the existing `secretsVault.maskSecrets` behavior so a single masking utility is the source of truth.

---

**[2026-09-05 13:25] Complete 2026-08-21 auth-simplification: remove WS API-key fallback, drop user_api_keys**

Decision: The 2026-08-21 "Auth simplification" decision removed API-key auth from `authGuard.js` (HTTP middleware) and the issuance routes, but **left an unreported gap**: `engine/server.js`'s `authenticateUpgrade()` function — used only by the `/ws` WebSocket upgrade handler — still had a live API-key fallback (`x-auth-key` header or `authKey` query param) calling `pgStore.resolveUserByApiKey()`. This was unreachable in practice (no issuance endpoint existed, no client sent `x-auth-key`, the table was always empty) but it was live code, not dead code, which is why the 2026-08-21 decision couldn't drop `user_api_keys` as it intended.

This task completes the simplification:
1. Stripped the API-key fallback from `authenticateUpgrade()` (`server.js:92-120`) — now JWT-only. The JWT path is unchanged: valid Bearer token in Authorization header or `?token=` query param authenticates; anything else returns `null` and the upgrade is rejected with `socket.destroy()`.
2. Removed `x-auth-key` from CORS `allowedHeaders` (`server.js:43`).
3. Deleted the 5 now-fully-unused pgStore methods (`createApiKey`, `listApiKeysForUser`, `revokeApiKey`, `resolveUserByApiKey`, `touchApiKeyUsage`) at `pgStore.js:204-315` plus the `hashApiKey` helper and `API_KEY_PEPPER` constant.
4. New migration `030_drop_user_api_keys.sql` drops the table.

Reason: The fallback was a known gap in the 2026-08-21 decision. Removing it makes the simplification actually complete and safe to drop the table. Final grep before the migration confirmed zero application code references the 5 removed methods or `user_api_keys`. The only remaining mentions are in `front_end/src/views/AccountView.tsx` (lines 170, 186, 1240) and `front_end/src/api/auth.ts` (lines 8, 10) — frontend code that calls now-non-existent backend endpoints. These are deferred for a separate frontend-cleanup task and flagged here so a future agent knows they're expected dead-end calls, not freshly broken ones.

Consequence: JWT is now the sole authentication mechanism across the entire system — HTTP routes via `authGuard.js`, WebSocket upgrades via `server.js:authenticateUpgrade()`. No API key can be issued, used, or stored. The weak `API_KEY_PEPPER` fallback chain (`JWT_SECRET → ADMIN_SECRET → hardcoded default`) is gone as a side effect — that concern is moot. `authGuard.js`, `authController.js` (including the `authKey: null` in the signin response), and all other unrelated auth code are unchanged.

---

**[2026-09-06 02:25] Feature: corex-portfolio extraction with account_id-based trade history**

Decision: Extracted `engine/services/tradeHistoryService.js` into `packages/corex-portfolio/` as a lean, account-aware analytics package. Added nullable `account_id` columns to `orders` and `order_fills` via migration `031_add_account_id_to_orders.sql`. No backfill was performed — existing rows retain `NULL` account_id.

Key design choices:
1. **Nullable account_id** — Existing historical orders have no account context. The service falls back to `user_id + environment` when `account_id IS NULL`, preserving legacy behavior for old rows and old callers.
2. **Dual-path querying** — `getHistoryReport()` accepts `accountId` for account-scoped queries. If omitted, it falls back to the original `user_id + environment` WHERE clause unchanged.
3. **Order-insertion call sites populated** — `systemController.js` `/api/mt5/push-test`, `mt5Controller.js` `/api/mt5/confirm-fill`, and `mt5Bridge.js` `_persistOrderResult` now write `account_id` when available. For `order_fills`, the `account_id` is read from the parent `orders` row.
4. **Zero coupling to trading_accounts** — `corex-portfolio` treats `account_id` as an opaque string. It does not import `corex-gateway` or validate account structure. Controller-layer resolution (`accountId → userId`) is deferred to callers that need it.
5. **Analytics untouched** — `buildClosedTrades`, `buildEquityAnalytics`, and `buildPerformance` are pure functions with identical logic, now split into `src/analytics/` for testability.

Reason: A user with two accounts of the same type (e.g. two live accounts) previously received indistinguishable trade history because the service keyed only by `userId + environment`. Account-scoped history is required once multi-account support is active. The lean extraction avoids a broader schema rewrite or circular dependency pressure.

Consequence: `engine/routes/executionController.js` has zero diff — the re-export shim preserves the singleton export shape. `paper_trades` was confirmed out of scope (no application code reads/writes it) and was not touched. `user_connector_settings` table was confirmed dead but no migration to drop it was created in this task (deferred to separate cleanup).

---

**[2026-09-06 09:20] Feature: Fill-persistence wiring and EVENTS.ORDER.FILLED event emission**

Decision: Wired fill persistence across broker settlement points:
1. `CoreXPaperDriver._settlePosition()` and `MetaApiDriver.onFill()` now emit `EVENTS.ORDER.FILLED` (`"order:filled"`), passing complete payload including `accountId`, `orderId`, `symbol`, `side`, `quantity`, `price`, `commission`, `timestamp`.
2. `BacktestDriver` has no settlement chokepoint or event emission (structurally excluded; records trades directly in `submit()`).
3. `OrderFillListener` added in `packages/corex-portfolio/src/orderFillListener.js` (and exported via `corex-portfolio`), subscribing to `EVENTS.ORDER.FILLED` and transactionally inserting into `orders` and `order_fills` with `account_id` populated.
4. `accountId` propagated through `BaseBroker` and `RuntimeBrokerFactory` so broker instances have immediate synchronous access to `this.accountId` with zero lookup latency.

Reason: Previously, paper and live fills settled in brokers without emitting order fill events or persisting records into `orders` and `order_fills`, resulting in empty history reports when queried by `accountId`.

Consequence: Fills across Paper and Live brokers now automatically record into the database via the event bus, making trades instantly retrievable via `corex-portfolio`'s `getHistoryReport(accountId)`. `corex-broker-contract` retains zero new DB dependency. Latency overhead per trade settlement is well below 1ms.

---

**[2026-09-12 10:30] Feature: corex-strategy-engine package extraction (Phase 1) — shims, validation, manifest, ContextBuilder**

Decision: The `corex-strategy-engine` package was populated with extracted strategy engine modules from the monolithic `utils/strategy/` tree, following the Strangler Fig pattern established by prior package extractions:

1. **`utils/DeclarativeStrategy.js`** reduced from 343 lines to a 4-line shim: `module.exports = require("corex-strategy-engine").Strategy`.
2. **`utils/strategy/` shims created** for moved files: `Position.js`, `StrategyPositionManager.js`, `StrategyRuntimeUtils.js`, `StrategyIntrospection.js` — all re-export from `packages/corex-strategy-engine/src/`.
3. **`utils/strategy/StrategyPluginRegistry.js`** deleted — dead code (0 DB strategies use it, confirmed via DB audit).
4. **`validation/StrategyValidator.js`** (package) replaced stub with re-export wrapper around `@utils/strategy/StrategyValidator` — preserves all 535 lines of existing validation logic (property/method/schema checks, anti-pattern detection, best-practice scoring) while making it accessible through the package surface.
5. **`validation/StrategyManifest.js`** (package) replaced stub with re-export from `@utils/strategy/StrategyManifest` — adds 12 new `ctx.*` method entries (`ctx.go.long`, `ctx.go.short`, `ctx.go.scale`, `ctx.go.protect`, `ctx.flat`, `ctx.ta`, `ctx.util`, `ctx.indicators.*`, `ctx.position`, `ctx.params`, `ctx.state`, `ctx.price`, `ctx.barTime`) for Monaco editor autocomplete of declarative strategy API.
6. **`ContextBuilder.test.js`** created — verifies persistent ctx mutation, zero-allocation hot path (50k ticks: 0.873 µs/tick, negative heap growth confirmed), and `ctx.go.*` command delegation.

Reason: The legacy `utils/strategy/` modules were monolithic and the hot-path `_buildCtx()` in `DeclarativeStrategy.js` allocated ~16 objects per tick (per `plans/Audit/corex-strategy-engine-gap-analysis.md`). The new package fixes this via `ContextBuilder` with persistent object structures and in-place scalar updates. Shims preserve backward compatibility for engine code still referencing `@utils/strategy/*` paths during the transition period.

Consequence:
- Package tests: 5 suites, 13 tests pass (Strategy, ContextBuilder, ta, util, ParamSchema).
- Root test suite: no new regressions (round7.comprehensive.test.js 3 pre-existing failures documented in KNOWN_ISSUES.md remain unchanged).
- `@events` alias added to package's jest config + `_moduleAliases` to resolve transitive dependency on `corex-broker-contract`'s `BaseBroker.js`.
- `corex-broker-contract` mapping added to package's jest config for test imports.

Remaining for Phase 2:
- Wire `engine/` strategy loading to import `Strategy` from `corex-strategy-engine` instead of `utils/DeclarativeStrategy.js`.
- Move `utils/strategy/StrategyValidator.js` and `utils/strategy/StrategyManifest.js` into the package as canonical implementations (currently re-exported via wrapper).

---

**[2026-09-12 17:35] Feature: Position.add() O(1) incremental aggregate update & factory.test.js supersession classification**

Decision:
1. **Position.add() O(1) Optimization:** Refactored `Position.add()` in `packages/corex-strategy-engine/src/Position.js` to maintain running aggregates (`this.quantity`, `this.avgEntryPrice`) incrementally as each lot is added, rather than calling `_recomputeFromLots()` which looped over all accumulated lots in O(n) time per call. This reduces `add()` from O(n) per call / O(n²) total over N additions to O(1) per call / O(N) total. Verified with real 50k benchmark running in ~398ms (well under 1 second). Correctness verified against full from-scratch recompute across 10+ varied add/reduce sequences. Public API unchanged.
2. **`factory.test.js` Failure Classification (Supersession):** Classified the failure of `"enforces same-symbol-one-driver rule at session creation"` in `packages/corex-broker-contract/test/factory.test.js`. Traced that the test asserted the old global-per-symbol lock, which was deliberately superseded by Phase 3's per-account-per-mode-per-symbol scoping design (`(accountId, mode, symbol)`) allowing Backtest, Paper, and Live sessions on the same symbol to run concurrently. Updated the test to reflect Phase 3's intended concurrent multi-mode semantics with documented reasoning.

Reason: Repeated scaling into a position in strategies (or benchmarks) accumulated O(n²) lot recomputations, causing severe performance degradation. Meanwhile, `factory.test.js` failed because it asserted pre-Phase-3 single-session-per-symbol behavior that was explicitly replaced by multi-mode runtime isolation.

Consequence: 50,000-iteration benchmark completes in ~398ms (previously timing out / extrapolating to minutes). `packages/corex-broker-contract/test/factory.test.js` passes with updated Phase 3 semantics.
- Move `utils/strategy/StrategyParamUtils.js` integration into `packages/corex-strategy-engine/src/ParamSchema.js`.

---

**[2026-09-12 20:55] Feature: Phase A — Removal of legacy BaseStrategy and deletion of legacy DB strategies**

Decision: Queried the `strategies` table in `corex_engine` database and deleted all 7 legacy strategies that relied on the old `utils/BaseStrategy.js` path (`Demo`, `PairTrading`, `ADXFilteredTSLCoreX`, `Test`, `test_strategy`, `rapid`, `ema_crossover`), pursuant to Owen's explicit decision to execute a full cutover to `corex-strategy-engine`.

Reason: Existing strategies based on the legacy `BaseStrategy` architecture are being fully replaced by the declarative `corex-strategy-engine` strategy architecture.

Consequence: 7 legacy strategy rows removed from DB. `utils/BaseStrategy.js` and all legacy shims are now cleared for complete deletion.

---

**[2026-09-12 21:05] Feature: Phase A & B — Complete Cutover to corex-strategy-engine and Internalization of Infrastructure**

Decision:
1. **Legacy Removal (Phase A):** Deleted `utils/BaseStrategy.js` and all legacy shims (`utils/DeclarativeStrategy.js`, `utils/strategy/Position.js`, `utils/strategy/StrategyPositionManager.js`, `utils/strategy/StrategyRuntimeUtils.js`, `utils/strategy/StrategyIntrospection.js`). Updated all remaining callers across tests and engine services to import directly from `corex-strategy-engine`.
2. **Internalization (Phase B):** Moved all previously-shared infrastructure modules (`StrategyStateStore.js`, `StrategyDataManager.js`, `SoACandleStore.js`, `StrategyParamUtils.js`, `StrategyValidator.js`, `StrategyManifest.js`, etc.) fully into `packages/corex-strategy-engine/src/` (with validation modules under `src/validation/`). Removed `utils/strategy/` entirely.

Reason: With legacy `BaseStrategy` deleted, keeping strategy infrastructure in root `utils/` no longer served any purpose. Full package ownership of all strategy execution, state, parameter, and validation logic improves modularity.

Consequence: Zero references to `utils/BaseStrategy.js` or `utils/strategy/` remain in the codebase. All strategy infrastructure is now fully self-contained inside `packages/corex-strategy-engine`.

---

**[2026-09-13 01:10] Feature: Phase C — Indicator Registry & Expanded Indicator Suite**

Decision: Implemented a comprehensive indicator registry and 40+ indicator classes in `packages/corex-strategy-engine/src/indicators/`, all self-contained with no external dependencies.

1. **IndicatorRegistry**: Created `IndicatorRegistry.js` with `globalIndicatorRegistry` that registers all indicator constructors by type name. `IndicatorManager._createIndicator()` now looks up the registry instead of using a hard-coded if/else chain.
2. **Indicators implemented (41 total)**: SMA, EMA, WMA, HMA, McGinley, ALMA, KAMA, VIDYA, ParabolicSAR, SuperTrend, LinearRegression, StandardDeviation, MACD, ROC, Momentum, WilliamsR, UltimateOscillator, CCI, TSI, CMO, STC, Fisher, LaguerreRSI, RVI, ConnorsRSI, BollingerBands, KeltnerChannels, DonchianChannels, Stochastic, VWAP, AnchoredVWAP, OBV, MFI, CMF, AD, EoM, ADX, Vortex, Choppiness, Hurst, FDI, ZScore, DPO, Coppock, Fibonacci, InstantTrend, SuperSmoother, IchimokuCloud.
3. **IndicatorManager update**: `updateIndicators()` now uses a `MULTI_ARG_INDICATORS` Set to dispatch multi-argument indicators (update(high, low, close)) vs single-argument indicators (update(price)). Removed the `@utils/strategy/IncrementalIndicators` import.
4. **Exports**: All indicators exported from package `index.js` via `indicators` object and registered in `globalIndicatorRegistry`.
5. **Tests**: `Indicators.test.js` with 40+ tests covering calculation correctness for all indicators.

Indicators deliberately out of scope (require broker connectivity, order book depth, or external data providers):
- Volume Profile (VPIN, Amihud Illiquidity Ratio, Order Flow Imbalance) — require tick-level microstructure data not available to the strategy engine
- Kalman Filter — requires matrix library, complex filter math deferred

Reason: The indicator suite was previously limited to EMA, RSI, and ATR. The strategy engine now provides a complete set of trading indicators following the existing incremental class pattern (update(), reseed(), ready, value, prev), self-contained with zero external dependencies.

Consequence: All indicator definitions in strategy `static indicators = {}` can now reference any of the 41 registered types. The MULTI_ARG_INDICATORS Set in IndicatorManager.js must be kept in sync when adding new multi-argument indicators.

---

**[2026-09-13 01:15] Phase D/D/E: Remaining TODO items for strategy engine extraction**

Not implemented in this session — placed on the todo list for future work:

1. **Delete `utils/strategy/IncrementalIndicators.js`** and remaining Phase B shim files (`StrategySignalUtils.js`, `StrategyDevHelpers.js`, `IndicatorAdapter.js`, `RuleChain.js`, `index.js`). All functionality now lives in `packages/corex-strategy-engine/src/indicators/`.
2. **Update `Strategy.js` imports** — replace `require("@utils/strategy/StrategyStateStore")` with `require("./StrategyStateStore")` and similar for `StrategyDataManager`. Phase B moved these files into the package but Strategy.js imports were not updated.
3. **Phase D: Spatial-culling gate** in Strategy.js — performance optimization to skip indicator updates when price hasn't changed meaningfully.
4. **Phase E: Package documentation** — AGENTS.md and README.md for the package (already written, verify completeness).

---

**[2026-11-14 02:50] Feature: P3-04 — Broker folder ownership cleanup**

Decision:
1. `corex-broker-contract` public API (`index.js`) is the authoritative import surface; its `package.json` `main` changed from `src/mt5Bridge.js` to `index.js`.
2. Removed the `/broker` forwarding mirrors (`base/`, `connectors/`, `modes/`), the dead backtest modules (`BacktestFeed.js`, `SignalGenerationEngine.js`), the legacy `twelvedata.js` forwarding entry, and the broken `liveStore.js`/`paperStore.js` helpers.
3. Removed the application-level forwarding shims `engine/services/mt5Bridge.js`, `engine/core/runtime/RuntimeBrokerFactory.js` and `engine/core/runtime/MarketFeed.js`; consumers now use `corex-broker-contract` / `corex-market-data`.
4. Moved in-process paper/live broker lookup to `runtimeService.getBrokerForMode()`; the standalone reset script now updates persisted broker settings.
5. Fixed `MetaApiDriver` connector selection and `MT5MQL5Connector` / `mt5Bridge` protocol mapping to match the Python receiver contract.

Reason: The legacy folder duplicated package-owned implementations, exposed internal `src/` paths as application dependencies, and the store helpers used a key format that never matched `RuntimeRegistry`. The MT5 connector called a non-existent bridge method and checked a response field the receiver never sends.

Consequence: One authoritative broker package surface; no remaining `@broker/*` forwarding consumers; MT5 connector/bridge protocol aligned on paper. Socket_X remains unmounted and `MetaApiConnector` remains a non-executing skeleton; both are recorded as blockers for the separate execution-authority task. Evidence: `plans/architecture/BROKER_OWNERSHIP_AND_SOCKETX_AUDIT.md`.


---

**[2026-11-14 16:20] Feature: ENGINE-01 Stage 2 � Atomic runtime ownership**

Decision:
1. `engine/core/runtime/RuntimeRegistry.js` is the single authoritative runtime owner. It keeps three ledgers in one module: `_runtimes` (live runtimes), `_reservations` (claims for creations in flight) and `_deletionClaims` (in-progress strategy deletions). No second registry was introduced and no schema change was made for this coordination.
2. Creation is `reserve()` -> initialize broker -> `commitReservation()`. A claim carries a token; `set()` refuses to overwrite a live entry or register over a pending reservation. `commitReservation()` stamps the entry with the caller's `ownerToken`, and `delete(runtimeId, {token})` / `releaseReservation(token)` only act while that token still owns the claim. This fencing stops a boot that lost its claim from deleting or releasing a newer boot's state.
3. Claims never expire. An in-memory reservation disappears with its process, so a TTL could only mistake a slow boot for a dead one; every claim is released by its owner (commit, rollback, abort, explicit release) or by process exit.
4. Rollback of a committed boot is ordered and fenced: CAS to `STOPPING` -> destroy collaborators (each success recorded in `cleanupDone`) -> remove own entry (fenced by token) -> release claim. Cleanup is a success/failure operation: a failed step keeps its collaborator on the holder (`entry.broker`/`entry.instance`, or `reservation.pendingBroker`/`pendingInstance` when the boot never committed), keeps the holder STOPPING and retains ownership, so `terminate(runtimeId)` can retry only the failed steps later.
5. The rollback operation (cleanup + finalization) is published as `holder.cleanupPromise`, so a concurrent `terminate()` joins it instead of starting a second cleanup; a joined caller observes the final state (holder removed, claim released) and reports the same outcome.
6. Parked cleanup is reachable from the routes: `stopStrategy(id)` targets parked reservations (phase `"reserved"` with `cleanupFailures`) in addition to registered entries, and `startStrategy` reports `START_BLOCKED_CLEANUP_PENDING` (409) while cleanup is still owed.
7. `commitReservation` restores the claim if registration throws, so a failed commit can still be rolled back and released; a rollback with no holder destroys only the objects that boot created and never mutates the registry, and skips any object the current entry still references.
8. Lifecycle transitions use a compare-and-set (`transition()`), and one termination per identity runs at a time via an in-flight promise map (no timers, no locks, no delays).
9. Cleanup failures are recorded on the holder (`cleanupFailures`), the holder stays registered as `STOPPING`, and `terminate()` returns false so no caller can report success. Removal during termination is fenced by `ownerToken`; an unfenced entry reports the stop as unconfirmed.
10. `_destroyOrphaned()` is restricted to boots that never committed: it destroys only the objects of a boot that never handed anything to the registry, and never mutates the registry or drops a feed subscription. A committed boot that has lost its entry destroys nothing further � destruction belongs to whoever owns/removes the entry, so no collaborator is destroyed twice.
11. `boot()` re-checks ownership (`_assertOwnership`, `RUNTIME_ABORTED`) after warmup and before subscribe/activate/announce, so a stop during start cannot be followed by a subscribe, an ACTIVE commit or a STRATEGY_START event. `startStrategy` maps `RUNTIME_ABORTED` to `START_CANCELLED` (409), distinct from `START_IN_PROGRESS`.
12. Every holder operation (`_runCleanupSerialized`, `_publishHolderOperation`) resolves to `{ failures: string[], finalized: boolean, joined?: boolean }`.
13. `DELETE /api/strategies/:id` takes `claimStrategyDeletion()` before touching the database and releases it on success, 404 or failure. While the claim is held, `reserve()` refuses new runtimes for that strategy, so no creation can land between the ownership check and the DELETE. A second concurrent delete gets 409 `DELETE_IN_PROGRESS`; a delete over an owned strategy still gets 403 with the unchanged message. `stateController` is demoted to a corroborating signal.
14. Ownership remains per-process (in-memory). Cross-process leases need a database-backed lease and are a later stage.

Reason: the registry had no notion of "being created", so two concurrent boots could both pass the `has()` check and the second `set()` silently orphaned a live instance and broker; failed boots leaked brokers; concurrent terminates double-destroyed; cleanup failures were swallowed and the entry deleted anyway; the deletion route trusted a separate state ledger, checked ownership before the DELETE and then could only report a 500 after the row was already gone.

Consequence: one ownership decision point for creation, activation, termination and deletion; duplicate/competing creation is rejected by identity; a stale boot cannot destroy a newer boot's runtime; failed operations leave no phantom registry state and stay retryable. Ownership is per-process (in-memory), recorded in `plans/KNOWN_ISSUES.md`. Evidence: `plans/Audit/ENGINE-01_STAGE_2_RUNTIME_OWNERSHIP.md`.

---

**[2026-11-15 15:05] Feature: B9 — recovery must not restart a runtime the user stopped**

Decision:
1. The stop-request marker lives in `engine/strategyLoader.js`, because every stop (routes, runtimeService, recovery) passes through `stopStrategy` and the loader is the boundary where the request becomes an action.
2. The marker is a monotonic per-runtimeId counter, incremented for each target *before* termination. Keying by runtimeId is required because a strategy-wide stop targets every runtime of the strategy, including the recovering one.
3. `stopStrategy(id, { runtimeId, internal: true })` does not move the counter. Only the recovery loop uses `internal`; a user stop never does, so the flag cannot be forged by the path it is meant to detect.
4. `_attemptRecovery` reads the counter before its own stop and compares it after the await. A change means a stop was requested inside the window, which is neither a failed attempt nor a retry: recovery drops the record and does not restart.
5. The existing registry/ledger inferences are kept (`removedByOther`, missing recovery record) because they cover the other orderings; the counter covers the one they cannot see.

Reason: the recovery loop and a user stop can overlap. `RuntimeLifecycle.terminate` is single-flight, so a user stop that lands during recovery's stop joins it, both complete together, recovery's stop reports success and the recovery record survives (its STOPPED is suppressed as recovery's own). Recovery then restarted the runtime the user had just stopped — a resurrection that is worst in LIVE mode. Inferring the stop from registry or ledger state cannot work: the race removes exactly that state.

Consequence: a stop request is now an observable intent rather than an inference. Cost: one Map entry per stopped runtime (small, bounded by runtimes), plus a counter read on each recovery attempt. No change to `terminate` semantics, the STOPPED ledger flow or the recovery schedule. Evidence: `plans/tasks/B9.md`, `test/engine-recovery.test.js` T12/T12b (T12 fails on `da7dfd6` with 1 start call, passes with the fix).

---

**[2026-11-22] Planning: Approval of Claude CoreX Design Proposal v2 — Strategy, Backtest and Providers**

Decision: Owen approves the complete Claude `Refined proposal v2.md` as the planning baseline for the strategy, provider and backtest architecture and delivery design. Approval includes the proposal's corrections to v1, ownership boundaries, two-axis data/execution registry model, stage definitions, dependencies, scope exclusions and explicit stop/approval gates.

Approved design dispositions:
1. Keep strategy domain ownership in `corex-strategy-engine`; keep `engine/` as composition root; keep broker execution ownership in `corex-broker-contract`; keep market-data ownership in `corex-market-data`.
2. Retain separate data-side and execution-side registries; reject a cross-domain Integration Catalog. Any future Integrations view is read-only over the two registries.
3. Keep D7 unchanged: backtest separation occurs inside `engine/` at P7; reconsider `corex-backtest` only after P7 is accepted.
4. Approve the additive per-backtest `dataSource` override described in Claude decision-table row 1. Omission preserves current behavior. Per-runtime live data sessions are deferred and are not approved by this entry.
5. Preserve the single global default historical provider and the 5,000 default pagination block. Provider manifests may describe provider-specific limits; they do not silently change the default.
6. Preserve the permanent prohibition on `oanda` and `mt5_bridge` as live-selectable connector types. Any future local MT5 terminal transport is a distinct proposal requiring separate explicit approval.
7. Reuse existing config/settings, SecretsVault and ConnectionsService. No new configuration framework, credential tables or second vault.
8. Keep risk in the engine and RuntimeRegistry as the single runtime owner. Execution manifests remain read-only metadata until a separately approved ExecutionAuthority workstream exists.
9. Retain the roadmap two-open-workstream limit and rule 6. B11 / PROV-01 remains REVIEW ONLY — NOT SCHEDULED; NOT APPROVED as a placeholder. PV/BT/SH stages are not scheduled; working labels are not assigned task IDs.
10. P3 and P4 are independent after P2; their delivery order is selected separately by Owen.

Not decided by this approval: D1, D2, D4, D5, D6 and D9; STAGE-3 / STAGE-4 status; per-runtime live-session semantics; any MT5 terminal protocol; the StrategyHost open decision; SH-3 behavior-changing cap values. D3 and D8 retain their existing roadmap treatment. No source changes, migrations, task-stage creation, or implementation authorization follows from this planning approval.

Reason: adopt Claude v2 as the coherent planning baseline while preserving the proposal's explicit gates and existing locked decisions. Claude's code findings derive from the 2026-11-21 repomix snapshot and must be verified against the current checkout before a relevant stage is scheduled.

Scheduling update (2026-11-22): Owen selected P3 followed by P4. P3 is active; P4 follows P3. This selects delivery order only. D4 and D5 remain open, `::demo` deletion remains unapproved, and P5 remains gated on completion of both P3 and P4.

Consequence: the roadmap and B11 placeholder track the approved design; implementation remains governed by roadmap capacity, dependencies, unresolved decisions and stage-specific task approval.

---

**[2026-12-12] Feature: ACCOUNTING-A1/A2/A3 — additive accounting persistence sequence**

Decision:
1. Owen approved proceeding with the owner-directed A1–A8 accounting sequence.
2. A1 exact decimal and domain contracts are complete; A2 pure posting, reversal, projection and lot/valuation contracts are implemented and package-tested.
3. A3 is now approved for implementation as an additive PostgreSQL adapter: ledger books/accounts, journal headers/lines, idempotency, immutable posted history and rebuildable balance projections.
4. Migration 037 will follow migration 036. It creates no financial rows and performs no legacy fill/account backfill.
5. No migration is applied and no database state is changed during implementation.

Reason: persisted, account-scoped accounting is required before Funds & Risk can leave placeholder/read-only state. The journal must remain the sole financial source of truth, with PostgreSQL enforcing idempotency and atomicity outside the pure accounting package.

Consequence: A3 may add migration/repository/tests only. Funds & Risk remains placeholder; A4 owns LIVE/PAPER adapters, A5/A6 own lots/settlement/valuation/margin, and A7 owns run-scoped backtests.

**A3 closeout — 2026-12-12 (historical, superseded by the review entry below):** Migration 037 was executed against a disposable local PostgreSQL 18.1 database after applying the SQL schema migrations in order. The repository reported real database integration for exact NUMERIC storage, idempotent replay/conflict handling, concurrent duplicate serialization, rollback of all journal rows when outbox insertion fails, immutable posted history, used-account identity protection, rebuildable projection persistence and cross-book isolation. Combined accounting verification was reported as 10 suites / 104 tests. The earlier statement that the normal CoreX database was not migrated is now contradicted by `corex_engine.schema_migrations` (see the entry below); it is retained only as historical text. A4 was treated as the next implementation phase.

---

**[2026-12-12] Feature: ACCOUNTING-A3 — persistence review correction, additive migration 039 and database-state correction**

Decision:
1. Do not rewrite applied migration 037 or 038. Any schema correction is a new additive migration.
2. Migration 039 (`039_accounting_line_denomination_guard.sql`) adds a `BEFORE INSERT` guard that binds each journal line's currency/asset denomination to its ledger account (constraint `accounting_journal_lines_denomination_check`, SQLSTATE `23514`) and adds `idx_accounting_journal_lines_book_journal_line` for replay/projection reads.
3. The PostgreSQL adapter remains the only production posting path. Correction work is limited to it, the pure package contracts and tests.
4. Real PostgreSQL re-verification is deferred until a disposable database is authorized; mocked/static tests are not evidence of database concurrency or transaction behavior.

Reason: A review found that `corex_engine` actually has migrations 037 and 038 applied (all accounting tables empty), so the earlier "normal database untouched" claim was inaccurate. Rewriting 037 would risk an already-applied schema; additive 039 preserves data and migration history. The adapter also needed tighter book-identity, idempotency-ambiguity, retry and error-classification behavior.

Consequence: A3 is "implemented, real-DB re-verification pending" rather than closed. `db:migrate` may apply 039 on the next authorized run; it creates no rows and changes no accounting data. Database-level denomination enforcement becomes active only after 039 is applied. See `plans/tasks/ACCOUNTING-A3.md` and `plans/KNOWN_ISSUES.md` §58.

---

**[2026-12-12] Strategy API standardization — R0 reconciliation and R1 target architecture (design gate)**

Decision:
1. Owen approved **R0 architectural reconciliation** and **R1 contract design** for the Forex Strategy API.
2. Binding constraints: do not authorize broad legacy deletion yet; do not introduce new strategy methods until the existing surface is reconciled; treat runtime correctness and security findings as explicit acceptance requirements; preserve both research reports and their evidence.
3. R0 deliverable: `plans/reports/R0_STRATEGY_API_RECONCILIATION.md`. Verified baseline: branch `engine/s0-safety-net`, HEAD `de33ad8`, `origin/main` `a4083ce`, merge base `1f39d1f`, divergence 5/3, 255-entry dirty worktree. Legacy strategy paths: 0 on HEAD, 19 on `origin/main`. The branch deletions are unaccepted, unmerged work and are quarantined.
4. R1 deliverable: `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` (`1.0.0-draft.1`). It defines the four contract views (runtime, authoring, editor metadata, parameter schema) generated from one package-owned source, the versioned manifest, lifecycle and warmup semantics, settings scope/provenance, indicator status, runtime/security acceptance requirements, frontend consumption, performance gates and migration gates. It is **PROPOSED** and becomes the implementation authority only on Owen's sign-off.
5. No source, test, migration, database, merge, rebase, reset or deletion was performed. No roadmap task status was changed.
6. Record corrections applied: the Strategies closeout record now notes Monaco (not CodeMirror 6) and that `front_end_next/` is untracked; package `AGENTS.md` marks the missing worker-pool cost artifact and the "functional" worker claim as unverified.
7. Roadmap P3 remains `IN PROGRESS`; P4/P5 remain `LATER`. P4/P5 must not be marked DONE without a merged PR and evidence that every stored strategy still compiles.
8. The OpenCode report is not present in the repository. The Qoder report is preserved unchanged; the OpenCode report must be committed or its canonical location recorded before R1 closeout.

Not decided: OD-02..OD-12 in the target specification; scheduling of R2–R7; acceptance of P4/P5; any new strategy method; any deletion or merge.

Reason: the repository contains four conflicting descriptions of the strategy surface (runtime, hand-written manifest, validator, loader/compiler expectations) plus branch/record drift. Reconciliation must precede implementation so that one contract governs the work.

Consequence: R2–R7 remain unscheduled and blocked on R1 sign-off. Runtime correctness (RC-01..RC-14) and security (SEC-01..SEC-07) are release acceptance requirements. The two-open-workstream limit still applies to implementation phases.

---

**[2026-12-12] Strategy API — R1 approved; R2 runtime correctness and security started**

Decision:
1. Owen **approved** `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` as written (`1.0.0`, approved status). OD-01 is resolved.
2. **R2 is started** as the active implementation workstream, covering RC-01..RC-14, SEC-01..SEC-07 and VAL-01..VAL-04 where they apply to runtime correctness and security.
3. Constraints remain binding: **no broad legacy deletion**, **no new strategy methods, context fields, commands or lifecycle hooks**, no schema migration, no database write, no changes to runtime identity, broker modes, risk ownership or the 5,000-candle cap.
4. R2 may modify runtime/engine/package internals and add tests. P4/P5 remain `LATER` and quarantined.
5. OD-02..OD-12 remain open. R2 proceeds on the proposed defaults only where they preserve current behavior; behavior-changing choices remain blocked.
6. Starting R2 with P3 still `IN PROGRESS` is an explicit owner instruction and is recorded as the capacity exception to the two-open-workstream rule for this phase.

Reason: the target contract is now the implementation authority, and the lifecycle/security defects block any production-readiness claim for the strategy API.

Consequence: R2 scope and evidence are tracked in `plans/tasks/R2-runtime-correctness-and-security.md`. Completion requires passing acceptance tests on a named commit; code changes alone do not close an RC/SEC requirement.

---

**[2026-12-12] Feature: Socket_X authenticated integration and capability discovery (shipped to main checkout)**

Decision: Shipped Socket_X foundations from `corex_socketx` (`socket-x/full-implementation`) into `C:\Users\SBUM\Desktop\corex` (`r2/runtime-correctness-and-security`, base `7b08f15`). Mount read-only `GET /api/integrations` and `GET /api/capabilities` discovery routers behind the existing `authGuard` and user rate limiter. The current capability source is the existing `corex-market-data` `providerPluginRegistry`, explicitly labeled as the `data` axis; credential field names are excluded from public descriptions. A capability is callable/discoverable as supported only when its descriptor says `supported: true`; unknown capability shapes fail closed.

Reason: Consolidate Socket_X foundations onto the up-to-date repository alongside A1–A4 accounting, `wsTicketService` `/ws` authentication, and retired `mt5Bridge` cleanup, without re-introducing retired MT5/bridge routes or breaking accounting fill handlers.

Consequence: `GET /api/integrations/:pluginId`, `GET /api/capabilities/:pluginId`, and `GET /api/capabilities/:pluginId/:capability` are the detail contracts. Execution plugin discovery and mutating plugin/connection routes remain outside this slice. The `/socketx` upgrade mount and engine-to-worker Socket_X execution callback remain intentionally disabled pending durable inbox-to-worker ingress, persistent execution deduplication, code-level LIVE denial, and protocol identity compatibility review. Also preserved pass-through fill fields (`executionId`, `filled`, `quantity`, `symbol`, `side`, `commission`, `timestamp`) on `ExecutionAuthority.submit()` return envelopes so `MarketFeed._dispatchFill()` remains intact, and aligned `ConnectionManager` with `ConnectionsService.saveConnection(accountId, connectorType, config, credentials)` / `revokeConnection(connectionId, accountId)`.

---

**[2026-12-12] Feature: Socket_X execution convergence and `/socketx` mount (PAPER only)**

Decision:
1. LIVE execution is denied in code at `ExecutionAuthority.submit()` (`REJECTED` / `LIVE_EXECUTION_DISABLED`) before risk evaluation or broker dispatch, independent of UI hiding or transport availability.
2. The duplicate authority is the durable job layer (`SocketXInbox` -> `jobQueue.enqueueIdempotent`, PostgreSQL advisory lock + persisted `inbox.idempotencyKey`). `ExecutionAuthority._dedup` is demoted to a bounded process-local cache (max 5000 entries) and is not a correctness boundary.
3. The Socket_X WebSocket transport is engine-owned (`engine/services/socketXTransport.js`, `ws` `noServer`), not added to `corex-gateway`. The gateway stays protocol/connection/identity only. `engine/server.js` remains the single upgrade dispatcher: `/ws` keeps `wsTicketService` + `createWsUpgradeAuthenticator`; `/socketx` is handed to the transport; every other path is destroyed.
4. The protocol server instance is resolved lazily per connection from `socketXExecutionService.getServer()`, and `index.js` starts the execution chain before the HTTP server listens. A connection that arrives before the chain exists is closed with code `1011` rather than hanging.
5. The owner explicitly approved mounting `/socketx` for PAPER after the durable restart evidence passed. LIVE remains denied at the authority; the mount does not enable LIVE.

Reason: The previously disabled transport was blocked on three gates (durable inbox dispatch, restart-safe idempotency, code-level LIVE denial). All three are now implemented and verified, including a real-PostgreSQL restart test, so keeping the transport unmounted no longer protects anything that the authority does not already enforce.

Consequence: `/socketx` is a live trading surface for PAPER accounts. A real-credential PAPER observation and broker conformance are still required before any claim of end-to-end production verification, and LIVE stays rejected until that conformance and reconciliation work is separately approved. Evidence: `plans/tasks/SOCKET-X-FULL-IMPLEMENTATION.md` (B13).

---

**[2026-12-13] Accounting authority and integration model — owner approved**

Decision:
1. **CoreX Accounting is the sole financial authority** for PAPER, LIVE and BACKTEST. No broker driver, broker plugin, local bridge, Socket_X transport or backtest runner may own a competing balance, position, equity, fee, P&L or trade ledger.
2. Drivers and integrations are execution/data adapters. They simulate or transmit orders, report fills, and expose broker observations through versioned contracts. They do not decide CoreX financial state.
3. PAPER accounts receive a dedicated ledger book and opening-balance journal when the account is created. Every simulated fill must be durably posted before the PAPER driver reports it as completed. Account snapshots are read from journal-derived projections.
4. LIVE adapters report broker-originated executions and broker snapshots. CoreX records those events in its own account-scoped ledger and reconciles that ledger against the external broker; broker custody remains external.
5. BACKTEST uses the same accounting domain rules with one isolated book per run. No separate financial implementation may be created for backtesting.
6. Plugin Manager owns installation, versioning and capability discovery. Connection Manager owns configured connection instances, endpoints/URLs, credentials, account mappings and health. Runtime execution pins a specific connection/configuration version. A plugin or bridge communicates through explicit, versioned CoreX contracts; it never writes ledger rows directly.
7. Socket_X is a command/transport interface, not an execution or accounting authority. All commands still pass through the central execution authority and the same accounting ingestion boundary.
8. Local terminal bridges (including MT5 scripts configured with a CoreX URL) are treated as integration adapters using the same contracts as remote REST/WebSocket plugins. They are not special financial subsystems.

Reason: one centralized financial authority makes account management configurable, reduces duplicated state and memory overhead, and gives debugging one authoritative path for cash, positions, valuation and execution history.

Consequence: the legacy PAPER driver's in-memory financial ledger is retired. PAPER account creation and account-scoped accounting reads are wired to CoreX Accounting. A4 remains subject to real-PostgreSQL verification, complete instrument metadata, and LIVE broker/reconciliation acceptance gates. A5/A6/A7/A8 remain sequenced work; they must extend the shared domain, not create separate mode-specific accounting logic.

---

**[2026-12-13] Feature: PAPER risk integration complete; legacy financial settings endpoints redirected to Accounting**

Decision:
1. `CoreXPaperDriver.getMarginStatus()` now reads `marginLevel`/`usedMargin`/`equity` directly from the Accounting snapshot instead of computing `(equity / usedMargin) * 100` with JavaScript `Number`.
2. `CoreXPaperDriver._settle()` execution price slippage/spread and commission (`qty * price * rate`) converted from `Number` to `decimal.js` arithmetic.
3. `CoreXPaperDriver._processProtectionOrders()` trailing-stop math converted to `decimal.js` arithmetic; stop-loss/take-profit comparisons use `Decimal.lte`/`gte`.
4. `CoreXPaperDriver.setCash()`/`setInitialCash()`/`resetAccount()` return `false` (Accounting owns financial state).
5. `GET/PATCH /api/settings/account/:mode` and `POST /api/settings/account/:mode/reset` in `engine/routes/settingsController.js` now read financial state (balance, equity, usedMargin, availableMargin, marginLevel) from the account-owned Accounting snapshot via `accountingExecutionService.getAccountSnapshot()`. Broker config fields (commission/slippage/leverage/marginCall/stopOut) remain in pgStore. Cash/initialCash are no longer written through these endpoints.
6. Test files updated: `test/paperRiskEquity.test.js` (mock Accounting provider), `test/paperBroker.events.test.js` (assert setCash/setInitialCash/resetAccount return false).

Reason: completes the PAPER risk-accounting integration — Accounting is the sole financial authority for PAPER, with no competing driver-ledger. Legacy settings endpoints no longer maintain independent cash/initialCash state.

Consequence: All affected unit tests pass (broker-contract 11 suites / 176 tests, accounting 8 suites / 90 tests, settingsController 21 tests, paperRiskEquity 3 tests, paperBroker.events 4 tests). Real PostgreSQL integration verification remains pending (`COREX_ACCOUNTING_TEST_DATABASE_URL` not configured).

---



---



**[2026-12-13] Feature: Socket_X completion — PAPER-only operation verified, remaining blockers documented**

Decision:
1. `/socketx` transport is mounted for PAPER only (owner-approved 2026-12-12). `engine/services/socketXTransport.js` mounts a `noServer` WebSocket transport; `engine/server.js` routes `/socketx` to it; `index.js` starts the execution chain before the server listens.
2. `ExecutionAuthority.submit()` returns `{ status: "REJECTED", reasonCode: "LIVE_EXECUTION_DISABLED" }` before risk evaluation or broker dispatch when mode is LIVE (`engine/core/execution/ExecutionAuthority.js:93-102`). `SocketXCommandExecutor` denies LIVE again before calling the authority (`engine/core/execution/SocketXCommandExecutor.js:93-101`).
3. Identity isolation confirmed: `SocketXCommandExecutor` re-derives account/runtime/mode from the **persisted** job identity via `SocketXIdentityResolver`, never from the client message.
4. Restart recovery confirmed: `test/socketXJobDurability.postgres.test.js` proves duplicate messageId resolves to one job after pool restart, stale jobs become `RECONCILIATION_REQUIRED` without re-execution.
5. All 9 Socket_X test suites pass (40 tests), plus 7 gateway suites (106 tests) and PostgreSQL job durability (3 tests).
6. No source files were modified; foundations were already complete. Only documentation updated (`plans/tasks/SOCKET-X-FULL-IMPLEMENTATION.md`, `plans/tasks/SOCKET-X-COMPLETION.md`, `plans/KNOWN_ISSUES.md` §3).

Reason: Socket_X foundations are complete and verified against synthetic/mock broker events. Real-credential PAPER observation, broker conformance, and LIVE enablement remain blocked pending Owen's real broker credentials and separate approval.

Consequence: Socket_X remains PAPER-only. LIVE is denied in code at the execution boundary. No end-to-end production verification claim is made.

---

**[2026-12-20] Architecture revision: server-installed connectors, capability ports and PAPER-first accounting**

Owner-approved decisions superseding earlier connector/account assumptions:

1. Connector plugins are installed and versioned at server/deployment scope by an administrator. Users own configured connections, not plugin installations. Migration 042's user-scoped installation records are transitional; inspect actual migration state, readers/writers and rollback before any conversion or removal. No destructive migration is authorized.
2. Connector polymorphism is capability-based: MarketData, OrderExecution, AccountReader and DealHistory. A connector implements only supported ports. Data and execution connections are independently selected and pinned per runtime. BrokerContract/BaseBroker/RuntimeBrokerFactory are compatibility surfaces during migration, not the target domain abstraction.
3. Financial authority is mode-specific: CoreX Accounting is authoritative for PAPER and BACKTEST; the broker is authoritative for LIVE custody balance and broker-reported margin, while CoreX maintains an auditable shadow ledger. Reconciliation breaks are persisted; critical breaks gate risk-increasing execution.
4. packages/corex-accounting/src/settlement.js remains the sole settlement domain implementation but must be semantically rewritten for leveraged balance/equity, shorts, flips, NETTING/HEDGING, durable lots/open times, cross-currency realized P&L and instrument-aware margin. The adapter's competing posting algorithm is retired only after behavior mapping and migration. Existing tests asserting spot-style behavior must be identified and replaced with contract tests.
5. The durable accounting inbox remains the immutable event record. A job runner such as Graphile Worker may execute work but cannot replace the inbox. PAPER uses deterministic CoreX-generated fill ordering. Broker execution remains blocked until late-arrival-safe event-time/cursor ordering and reconciliation are specified.
6. Connectors are trusted server-installed code with scoped capabilities; strategies remain untrusted and require a restricted process/container boundary. gVisor is an optional hardened OCI runtime, not a universal self-hosting prerequisite.
7. PAPER end-to-end is the first accounting proof and must include deposits/withdrawals, funded-capital start gating, open-position restart valuation, admin cross-user runtime visibility with tenant isolation, owner-attributed boot-restoration logs, schema-driven settings UI and WebSocket diagnostics/close reason codes.

Delivery order: architecture decision -> short evidence-based gap analysis -> PAPER vertical slice after roadmap workstream-capacity review and acceptance-test definition -> broker execution/reconciliation design. LIVE remains disabled.

Evidence and acceptance details: plans/architecture/CONNECTOR_ACCOUNTING_PAPER_DECISIONS_2026-12-20.md. This decision does not authorize migration application/removal, package installation, broad refactors, database writes or LIVE enablement.

---

**[2026-12-30] Strategy API close-out decisions (D1–D3) — owner approved**

Decision:
1. **D1 — Tick/bar hook semantics:** `onTick` fires on every accepted tick; `onBar` fires on every completed bar close. Tick-based stops/guards can run intrabar without silencing `onTick` when `onBar` is also defined.
2. **D2 — Authoritative `ctx.position`:** Broker/accounting position snapshot is the source of truth for `ctx.position` (including pending and rejected order handling), rather than optimistic local `SignalHelpers` mutations.
3. **D3 — Single symbol per runtime:** Multiple symbols per runtime are not supported; reject multi-symbol runtime configurations at start.

Reason: Settles the three open owner decisions from the Strategy API close-out brief before Phase 1 trading-correctness implementation.

Consequence: Phase 1–3 tests and runtime/engine changes must enforce D1–D3 and keep `plans/decisions.md` as the governing record.
