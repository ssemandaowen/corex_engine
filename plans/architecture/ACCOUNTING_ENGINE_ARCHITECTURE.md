# CoreX Accounting Engine — Architecture Contract

**Status:** APPROVED ARCHITECTURAL DIRECTION  
**Decision date:** 2026-11-26  
**Owner:** Owen Ssemanda  
**Scope:** LIVE, PAPER and BACKTEST; FX, Crypto and Equities; real-time multi-currency balances, valuation, margin and PnL.

This is the authoritative accounting architecture reference. Implementation plans, package contracts, migrations, adapters and tests must conform to it. If existing code conflicts, record and reconcile the discrepancy explicitly; do not silently bend this design to fit legacy behavior.

## 1. Locked scope and principles

One shared accounting domain model serves all execution modes:

- **LIVE:** records broker-originated executions and economic events. The broker remains the external execution/custody authority; CoreX maintains its own auditable accounting book and reconciles it against broker statements and snapshots.
- **PAPER:** records simulated executions into an isolated CoreX-owned paper book.
- **BACKTEST:** records deterministic simulated events into an isolated run-scoped book. A backtest must never mutate a LIVE or PAPER account book.

Initial asset classes are **FX, Crypto and Equities**. The instrument model must be extensible; do not hard-code assumptions for only these classes.

Required capabilities:
- Real-time account equity, cash, positions, exposure, realized/unrealized PnL and margin.
- Multi-currency balances with explicit denomination and conversion provenance.
- Settled, unsettled, reserved and available balance views.
- Immutable, auditable, double-entry journal postings.
- Exact decimal arithmetic and asset-specific precision.
- Idempotent ingestion of executions and other economic events.
- Position-lot and cost-basis accounting.
- Reconciliation and deterministic recovery from persisted records.

The journal is the financial source of truth. Balance, position, lot, equity, exposure and margin views are projections or subledgers that must be rebuildable or reconcilable from persisted source records and journal activity. Broker snapshots are reconciliation inputs, not permission to rewrite journal history.

## 2. Package ownership and dependency boundaries

Create **packages/corex-accounting** as a pure domain package.

It owns accounting value objects, typed domain errors, instrument/asset/currency denomination and precision contracts, journal and posting invariants, posting/reversal/adjustment use-cases, idempotency semantics, normalized economic-event contracts, position-lot/cost-basis rules, balance classifications, valuation/FX conversion/exposure/margin contracts and versioned public APIs.

It must not own or import PostgreSQL, SQL migrations, filesystem/storage, Express, WebSocket transport, job workers, broker SDKs, credentials, connection resolvers, provider singletons, strategy/backtest infrastructure, portfolio UI or frontend modules. It must not import corex-accounts, corex-broker-contract, corex-portfolio or engine implementation modules.

The domain uses injected ports. Database repositories, transaction management, event consumers/producers, broker adapters, paper adapters and backtest adapters live in the engine/composition or appropriate infrastructure layer. Keep the package independently testable without PostgreSQL, broker services or HTTP.

Existing responsibilities remain distinct:
- **corex-accounts:** trading-account identity and connection/credential ownership.
- **corex-broker-contract:** broker execution interfaces and driver behavior.
- **Execution/runtime composition:** order lifecycle and routing.
- **corex-portfolio:** historical reporting and analytics projections; not the authoritative ledger.
- **corex-backtest:** simulation orchestration and historical data; consumes accounting contracts through an adapter.
- **engine/:** composition root, infrastructure adapters, routes, worker and database integration.

Do not put authoritative accounting logic in corex-portfolio, corex-broker-contract, a broker driver, the frontend, or a global event listener with hidden side effects.

## 3. Identity and isolation model

Keep identities separate:
- user_id: owner/principal.
- trading_account_id: LIVE or PAPER trading account identity.
- ledger_book_id: financial book within an account and mode.
- ledger_account_id: individual accounting account (cash, asset inventory, fees, clearing, equity, etc.).
- journal_id / journal_line_id: posted accounting records.
- execution_id / source event identity: upstream economic event identity.
- backtest_run_id: isolated simulated book scope for BACKTEST.

Every journal carries explicit book/account scope and mode. LIVE, PAPER and each BACKTEST run are isolated. A BACKTEST result can be compared with a PAPER/LIVE account but cannot post into it.

For LIVE, broker account identity and CoreX trading-account identity must be linked through an explicit mapping; never infer ownership from a symbol, user alone or whichever connection is globally active.

## 4. Journal and posting model

Use a journal header plus one-or-more journal lines, not a fixed two-column trade row.

Conceptual header fields include journal_id, ledger_book_id, trading_account_id and mode; event_type, status and idempotency_key; source_system, source_event_id, order_id, execution_id and applicable causal references; event_time, received_at, posted_at and created_at; reversal/adjustment reference; schema_version and trace/correlation identifiers.

Conceptual journal-line fields include journal_line_id, journal_id, ledger_account_id, asset_id or explicit currency_code/instrument denomination, direction (DEBIT/CREDIT), positive amount, and optional quantity, unit price, fee category, tax category and valuation/conversion metadata.

A posted journal is immutable. Corrections, cancellations and broker busts create new reversal or adjustment journals linked to the original; they never update or delete posted history. Drafts, if supported, must be isolated from posted balances and have strict transitions.

A posting is atomic: all lines, idempotency record and any transactional outbox record commit or roll back together. Reject unbalanced or invalid journals before posting. Database constraints and transaction boundaries reinforce domain validation.

For multi-currency books, do not add unlike currencies and call the result balanced. Enforce balancing per denomination and use explicit FX clearing/translation legs and recorded conversion rates for cross-currency economic events. Define the book's functional/reporting currency and retain original transaction currencies.

## 5. Precision and asset denomination

Never use JavaScript Number, SQL FLOAT or DOUBLE as authoritative accounting arithmetic.

- Persist exact values with PostgreSQL NUMERIC (candidate wide precision such as NUMERIC(38,18), subject to asset-specific precision/range analysis).
- Use decimal-safe application arithmetic. Decimal strings cross API, event and persistence boundaries; do not silently coerce to binary floating point.
- Define precision, scale, rounding mode and rounding point by asset, currency, instrument and operation.
- Distinguish price, quantity, notional, fee, cash amount, FX rate, margin and PnL units.
- Every amount is paired with an explicit ISO currency code or internal asset/instrument ID. A symbol string alone is not a sufficient denomination contract.

No rounding is allowed merely for display convenience in the accounting core. Display formatting is downstream.

## 6. Idempotency, timestamps and lineage

Every economic source event must have a stable idempotency identity. Prefer venue/broker execution or fill IDs; for sources without one, define a deterministic source-specific identity from immutable source fields. Never generate the only deduplication key from Date.now() or a random UUID at ingestion.

Enforce uniqueness in PostgreSQL at the correct scope (book/account + source system + source event identity or equivalent). Duplicate delivery/replay returns the original posting outcome, not a second journal.

Track distinct timestamps:
- event_time: when the economic event occurred according to its source.
- received_at: when CoreX received it.
- posted_at / created_at: when CoreX committed the accounting record.

Preserve source references to order, execution/fill, settlement, fee, funding, dividend, corporate action, correction and reconciliation event as applicable. Store source connection/provider identity and immutable non-secret settings/version references when relevant; never store credentials in journal payloads, events, reports or logs.

Paper and backtest events identify their simulator/run source and timestamp semantics; do not mislabel local simulation time as an exchange timestamp.

## 7. Trading semantics: fees, settlement, lots

Record commissions, exchange fees, clearing fees, rebates, taxes, funding, swaps/rollover, dividends and withholding as separately classified economic lines or linked journal events. Do not bury all costs in a net fill price. Preserve gross execution price/notional and each cost component.

Separate trade/event date (economic exposure and trade accounting date) from settlement date (expected/actual cash or asset delivery date), and distinguish settled, unsettled, reserved and available balances.

Settlement calendars, cycles, holidays, cut-offs and settlement behavior are instrument/venue/provider-specific. Do not hard-code T+1 or T+2 globally. Support assets/venues where settlement is immediate, deferred or not applicable.

Track position lots with quantity, acquisition time, unit cost, allocated fees and remaining quantity. Support FIFO, LIFO and specific identification as configured/allowed. Realized PnL, remaining basis and unrealized PnL must be reproducible from lot movements. Tax treatment and tax reporting are jurisdiction-specific and are not implied by implementing lot methods.

Partial closes, reversals, short positions, derivatives/financing and corporate actions need explicit, tested semantics before being claimed as supported.

## 8. Real-time valuation, multi-currency and margin

Valuation is a distinct, time-stamped projection over journal-backed cash/positions and price/FX observations.

Every valuation retains price/FX rate, source/provider or broker, instrument, timestamp and quality/status; conversion path and rate for reporting-currency values; valuation timestamp and stale/missing-price status; and margin model/version with relevant instrument/account parameters.

Calculate and expose at least:
- Cash by currency: settled, unsettled, reserved and available.
- Position quantity and market value by instrument.
- Realized and unrealized PnL with denomination.
- Gross/net exposure and currency exposure.
- Margin used, free margin and margin requirement.
- Equity/net liquidation value and valuation freshness.

Never silently substitute zero for missing prices or FX rates. Stale/unavailable valuations are explicitly marked and policy-controlled. Broker-reported equity/margin is a reconciliation observation for LIVE, not an overwrite of the locally reconstructed book.

FX, Crypto and Equities require asset-specific valuation and contract metadata. Crypto spot versus derivatives, equity corporate actions and FX conversion/rollover are distinct behaviors; support claims follow tests, not generic schemas.

## 9. Concurrency, state machine and recovery

Posting must be safe under concurrent fills/events for the same account/book.

Use database transactions with an explicit deterministic serialization strategy: e.g. account/book row lock, optimistic row_version with compare-and-swap, serializable transaction where justified, or a single ordered partition per book. Choose and benchmark one strategy; do not rely on process-local mutexes for cross-process correctness.

Enforce valid lifecycle transitions. A suggested journal lifecycle is DRAFT -> POSTED, with corrections represented by new REVERSAL/ADJUSTMENT journals. Settlement state belongs to settlement records/obligations and must not mutate the posted journal. A reversal never erases the original entry.

Projection updates and outbox publication must be transactionally recoverable. Rebuild projections from immutable postings and verify totals after restart. Define retry behavior for deadlocks, serialization failures and broker event replay.

## 10. Persistence and integration contracts

Infrastructure adapters own SQL schema/migrations and PostgreSQL transactions. Expected persistence concepts (final table names subject to A0 discovery): journal headers and lines; idempotency/source-event registry or equivalent unique constraints; ledger account and book definitions; position lots and lot movements; settlement obligations/events; valuation observations/snapshots; rebuildable balance/position projections with version/watermark; reconciliation runs and discrepancy records; transactional outbox/inbox where required.

Execution integration:
- Normalize broker fills and economic events into versioned accounting commands.
- Acknowledge execution separately from successful accounting posting; failures are observable and recoverable.
- Do not let a fire-and-forget event listener silently lose financial postings.
- Preserve raw source evidence and make ingestion retryable.

PAPER integration:
- Paper driver emits the same economic-event contract with paper source identity.
- Paper balance/position behavior must not maintain a competing hidden financial truth alongside the journal.

BACKTEST integration:
- Backtest adapter uses the same domain posting and valuation rules with deterministic inputs.
- Each run has an isolated book; reports derive from its accounting output.
- Backtest must not post simulated fills through a LIVE/PAPER account listener or write to an account book.

Portfolio/reporting integration:
- corex-portfolio consumes accounting projections/report contracts. It must not become a second ledger or independently recompute authoritative cost basis with floating-point logic.

## 11. Migration and compatibility rules

A0 repository discovery maps current local schema, all fill-producing paths, account ownership, balance/position authority, database transaction boundaries, dependencies and local unpublished changes before migrations or integration changes.

Do not rename/drop existing orders, fills, position or account tables before consumers and data are mapped. Do not backfill ambiguous historical account ownership by guess. Do not treat historical rows with null account IDs as belonging to a chosen account. Do not reuse current time-based fill IDs as idempotency keys. Do not perform a big-bang cutover or run two authoritative posting paths. Do not apply migrations or modify live database data as part of architecture documentation. Do not change the frontend to define or constrain accounting/server contracts.

Use an additive strangler migration. Preserve raw execution history, reconcile legacy fills to new journal postings, and prove no duplicates or missing economic events before promoting the journal as source of truth. Keep legacy history read-only/compatibility paths until verified cutover gates pass.

## 12. Acceptance gates

The accounting engine is not production-ready until tested against real adapters and PostgreSQL:

1. Replay one execution 100 times: exactly one posting; same posting identity returned.
2. Concurrently post distinct and duplicate fills for one account: no lost update, double credit or imbalance.
3. Every posted journal balances under denomination-aware rules; partial writes are impossible.
4. Reverse a posted execution: original remains unchanged and net accounting effect is correctly reversed.
5. Reconstruct balances and positions from journals after process restart.
6. Preserve exact decimal values across database, application, API and report boundaries.
7. Verify FX conversion, quote/base denomination, pip/contract metadata and rollover accounting.
8. Verify crypto asset precision, spot/derivative distinction, fees and partial lot closures.
9. Verify equity lots, dividends, withholding, splits/corporate actions and settlement dates.
10. Verify settled/unsettled/reserved/available cash and margin calculations.
11. Missing/stale prices and FX rates produce explicit valuation status, never fabricated zero values.
12. Reconcile LIVE book against broker positions, cash, equity and fills with explainable discrepancies.
13. Run identical BACKTEST inputs twice and obtain identical journals, lots, balances and metrics.
14. Verify PAPER and BACKTEST cannot mutate another account/mode's ledger book.
15. Inject persistence failure between source ingestion, posting, projection and event publication; prove retry/recovery is lossless.

## 13. Delivery sequence

- **A0 — Discovery and contract inventory:** inspect current local checkout, migrations (including unpublished 032–035 and later), account/order/fill/position/balance models, every fill producer, persistence transactions, decimal dependencies, events and tests. Produce an evidence-backed inventory and compatibility map. No migrations or source changes in A0.
- **A1 — Domain contract:** define asset/currency/instrument metadata, book identities, journal commands/events, debit/credit semantics, idempotency, lifecycle and exact arithmetic.
- **A2 — Pure accounting core:** implement deterministic validation, posting rules, reversals, lot rules and valuation contracts with unit/golden/property tests.
- **A3 — PostgreSQL adapter:** additive migrations, atomic posting, unique idempotency constraints, concurrency strategy, outbox/inbox and rebuildable projections.
- **A4 — LIVE/PAPER adapters:** wire each execution source explicitly; test retry, replay, failure recovery and broker reconciliation.
- **A5 — Lots/settlement:** implement lot methods, fees/taxes, settlement calendars and cash classifications.
- **A6 — Real-time valuation/margin:** implement multi-currency PnL, exposure, margin and valuation freshness.
- **A7 — BACKTEST adapter:** integrate same domain core with run-scoped books and deterministic reports after BT-2 gates permit.
- **A8 — Reconciliation and cutover:** compare old history/balances and broker observations; promote only after explicit acceptance.

## 14. Decisions deliberately left open for A0/A1

These are engineering discoveries, not permission to invent assumptions:
- Functional/reporting currency per book and whether multiple reporting currencies are supported simultaneously.
- Asset-specific precision/range and rounding policy.
- Instrument master ownership and canonical instrument identity across FX, crypto and equity providers.
- LIVE broker capability differences, source execution IDs and correction/bust semantics.
- Per-venue settlement calendars and unsupported settlement behaviors.
- Margin models by asset class and broker, including leverage and liquidation semantics.
- Whether tax-lot selection is account-configurable and jurisdictional tax reporting scope.
- Exact SQL table names, partitioning, locking/serialization strategy and outbox topology.

Record new decisions in plans/decisions.md and update this contract rather than silently changing the architecture.

## 15. Plugin, connection and bridge boundary (owner-approved 2026-12-13)

CoreX uses a centralized integration model. Installing an integration and configuring a connection are different responsibilities:

- **Plugin Manager:** install/uninstall, version, compatibility, capability manifest and plugin health lifecycle. A plugin describes which contracts it implements; it does not own user financial data.
- **Connection Manager:** create/edit/enable/disable/delete connection instances; securely store credentials and API keys; configure REST/WebSocket/local-bridge URLs; map an external broker account to a CoreX trading account; retain configuration versions and connection health.
- **Runtime binding:** a runtime pins the exact account, connection instance, plugin version and settings version it is using. It must not resolve credentials or a globally active provider at order time.
- **Integration contract:** plugins and local bridges receive a narrow, versioned set of CoreX capabilities (for example order submission, execution-report ingestion, account/position observations, connection health and supported commands). Input and output schemas are explicit, validated and capability-gated.
- **Accounting boundary:** plugins, drivers and bridges submit normalized economic events to the central accounting ingestion service. They may return raw broker observations for reconciliation, but cannot post journals, mutate projections or become an alternative source of CoreX balances.
- **Socket_X:** provides command/session transport and identity routing. It calls the central execution authority; execution results return through the same normalized fill ingestion contract.
- **Local terminal bridge:** an MT5/MQL script configured with a CoreX URL is an adapter instance of the same integration model, not a special MT5 accounting implementation. The same principle applies to OANDA REST/streaming adapters and other broker/provider integrations.

This keeps plugin discovery, connection configuration, execution authority and accounting authority separate but composable. A new broker should require a plugin/connection adapter implementing the existing contracts, not a new financial ledger or mode-specific accounting branch.
