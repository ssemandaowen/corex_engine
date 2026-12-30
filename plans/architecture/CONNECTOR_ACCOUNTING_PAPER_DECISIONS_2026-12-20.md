# CoreX Connector, Accounting and PAPER-First Architecture Decisions
**Decision date:** 2026-12-20  
**Owner / approval:** Owen Ssemanda  
**Status:** Owner-approved architecture direction; implementation not yet authorized by this record  
**Scope:** Connector model, financial authority, settlement semantics, PAPER-first delivery and strategy trust boundary

## Decisions

### D1 — Server-installed connector plugins
Connector packages are installed and versioned at the CoreX server level by an administrator or deployment operator. Users do not install plugins into their personal account. Users create and own configured **connections** to available server-installed connectors. A trading account explicitly references its selected connection(s).

The plugin catalogue, installation lifecycle and capabilities are server-owned. Credentials and connection settings remain user/account scoped and use CoreX's existing secrets/settings services.

**Migration 042:** 042_user_plugin_installations exists and the latest boot log was reported by the owner as showing it applied. Treat its user-scoped installation records as transitional compatibility/history, not the target model. Do not drop or rewrite the table until the database migration ledger, all runtime readers/writers, backfill semantics and rollback path have been inspected. No migration or database action is authorized by this decision.

### D2 — Capability-specific ports
Replace connector-name and monolithic-venue coupling with small capability ports. Initial ports:
- MarketData
- OrderExecution
- AccountReader
- DealHistory

A connector implements only the capabilities it actually supports. Runtime composition resolves a capability from a pinned connection and manifest. Data source and execution venue are selected independently per runtime. No silent fallback is allowed.

BrokerContract, BaseBroker and RuntimeBrokerFactory may remain as compatibility/composition surfaces during migration, but they are not the long-term domain abstraction. Do not create another broker registry or execution authority.

### D3 — Financial authority by mode
- **PAPER:** CoreX Accounting is authoritative for balance, equity, positions, P&L and margin.
- **BACKTEST:** CoreX Accounting is authoritative for the isolated run book.
- **LIVE:** the broker is authoritative for custody balance and broker-reported margin; CoreX maintains an auditable shadow ledger and valuation. Differences are persisted as reconciliation breaks, never silently overwritten. Critical unresolved breaks block risk-increasing execution.

All orders still pass through the single CoreX ExecutionAuthority. Connectors and venues never post ledger entries directly.

### D4 — One semantic settlement authority
packages/corex-accounting/src/settlement.js survives as the domain settlement implementation, but requires a semantic rewrite before production integration. The current spot-style BUY/SELL behavior is not accepted as the leveraged trading model.

The execution adapter's independent journal-line/posting algorithm must be removed after its behavior is mapped and migrated into the package. The adapter remains an orchestration/persistence boundary only.

Required semantics:
- Broker-style balance: deposits + withdrawals + realized P&L - fees/charges.
- Equity: balance + unrealized P&L, with valuation completeness/freshness enforced.
- Longs, shorts, partial closes, full closes, reversals/flips.
- NETTING and HEDGING account position modes.
- Durable lot IDs, open timestamps, exact cost basis and close allocations.
- Account-currency conversion for realized P&L and fees, with source FX evidence/rates recorded.
- Instrument/venue-aware margin rules; notional divided by leverage is not a universal margin model.
- Decimal-safe financial arithmetic.

Before changing the implementation, inspect existing settlement.js, lots.js and adapter tests. Explicitly identify tests that assert old spot semantics and replace them with contract tests; do not preserve incorrect behavior merely to keep old tests green. Preserve valid idempotency, journal immutability and projection-rebuild invariants.

### D5 — Durable inbox and broker ordering
The accounting inbox remains the immutable financial-event record. A job runner may execute inbox work but does not replace the inbox or settlement authority.

PAPER fills are processed in CoreX-generated deterministic order. Before any broker execution is enabled, define a late-arrival-safe LIVE ordering/recovery contract using broker sequence/cursor evidence and event-time plus stable deal-ID ordering. Arrival-order claiming is insufficient.

Retries must be bounded, observable and replayable. Add dead-letter state, reason, attempt history and controlled replay. Scheduled reconciliation uses DealHistory and the durable broker cursor to recover missing fills through the same inbox and settlement path.

Graphile Worker is an adoption candidate for execution/scheduling only. Evaluate queue-per-book ordering, retry behavior, failure retention and operational visibility against CoreX's exact needs before adoption.

### D6 — Trust boundaries and strategy isolation
Server-installed connectors are trusted deployment code, but still receive scoped credentials/capabilities and must not own accounts or accounting.

User-authored strategies are untrusted. node:vm, vm2 and an in-process worker pool are not security boundaries. The baseline isolation target is a separate restricted process/container with no network, read-only filesystem, non-root identity, seccomp/capability restrictions and CPU/memory/process limits. gVisor is an optional hardened OCI runtime, not a prerequisite for all self-hosters. Strategy communication is limited to versioned IPC for intents, logs, marks and lifecycle messages.

### D7 — PAPER vertical slice is the first accounting proof
The first implementation slice is PAPER end-to-end:
data connector -> PAPER runtime -> simulated venue -> normalized fill -> durable inbox -> settlement -> journal/projection -> account snapshot -> schema-driven UI.

It must include:
- Deposit and withdrawal operations for PAPER accounts, recorded as auditable cash-movement journals.
- Runtime start gating based on funded capital / valid allocation, not on a live market valuation being present. Valuation and margin checks remain separate risk gates.
- Restart recovery with an open position, preserving lot identity, entry time, usable equity and valuation freshness behavior.
- Admin visibility into runtimes owned by other users, without weakening tenant isolation for ordinary users.
- Boot-restored runtime logs containing the runtime owner identity and restoration outcome.
- Schema-driven settings UI rendered from backend-owned schemas; clients submit values only.
- WebSocket heartbeats/sequence state and explicit close/drop reason codes surfaced to diagnostics, including reconnect snapshot behavior.

Acceptance requires tests for each item above, including persistence/restart cases where relevant. The PAPER slice does not authorize broker LIVE execution.

## Adoption decisions
- **Graphile Worker:** candidate executor/scheduler only; inbox remains authoritative.
- **Testcontainers:** preferred disposable PostgreSQL test harness once Docker and a compatible Node runtime are available. For the immediate MIG-01 unblock, prefer a separately created local corex_test database and restricted test role on the existing local PostgreSQL instance if it can be safely provisioned. Never use production data or paste credentials into chat.
- **Better Auth:** defer; no auth replacement without a separate migration assessment.
- **node-pg-migrate:** defer; retain and verify the custom migration runner before considering replacement.
- **Zod/Ajv + react-jsonschema-form:** evaluate against existing settings registry and frontend stack before adopting; server owns schema validation.
- **knip/madge:** use as analysis tools only; deletion requires caller/reachability evidence.
- **lightweight-charts markers, pino/prom-client/OpenTelemetry, ws:** evaluate individually; none replaces CoreX's typed mark, diagnostic or accounting contracts.
- **ccxt:** only consider for exchange-specific connector implementations, not as a universal broker abstraction.

## Delivery order and gates
1. Record this decision and update the roadmap.
2. Produce a short evidence-based gap analysis mapping current code, tests, migrations and UI contracts to D1–D7. No implementation changes during that analysis.
3. Start the PAPER slice only after the gap report is reviewed, existing active-workstream capacity is checked against roadmap rules, and its acceptance tests are attached to the task.
4. Complete PAPER end-to-end before broker execution and LIVE-ordering implementation.
5. Keep LIVE disabled until broker reconciliation, acknowledgement recovery, critical-break gating, kill switch and approved strategy isolation are demonstrated.

**Non-authorization:** This decision does not authorize dropping migration 042, applying migrations, database writes, package installation, broad refactors, LIVE enablement, or deleting legacy code.