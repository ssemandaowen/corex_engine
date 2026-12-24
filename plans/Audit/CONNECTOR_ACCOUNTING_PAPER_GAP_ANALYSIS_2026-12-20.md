# CoreX Connector / Accounting / PAPER Slice — Evidence Gap Analysis
**Date:** 2026-12-20  
**Decision authority:** Owner-approved architecture D1–D7 in plans/architecture/CONNECTOR_ACCOUNTING_PAPER_DECISIONS_2026-12-20.md  
**Scope:** Static repository review only. No tests were run for this report; no database, browser, runtime or external Google AI Studio verification was performed.

## Executive decision
The architecture direction is coherent, but the current working tree is **not ready to start the PAPER implementation slice without first resolving its accounting boundary and several acceptance gaps**. The highest-risk defect is confirmed: the execution adapter posts its own spot/inventory journal and bypasses the lot-aware domain settlement package.

Recommended survivor: packages/corex-accounting/src/settlement.js, with a leveraged semantic rewrite. Do not merely wire it into the adapter. Existing spot-style tests must be replaced where they assert incorrect leveraged accounting behavior.

## Findings

| ID | Area | Evidence in current tree | Gap / required decision |
|---|---|---|---|
| G1 | Settlement authority | packages/corex-accounting/src/settlement.js::buildTradeSettlement() creates a BUY lot and credits cash for full notional; engine/adapters/accounting/execution/adapter.js::postFill() independently posts base inventory, clearing, quote cash and commission lines. | Confirmed competing posting implementation. Rewrite settlement semantics in the package for leveraged cash/equity, shorts, flips, netting/hedging and margin. Then make adapter orchestration-only. |
| G2 | Old test assumptions | packages/corex-accounting/test/settlement.test.js has BUY-opening tests asserting DEBIT inventory / CREDIT cash for full notional and SELL-reducing FIFO/LIFO/SPECIFIC tests. plans/tasks/ACCOUNTING-A5.md records 10 suites / 153 tests for the earlier pure package implementation. | Existing tests characterize spot-style inventory semantics. Preserve valid lot matching, decimal, FX, fee and determinism tests; replace financial-line assertions that conflict with leveraged balance semantics. No test rerun in this audit. |
| G3 | Deposits / withdrawals | POST /api/accounts/:accountId/funds/deposit, .../withdrawal, movement history and postCashMovement() exist. engine/test/accountCashMovements.test.js covers journal/idempotency and withdrawal constraints; settings controller tests cover PAPER deposit and LIVE denial. | Feature exists at API/domain level. Still verify UI wiring, end-to-end persistence and post-restart history/snapshot. These are manual ledger movements, not external payment processing. |
| G4 | Funded-capital start gate | engine/routes/executionController.js reads accountSnapshot.equity, requires it to be positive, then uses that equity as initialAllocation. Account creation creates an opening balance, and cash movements are separate. | Does not meet the new contract: start gating depends on current equity/valuation, not funded capital. Use authoritative funded balance/allocation for eligibility; keep valuation and margin as separate risk gates. Avoid using a JavaScript Number for financial comparisons. |
| G5 | Restart with open position | Price and FX observations are held in in-process maps in engine/adapters/accounting/execution/adapter.js. getLotsForBook() derives lots from journals, but current adapter fills do not attach lot IDs. recoverAccountingState() reads a snapshot and drains pending inbox work; it does not rebuild/verify the LIVE/PAPER projection or restore price/FX observations. | Not accepted. First integrate lot-aware posting. Then persist or safely rehydrate valuation observations and test restart with an open position, entry time, unrealized P&L, equity freshness and risk behavior. A stale/missing price must fail safe, not fabricate equity. |
| G6 | Admin runtime visibility | GET /api/run/runtimes filters to the authenticated user's userId. engine.getFeedMetrics() maps every RuntimeRegistry entry and includes user/account IDs; GET /api/system/feed/metrics is mounted behind authGuard but has no requireAdmin. | No explicit admin-only all-runtime inventory is established. The feed metrics route may expose cross-tenant runtime metadata to ordinary users. Add a dedicated admin route and scope the ordinary feed response to the requesting user. Do not solve admin visibility by leaking global metrics. |
| G7 | Boot-restored runtime owner logs | strategyLoader._restoreDesiredRuntimeStates() has restore/skip/failure messages with runtime IDs and outcomes, but does not consistently emit a structured userId/owner field for each restored runtime. | Add explicit owner identity and outcome fields to restore logs; do not log credentials or secret settings. Add tests asserting owner attribution for success, skip and failure. |
| G8 | Schema-driven settings | GET /api/settings/engine/schema returns backend-owned engine settings schema; connector routes expose schemas and account settings carry schema/settings versions. | Backend schema foundations exist. Need verify all PAPER runtime/account settings use authoritative schemas, strict validation (additionalProperties: false equivalent), and the Google AI Studio frontend renders them rather than duplicating schema. The Google AI Studio UI is not accessible in this static review. |
| G9 | WebSocket diagnostics | broadcaster.js sends ping heartbeats every 30 seconds, tracks pong liveness, logs close code/reason text, and terminates clients that miss heartbeats or exceed backpressure thresholds. Event envelopes have random event IDs. | Heartbeat exists; explicit structured close/drop reason codes, monotonic sequence/last-event cursor and reconnect state-snapshot contract are not established by reviewed code. Add reason-coded diagnostics and deterministic reconnect snapshot tests. |
| G10 | Plugin ownership / migration 042 | PluginInstallationRepository and migration 042_user_plugin_installations.sql key installation records by user_id + plugin_id; connection routes check whether the authenticated user installed the plugin. | Conflicts with server-installed plugin decision D1. Owner reports boot log showed migration 042 applied, but this review did not query the database. Treat as transitional. Inspect migration ledger, every reader/writer, backfill and rollback before any migration conversion/removal. |
| G11 | Capability ports / runtime resolution | BrokerContract is a broad interface; RuntimeBrokerFactory statically selects PAPER and MetaApi LIVE; RuntimeLifecycle does not resolve/persist execution connection pins (existing CX-AUD-16). | Capability-specific ports and independent pinned data/execution connections are not implemented end-to-end. This is not a blocker for a PAPER-only slice if the simulated venue is explicitly resolved and no broker execution is exposed. |
| G12 | Durable inbox / retries | Accounting inbox persists fills and is separate from the pure settlement package. Existing retry/claim path is polled by the accounting adapter. | Graphile Worker is not installed in the repo. Do not adopt it before testing its queue/retry/failure semantics. PAPER can use deterministic in-order CoreX fills; broker event-time ordering, cursor recovery, dead-letter and scheduled reconciliation remain pre-LIVE gates. |

## PAPER vertical-slice acceptance tests

The following are required before declaring the PAPER slice complete:

1. **Funding:** create a PAPER account, post deposit and withdrawal journals, verify idempotency, balance/equity projections, movement history and restart persistence.
2. **Start gate:** zero/negative/unfunded accounts cannot start; funded accounts can establish the risk allocation even when no live price is currently available. Separate valuation/margin gates still reject unsafe new orders.
3. **Leveraged settlement:** BUY opens a long lot without debiting full notional from balance; SELL closes/partially closes it; short opens, short covers and flips; fees and realized P&L; cross-currency conversion; NETTING/HEDGING behavior.
4. **Lot identity:** every open lot has durable ID, timestamp, entry price, cost basis and remaining quantity; close postings identify the consumed lot(s); restart reconstructs the same result.
5. **Restart valuation:** restart with open positions, rehydrate or safely refresh marks/FX, return usable equity only when valuation is complete and fresh, and preserve fail-closed risk behavior while stale.
6. **Inbox:** durable receipt before posting, idempotent replay, deterministic PAPER order, bounded retries, dead-letter and controlled replay.
7. **Tenant/admin visibility:** ordinary users see only their own runtimes; admins can query all runtimes through a separate guarded route. Tests prove no cross-tenant leakage in ordinary REST and WebSocket feeds.
8. **Boot logs:** each restored runtime logs runtime ID, explicit owner user ID, account ID, mode, restore outcome and reason code.
9. **Settings UI contract:** backend schema endpoint drives the PAPER account/runtime settings UI; client submits values only; unknown fields and invalid values are rejected. Confirm in the authoritative Google AI Studio project.
10. **WebSocket diagnostics:** heartbeat/pong, monotonic sequence or resumable cursor, last-event timestamp, structured close/drop reason codes, reconnect snapshot and UI-visible diagnostic state.
11. **Accounting invariants:** journal balancing per currency, exact decimal arithmetic, journal immutability, deterministic projection rebuild, no competing settlement path and no negative cash caused by leveraged notional posting.

## Sequencing and blockers

1. Architecture decision record and roadmap update — **recorded 2026-12-20**.
2. This evidence gap analysis — **recorded 2026-12-20**.
3. PAPER implementation — **NEXT, not started**. Check roadmap active-workstream capacity and create the task record/acceptance plan before code changes.
4. Before broker execution: settle late-arrival-safe LIVE ordering, durable deal-history cursor, scheduled reconciliation, broker-vs-shadow authority and critical-break gate.
5. Keep LIVE disabled. Strategy isolation remains a separate release gate.

## Verification limitations
- This report is based on static source reads/searches and existing task/test descriptions; no test suite was run.
- No SQL migration was applied, no database was queried or modified, and migration 042's applied state is owner-reported rather than independently verified.
- No frontend browser session or Google AI Studio project was accessed.
- No package was installed and no source implementation was changed by this audit.