# CoreX Independent Architecture Review

**Scope and limits.** I reviewed the packed repository (757 files, `front_end/` excluded). I read the account, connection, broker-driver, gateway/Socket_X, portfolio, auth, WebSocket, provider-manifest, job-queue and migration code closely. I did not run tests or touch a database, and I only skimmed `corex-strategy-engine` (mostly indicators) and `engine/backtestManager.js`. Findings below are labelled **[Confirmed]** (read in code), **[Hypothesis]** (needs a runtime check), or **[Not evidenced]** (I could not find it in this snapshot).

---

## A. Executive assessment

CoreX has a good package skeleton and some real strengths: `corex-auth`, the `ConnectionRuntimeResolver` design, the job queue with `FOR UPDATE SKIP LOCKED`, user-scoped WebSocket broadcast, and an approved accounting contract (`plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`). The `ConnectionRuntimeResolver` is still unwired, as noted below.

**It is not ready to hold real money.** The gap is not polish. Three things are structurally missing:

1. **No durable financial record.** Paper balance is a mutable in-memory number per runtime. Live equity is a cached value from a connector that is currently a stub.
2. **Several designed capabilities are not wired into runtime.** The versioned connection resolver, multi-connection providers and account-level books exist as schema or classes, but nothing in the runtime path uses them.
3. **LIVE execution is scaffolding that reports success.** `MetaApiConnector` returns `success: true` with a made-up order ID and never reaches a broker.

Your own tests are green, but several of the failures below are invisible to them (the fill listener test uses a mock pool; Socket_X tests use tokens the real login never produces).

---

## B. Architecture map

```
engine/ (composition root + ~40 services + routes + workers)
 ├─ corex-gateway    Socket_X server, RiskGateway, TradingAccountRepository
 ├─ corex-accounts   ConnectionsService (credentials/config), brokerPersistence
 ├─ corex-broker-contract  BaseBroker, Paper/MetaApi/Backtest drivers, factory
 ├─ corex-market-data  DataProviderFactory (single active), ProviderManifest, MarketFeed
 ├─ corex-portfolio  OrderFillListener, TradeHistoryService (reads orders/fills)
 ├─ corex-backtest   spec/ports/SimulationRunner  ← not used by the live backtest path
 ├─ corex-strategy-engine, corex-auth
 └─ engine/adapters/backtest/Legacy*  + engine/backtestManager.js (938 lines) ← actual path
```

**Competing authorities and coupling**
- **Two backtest implementations.** `corex-backtest.runBacktest` is never called by the engine; only `BarSource` is imported (by `LegacyDatasetAdapter`). The real path is `backtestManager.js` → `runPipeline`.
- **Three provider catalogues.** `CONNECTOR_SCHEMAS` (in `connectionsService.js`), `ProviderManifest.js`, and `DataProviderFactory` registration are separate. The manifest says paper/metaapi are "metadata-only".
- **Two account-identity paths for HTTP.** `gateway/http/accountRoutes.js` (verifies the token directly, reads `payload.userId`) is never mounted. `engine/routes/settingsController.js` (`accountConnectorRouter`, uses `authGuard` and `req.user.sub`) is the live one.
- **Circular dependency, hidden by a lazy require.** `market-data` requires `broker-contract` (`DataPaginationLayer`), and the paper driver lazily requires `@data/providers/FileDataProvider`.
- **Shims and duplicates remain.** `engine/services/{authService,secretsVault,tradeHistoryService,brokerPersistence}.js` shadow package code, and `market-data/src/legacy/twelvedata.js` plus `engine/core/data/providers/TwelveDataProvider.js` duplicate the provider.
- **Six separate `new Pool()` sites** (`postgres.js`, `connectionsService`, `TradingAccountRepository`, `OrderFillListener`, `TradeHistoryService`) means no shared transaction boundary or pool budget.

---

## C. Findings

| # | Finding | Sev | Evidence | Consequence | Correction |
|---|---|---|---|---|---|
| 1 | **LIVE connector is a stub that reports success.** `executeOrder` returns `{success:true, orderId:"metaapi_skel_…"}`; `getEquity()` returns 0; `MetaApiDriver.submit` then returns `status:"FILLED", filled:quantity`. **[Confirmed]** | Critical | `broker-contract/src/connectors/MetaApiConnector.js`, `drivers/MetaApiDriver.js:submit` | A LIVE strategy or Socket_X command appears filled and nothing is traded. | Hard-block LIVE mode at runtime start until a real connector exists. Return `PENDING` and only confirm from broker events. |
| 2 | **Socket_X trusts the client-supplied `runtimeId` and `mode` on every command.** HELLO checks account ownership once and binds `connection.runtimeId`. But `RiskGateway.submit({command: envelope})` reads `runtimeId`/`mode` from the envelope. No code compares them to the connection (grepped; none). **[Confirmed]** | Critical (latent) | `SocketXServer.js:186`, `RiskGateway.js:81` | Once Socket_X auth works (see #3), a controller of account A can address account B's broker, or flip a paper connection to `live`. | Ignore envelope identity after HELLO. Use `connection.accountId` and `connection.mode`. Reject any mismatch. |
| 3 | **Token claim mismatch.** Login signs `{sub,…}`. The Socket_X verifier and the gateway `accountRoutes` require `payload.userId`. **[Confirmed]** | High | `authController.js:97`, `engine.js:131-136`, `SocketXServer._defaultVerifyToken` | Socket_X auth rejects every real token (fails closed), so Socket_X is non-functional in production. Tests pass because they mint `userId` tokens. | One `AuthPrincipal` type from `corex-auth`; one `verifyWithSession()` used by HTTP, WS and Socket_X. |
| 4 | **Socket_X broker is not account-bound.** `createBroker(mode, {runtimeId, symbol, mode})` passes no `accountId`/`userId`. Fills carry `accountId:null`, `userId:"system_fallback"` (paper) or none (live). The broker is cached by `runtimeId` in a module-level `Map`. **[Confirmed]** | High | `RiskGateway.js:86-97`, `RuntimeBrokerFactory.js` | Socket_X trades are not attributable to the account; a second execution authority runs beside strategy runtimes. | Brokers must come from a per-account execution registry. Never construct one inside the gateway. |
| 5 | **Fills are likely not persisting at all.** `order_fills.id` is `UUID` (migration 002, never altered). The listener inserts `fill_${orderId}_${Date.now()}`. Order IDs are also non-UUID (`order_<ts>_<rand>`) against `orders.id UUID`. Errors are caught and logged only. **[Confirmed schema/code mismatch; failure itself is Hypothesis]** | High | `orderFillListener.js:68-80`, `002_control_ledger.sql` | Silent loss of every PAPER fill, so history, analytics and anything built on them are empty. | Check `SELECT count(*) FROM order_fills` on your dev DB. Fix with a deterministic fill ID derived from the source execution ID. |
| 6 | **Fill ingestion is not idempotent even if types match.** ID includes `Date.now()`, so `ON CONFLICT DO NOTHING` never fires. A replayed event writes a second fill. The order row is inserted with the *fill* quantity and `FILLED`; partial fills and later status changes are not modelled. | High | `orderFillListener.js` | Duplicate or wrong history on retry. | Idempotency key = `(source, account_id, external_execution_id)` with a unique index. |
| 7 | **Paper accounting is wrong in several ways.** (a) `_settlePosition`: any existing position is treated as a *close*, so a BUY while long closes it. (b) Close quantity above position size silently drops the remainder. (c) Shorts debit full cash like buys. (d) `_settle` ENTER overwrites an open position while still debiting cash (balance leak). (e) `setCash`, `onFill`, `resetAccount` mutate balance directly. (f) Commission is on entry notional only. **[Confirmed]** | High | `CoreXPaperDriver.js` | Wrong balance and P&L from the first pyramided or reversed trade. | Replace with a ledger-backed fill applier (section D). |
| 8 | **Balance is per runtime, not per account.** Each broker holds its own `balance = initialCash (10,000)`, recreated on `initialize`. Two strategies on one paper account see independent balances; restart resets to 10,000. `TradeHistoryService` also hardcodes `initialCapital = 10000`. **[Confirmed]** | High | `CoreXPaperDriver` ctor/initialize, `tradeHistoryService.js:121` | There is no account-level equity, margin, or exposure; risk checks use the wrong base. | Account-level book with runtimes as sub-scopes. |
| 9 | **Paper driver prices every symbol with one `_lastPrice`.** A Socket_X broker is created for the first symbol and reused for later ones. **[Confirmed]** | High | `CoreXPaperDriver.submit`, `RiskGateway.js:86` | Fills for a second symbol use the first symbol's price. | Per-symbol price map, or one execution context per symbol. |
| 10 | **LIVE exit semantics are wrong.** `MetaApiDriver.submit` always sends `intent:"ENTER"`, with the opposite side for an exit. On a hedging MT5 account that opens a new position instead of closing. `onFill` tests `posSide === "BUY"` where `posSide` is `"long"/"short"`, so the cached position is always short; and it is never called by anything. **[Confirmed]** | High | `MetaApiDriver.js` | Wrong live positions once a real connector exists. | Explicit `close(positionId)`; broker-event-driven position cache. |
| 11 | **Provider architecture is single-active and global.** `DataProviderFactory`: "Single active provider at a time", singleton. TwelveData key is read from `TWELVE_DATA_KEY` env. `ConnectionRuntimeResolver` (the exact-ID, versioned, hash-snapshotted design) has **zero runtime callers**. **[Confirmed]** | High | `DataProviderFactory.js`, `TwelveDataProvider.js:44`, grep of callers | Requirement "each runtime resolves its exact connection + version" is not implemented, and keys are not user-owned. | Wire the resolver into runtime/job start; persist the snapshot with the runtime. |
| 12 | **"Versioned" provider config is just a counter.** `saveConnection` overwrites `config_json` and increments `settings_version`; old values are gone. The update also forces `status='active'` (un-revokes). **[Confirmed]** | Medium | `connectionsService.js:saveConnection`, mig 032 | A runtime that stored version 3 cannot reconstruct it. | Append-only `connection_config_versions` table; runtime pins a version row. |
| 13 | **Secrets: static AAD, silent plaintext fallback.** AAD is the constant `"corex:secrets:v1"` (ciphertext is not bound to a row), `encryptString` stores plaintext with only a warning if no key is set, and decrypt accepts non-prefixed values as plaintext. JWT secret falls back to `"corex-dev-secret"` (the production assert in `index.js` mitigates this). **[Confirmed]** | Medium | `SecretsVault.js`, `AuthService.js:6` | Row-swap attacks; silent plaintext storage in a misconfigured environment. | Bind AAD to `(connection_id, field)`, add key-id prefix, fail closed on missing key outside tests. |
| 14 | **Auth guard fails open on DB errors, and skips revocation for tokens without `sessionId`.** WS accepts `?token=` (JWT in URL). 30-day tokens. **[Confirmed]** | Medium | `authGuard.js:72-79`, `wsUpgradeAuthenticator.js:29` | Revoked sessions may keep working during a DB blip. | Fail closed for LIVE-capable routes; remove query-token path; shorten TTL + refresh. |
| 15 | **No durable accounting layer.** The 002 migration is named "ledger" but holds `orders`/`order_fills`/`positions`. `positions` is `PRIMARY KEY(symbol)` with no user/account (the only consumers I found read `broker.positions` in memory, so it may be dead). No cash, journal, fee, or financing records. **[Confirmed]** | High | `002_control_ledger.sql`, grep | Nothing satisfies "balances derived from durable records". | Section D. |
| 16 | **Execution history is hard-deletable and "reconcile" is a label change.** `DELETE /history` removes orders and fills; `/ops/reconcile` sets stale LIVE orders to `TIMEOUT` without querying a broker. **[Confirmed]** | High | `executionController.js:345-380, 470-530` | Audit trail destruction; false "reconciled" state. | Archive/void with reversal entries; reconcile against broker snapshots. |
| 17 | **Ownership is by string convention.** Strategies, orders, runtimes are scoped by `userId::name` prefixes and `user_id` text columns. `strategy_runtimes.account_id` is nullable; `orders.account_id` is nullable. `getConnectionById(connectionId, accountId?)` treats `accountId` as optional. I found **no DB unique constraint on runtime ownership** in this snapshot. **[Not evidenced]** | Medium | migrations 015, 031, 035; `connectionsService.js:140` | Isolation depends on every caller remembering to scope. | `NOT NULL` + FK on new rows, make `accountId` mandatory in service signatures, add the unique index. |
| 18 | **Order IDs are generated in three places with different shapes** (`order_…`, `metaapi_order_…`, `pending_…`). The event ORDER ID differs from the order ID returned by `submit()`. | Medium | `CoreXPaperDriver.js:_settlePosition` vs `submit` | Cannot correlate an order, its fill and the Socket_X reply. | One `OrderIntent` ID created before submission. |
| 19 | **Socket_X dedupe is in-memory and recorded before execution.** Replies to a duplicate say "already processed" with no stored result; state is lost on restart. Fill envelope reports requested quantity, not `result.filled`. | Medium | `SocketXServer.js:152-200, 447-464` | Ambiguous retries; at-most-once with no recovery. | Durable command log with stored result. |
| 20 | **WebSocket isolation is user-level only.** Fail-closed on missing `userId` (good), but there is no account topic, and no event sequence numbers on the engine bus. | Low | `broadcaster.js:253-296` | Frontend cannot detect gaps or reorder. | Per-account/runtime monotonic sequence on emitted events. |
| 21 | **Backtest has two implementations**, one unused (finding in B). Backtest paper/live drivers share `MetricsAccumulator` but not a book. | Medium | `engine/backtestManager.js`, `corex-backtest/` | Result-integrity risk and drift. | Pick one; retire the other behind a dated removal. |

---

## D. Accounting architecture proposal

**Verdict on `packages/corex-accounting`: yes, build it.** Your `ACCOUNTING_ENGINE_ARCHITECTURE.md` already says the same thing (pure domain package, ports, no SQL), and I agree with its boundaries. What it lacks is a plan to retire what exists. The paper driver's balance mutation, `onFill`, `setCash` and `OrderFillListener` are currently the "ledger". A new package changes nothing until those are removed.

**Responsibilities**
- `corex-accounting` (pure): decimal money type, instrument/asset metadata, journal and posting rules, lot inventory, valuation functions, reversal/adjustment, idempotency semantics. No `pg`, no bus, no Express.
- `corex-accounts`: who owns an account and which connections it has. It never touches money.
- `corex-broker-contract`: submits orders and emits *normalized execution events*. It never holds a balance.
- `corex-portfolio`: read projections only (history, analytics). Not authoritative.
- `engine/`: Postgres adapter, transaction scope, outbox consumer.

**Core entities**

`ledger_book` (account + mode, or backtest run) → `ledger_account` (cash per currency, position inventory, fees, financing, clearing, equity) → `journal` (one economic event, `idempotency_key` unique) → `journal_line` (signed amount, currency, instrument, lot ref). Add `execution_event` (raw broker/paper fact: `source`, `external_execution_id`, order ref, partial-fill sequence) as the inbox; the journal is derived from it.

**Journal rules (invariants).**
- Every journal balances per currency.
- Lines are immutable. Corrections are reversal + repost.
- A fill posts: asset in/out, cash, commission, and realized P&L when a lot closes. Financing and funding payments are separate journals.

**Positions and lots.** Lot inventory per `(book, instrument)`. FIFO default; method is a book setting. FX/crypto are generally netted, equities lot-based. Partial exits consume lots proportionally and record realized P&L per lot. A reversal restores lots.

**Balance and equity.** Cash = sum of cash-account lines per currency. Equity = cash + Σ(position qty × mark) converted to the reporting currency with the rate and timestamp recorded. Margin = per-asset-class rule applied to open exposure. All derived by query or projection. Nothing stores a mutable "balance" as truth.

**Reconciliation (LIVE).** Periodically compare the CoreX book with broker snapshots (positions, cash, open orders). Differences become explicit `reconciliation_adjustment` journals plus a break record. Never overwrite.

**Transactions and idempotency.**
- One DB transaction per execution event: insert `execution_event` (unique on `(book, source, external_execution_id)`), post the journal, update projections, write the outbox row. Duplicate delivery hits the unique index and is a no-op that returns the original result.
- Use a transactional outbox, not a bare `bus.emit`, so a crash between fill and persistence cannot lose a fill (today `bus.emit` → listener has no retry).
- Serialise postings per book (`SELECT … FOR UPDATE` on the book row, or advisory lock on `book_id`).

**Integration.** Broker/paper/Socket_X → normalized `ExecutionEvent` → `AccountingService.apply()` → journal + projection update → WS event with a per-book sequence. The risk engine reads the equity projection, not driver memory.

---

## E. Provider and execution architecture

- **Registration** (code): a provider package declares `{id, axis, capabilities, configSchema, secretFields, factory}` in one registry. The manifest, `CONNECTOR_SCHEMAS` and the factory registration collapse into this single declaration.
- **Configuration** (DB, user-owned): `connections` (identity, owner account) plus append-only `connection_config_versions` and `connection_secrets` (AAD bound to row).
- **Runtime resolution:** at start, a runtime stores `{dataConnectionId, dataConfigVersion, executionConnectionId, executionConfigVersion, configHash}`. `ConnectionRuntimeResolver` already produces most of this; wire it in and persist the snapshot on `strategy_runtimes`. Credentials stay in memory only.
- **Data:** one provider *instance per resolved connection*, shared by ref-count among runtimes that pinned the same connection and version. Replace the global "single active provider" with a registry keyed by `(connectionId, version)`.
- **Execution authority:** one `ExecutionService` per trading account that every caller uses (strategy runtime, REST manual order, Socket_X). Order of operations: authenticate principal → resolve account → risk check → create `OrderIntent` (durable) → driver submit → execution events → accounting. `RiskGateway` stops constructing brokers.
- **Event delivery:** engine bus for internal fan-out; durable outbox for anything financial; WS gets per-book sequence numbers and snapshots on reconnect. Keep internal WebSockets as you specified.
- **Legacy MT5 bridge:** `broker/CorexReceiver.mq5`, `engine/managers/mt5Receiver.py` and `mt5_messages` can be removed once a replacement exists. I would not preserve it.

---

## F. Recommended target architecture

```mermaid
flowchart TD
  Engine["engine/ (composition root, routes, workers)"] --> Gateway["corex-gateway (Socket_X protocol only)"]
  Engine --> Exec["corex-execution (order intents, routing)"]
  Engine --> Acct["corex-accounting (pure domain)"]
  Engine --> Accounts["corex-accounts (identity, connections)"]
  Engine --> MD["corex-market-data (provider registry)"]
  Engine --> Strat["corex-strategy-engine"]
  Engine --> BT["corex-backtest"]
  Engine --> Port["corex-portfolio (read projections)"]
  Gateway --> Exec
  Strat --> Exec
  Exec --> Broker["corex-broker-contract (drivers, no balances)"]
  Exec --> Acct
  Broker --> Acct
  BT --> Acct
  Port -.reads.-> Acct
  Exec --> Accounts
  MD --> Accounts
```

Rules: packages never import `engine/`; `corex-accounting` imports nothing from the others. `corex-execution` is a new package for the order lifecycle. Today that logic is split across `BaseBroker.handle`, `RiskGateway`, `runPipeline` and `MarketFeed`.

---

## G. Remediation roadmap

**Phase 0: Critical correctness and security (do first, no schema changes needed)**
- Block LIVE mode at runtime start while the connector is a stub (#1).
- Socket_X: bind identity to `connection`, ignore envelope `runtimeId`/`mode` (#2); unify the token principal (#3).
- Verify whether fills are persisting (#5). Fix the fill ID.
- *Acceptance:* a test using a token minted by the real login path completes HELLO; a cross-account command is rejected; an integration test against real Postgres persists a paper fill.

**Phase 1: Foundations** (depends on 0)
- One `ExecutionService` per account; Socket_X and strategies both use it (#4, #9, #18).
- Resolver wired into runtime start; snapshot persisted (#11, #12).
- Shared pool/transaction provider; remove shims (B).
- *Acceptance:* every order has one ID from intent to fill; two runtimes on the same provider use different connections.

**Phase 2: Accounting** (depends on 1; matches your A0–A8)
- A0 discovery should *include* the findings #5–#8, #15–#16 as the definition of what is being replaced.
- Build the pure package, then the Postgres adapter, then PAPER, then LIVE reconciliation.
- Remove `setCash`/`onFill`/in-driver balance after PAPER cutover.
- *Acceptance:* property tests (journals balance, replay yields identical books); duplicate event leaves the book unchanged; equity equals the sum of ledger lines.

**Phase 3: Execution and providers**
- Real MetaApi connector with broker-event-driven positions; explicit close semantics (#10). Provider registry with ref-counted instances. Append-only config versions.

**Phase 4: Testing and ops hardening**
- Integration tests with a real DB for fills, ownership, and dedupe. Durable Socket_X command log (#19). Event sequence numbers (#20). Retire one backtest path (#21). Replace hard delete with void/archive (#16).

---

## H. Decisions to preserve

- Modular packages with explicit contracts (BrokerContract / DataProviderContract pattern).
- `trading_accounts` as the account-identity source of truth, with explicit `accountId` addressing instead of "default account" guessing on writes.
- Fail-closed `BaseBroker` risk validator and fail-closed Socket_X auth injection.
- `ConnectionRuntimeResolver`'s exact-ID, no-"latest" rule, frozen snapshot and config hash.
- Transactional job claiming (`SKIP LOCKED`) and server-side session revocation.
- Forward-only strategy model (no legacy adapter), the `runtimeId` scoping idea, and no polling.
- The accounting contract's "pure domain package + injected ports" rule.

---

## I. Open questions

1. Does your dev DB's `order_fills` actually accept the listener's string IDs (finding #5)? A manual migration may have altered it.
2. Is there a DB-level unique constraint for runtime ownership that is not in this snapshot (Stage 2)?
3. Which broker model will the first real LIVE connector target: MT5 netting or hedging? It changes exit semantics.
4. Reporting currency: one per book or several?

---

## Five highest-risk architectural problems

1. LIVE connector stub reports fills that never happened (#1).
2. No durable financial record; balance is in-memory per runtime (#7, #8, #15).
3. Socket_X identity not bound to the authenticated account, plus unattributed brokers (#2, #3, #4).
4. Fill persistence is broken or non-idempotent, with no outbox (#5, #6).
5. Provider/connection resolution is unwired and global (#11, #12).

## Five decisions to make before implementing accounting

1. **Book scope:** one book per `(account, mode)`, with runtimes as sub-scopes. My recommendation: yes.
2. **Amount representation:** integer minor units vs exact decimal strings, and the precision policy per asset class.
3. **Reporting currency and rate provenance:** per book, and where valuation rates come from.
4. **LIVE authority model:** broker is source of truth and CoreX reconciles, or CoreX is authoritative until broker confirms.
5. **Who owns the order lifecycle:** the new `corex-execution` package or a broker-contract extension, because accounting consumes its events.
