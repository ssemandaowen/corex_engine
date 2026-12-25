# PAPER-01 — PAPER leveraged-accounting vertical slice

- **Status:** IMPLEMENTATION VERIFIED — backend scope complete; 102 suites / 1,092 tests pass (the unrelated Vite-dependent multipart test is excluded); PR review/merge in progress. Google AI Studio UI handoff remains separate.
- **Owner:** ChatGPT (implementation/review/approval delegated by Owen on 2026-12-24)
- **Started:** 2026-12-24; implementation resumed 2026-12-25
- **Planning branch:** `paper01/acceptance-plan-20261224` (PR #92 merged)
- **Implementation branch:** `paper01/leveraged-accounting-20261224`
- **Baseline:** `main` after PR #94 merge, `6c41cca2066af668ca5a7f52ebc797c761cec16a`
**Planning PR:** #92, merged 2026-12-24 as `c9f184fe193b2b6e0e02a5a46e53789b250e6710`  
**Architecture:** `plans/architecture/CONNECTOR_ACCOUNTING_PAPER_DECISIONS_2026-12-20.md`  
**Gap analysis:** `plans/Audit/CONNECTOR_ACCOUNTING_PAPER_GAP_ANALYSIS_2026-12-20.md`

## Objective

Deliver the first end-to-end PAPER accounting proof using CoreX's existing accounting authority and a simulated venue. CoreX Accounting is authoritative for PAPER balance, equity, positions, P&L and margin. The engine coordinates runtime, inbox, persistence, APIs and diagnostics; it must not create a competing settlement ledger.

## Approved scope

Follow owner-approved architecture decisions D1–D7 and the G1–G12 evidence gap analysis. The vertical slice covers:

1. Deposit and withdrawal operations for PAPER accounts, recorded as auditable cash-movement journals.
2. Funded-capital / valid-allocation start gating, independent of whether a live mark is currently available. Valuation and margin remain separate risk gates.
3. Leveraged settlement: long/short, partial/full close, reversal, fees, realized P&L, account-currency FX conversion, NETTING/HEDGING modes and instrument-aware margin.
4. Durable lot IDs, open timestamps, entry price, cost basis, remaining quantity and close allocations.
5. Restart recovery with open positions, usable equity only when valuation is complete and fresh, and fail-closed behavior for stale/missing price or FX observations.
6. Durable inbox receipt before posting, idempotent replay, deterministic PAPER ordering, bounded retries, dead-letter state and controlled replay.
7. Tenant-safe ordinary-user runtime visibility plus a separate admin-only cross-tenant runtime inventory.
8. Structured boot-restoration logs with runtime ID, owner user ID, account ID, mode, outcome and reason code; no secrets.
9. Backend-owned schema-driven settings with strict server validation; the authoritative Google AI Studio frontend consumes the schema rather than duplicating it.
10. WebSocket heartbeat/pong, monotonic sequence or resumable cursor, last-event timestamp, structured close/drop reasons and reconnect snapshot diagnostics.
11. Accounting invariants: per-currency journal balancing, exact decimal arithmetic, immutable journals, deterministic projection rebuild, one settlement authority and no negative cash caused by leveraged notional posting.

## Explicit non-goals

- No LIVE order execution, broker credential use or broker cutover.
- No change to the global ExecutionAuthority or RuntimeRegistry ownership model.
- No deletion, conversion or rewrite of migration 042 until its ledger state, readers/writers, backfill and rollback are separately verified and approved.
- No adoption of Graphile Worker or another queue without a separate evidence-based decision.
- No strategy sandbox implementation, broad connector rewrite, folder reorganization or unrelated frontend redesign.
- No direct editing of Google AI Studio from this backend task; record backend contracts for the authoritative frontend handoff.

## Implementation sequence

1. Reconcile current code against G1–G12 and map existing A4/A5/A6 accounting work; distinguish committed baseline from dirty local changes.
2. Replace spot-style settlement semantics in `packages/corex-accounting/src/settlement.js` with the approved leveraged contract; remove adapter-owned posting only after mapping its behavior. Preserve journal immutability, idempotency and projection-rebuild invariants.
3. Make PAPER start eligibility depend on funded balance / valid allocation, not current mark-to-market equity. Keep valuation and margin gates separate.
4. Persist lot identity and valuation evidence so restart reconstructs open positions and only exposes usable equity when marks/FX are fresh.
5. Verify inbox ordering, idempotency, retries, dead-letter and replay for deterministic PAPER fills.
6. Complete admin/tenant visibility, boot-owner logs, schema-driven settings contract and WebSocket diagnostics.
7. Integrate the authoritative Google AI Studio frontend only after backend contracts are frozen and documented.

## Acceptance and verification

Each of the 11 numbered requirements above must have focused automated coverage. Persistence/restart and tenant isolation must be exercised against the real CoreX database and actual server wiring, not a demo database, mock-only integration or separately named substitute database.

Before any database test:
- Create a full backup of the real CoreX database and confirm it is readable with `pg_restore --list`.
- Inspect every test suite's setup/teardown and SQL to identify `DELETE`, `TRUNCATE`, table drops or broad cleanup before running it.
- Create test users/accounts with unmistakable test labels.
- Change or delete only rows created by this task; never mutate existing user/account/trading data.
- Never drop or truncate existing tables/data.
- Use pure unit tests for pure domain logic; they do not replace the required real-database integration verification.

## Pre-work database backup — verified 2026-12-24

The actual configured CoreX database is now reachable. Identity was confirmed by SELECT: database `corex_engine`, PostgreSQL `18.1`, server `::1:5432`, DB user `postgres`.

A custom-format backup was created before any SQL query:

`C:\Users\SBUM\Desktop\corex-db-backups\2026-12-24\corex_engine-pre-PAPER01-20261224.dump`

- `pg_dump -Fc`: exit code 0.
- File size: 1,850,024 bytes.
- `pg_restore --list`: exit code 0; backup is readable.

The only database queries run so far are the SELECT-only BT-0b triage queries documented in `plans/Audit/BT-0b-reconstructed-2026-12-24.md`. No rows were changed or deleted. The database prerequisite is no longer blocking PAPER-01.

Before any test suite runs, inspect its setup/teardown and SQL for broad DELETE/TRUNCATE/DROP behavior. Only task-created test rows may be changed or deleted. Do not use a demo/separate database.

## Implementation closeout — 2026-12-25

- Owner / agent: Owen-delegated ChatGPT reviewer/finisher. No approval pause was used.
- Implementation worktree: `C:\Users\SBUM\Desktop\corex-paper01-20261224`.
- Branch: `paper01/leveraged-accounting-20261224`, based on `6c41cca2066af668ca5a7f52ebc797c761cec16a` (main after PR #94).
- Real database backup before migration work: `C:\Users\SBUM\Desktop\corex-db-backups\2026-12-25\corex_engine-pre-PAPER01-046-resume-20261225.dump`; `pg_dump -Fc` exit 0; `pg_restore --list` exit 0; 1,865,703 bytes.
- Migration history restored into this branch: source migrations 032–044 are present; migration 042 is preserved unchanged; the duplicate 045 installation migration was not retained; migration 046 adds runtime connection pins. Migration 046 was applied transactionally only after the verified backup. The broad `db:migrate` legacy-import path was not run.
- Runtime implementation: PAPER start requires funded accounting capital plus an account-owned data connection ID and positive immutable settings version; no provider fallback is allowed. Recovery preserves the pinned initial allocation; runtime rows persist account/data/execution connection IDs and immutable settings versions plus risk snapshot; restore skips rows missing data/risk/allocation pins (and optional execution-settings pins); persistence failure terminates the just-started runtime rather than leaving an untracked process.
- Accounting implementation: `packages/corex-accounting` owns journal, cash movements, fills, lots, realized/unrealized P&L, margin and snapshots. `CoreXPaperDriver` no longer maintains an independent cash/position ledger; fills and margin decisions are delegated to the accounting adapter. Cash-movement idempotency reuses the original journal event time.
- Connector implementation: versioned, encrypted settings; public responses mask credentials; Twelve Data uses a dedicated provider instance per runtime and runtime-scoped tick source IDs. Retired per-user WebSocket/REST flags from migration 034 are not reintroduced.
- Risk implementation: the account's pinned `maxDrawdownPct` is carried into the PAPER broker and blocks new entries at the threshold; the engine's early risk gate uses the same runtime-pinned value.
- Recovery/diagnostics: owner-attributed structured restore outcomes; tenant-scoped runtime visibility; admin-only inventory; monotonic WebSocket sequence and disconnect/drop diagnostics.
- LIVE remains disabled. No broker execution or real-money order was enabled. The durable accounting inbox has bounded retries and dead-letter handling; Graphile Worker was not introduced.
- Database integration used only `paper01_it_user_20261224` / `cx_pap_paper01_it_20261224`. The account was archived and the test user deactivated; immutable journal history was retained. The post-restart snapshot was initially FRESH; after the configured valuation age elapsed, the later read correctly returned STALE while retaining the open position and cash-movement history. Tenant isolation returned true. Replaying an idempotency key with a different payload was rejected as `ACCOUNTING_EXECUTION_EVENT_CONFLICT`, with no duplicate journal posting.
- Backend settings responses now take balance/equity only from Accounting, return null when no accounting snapshot exists, and reject attempts to patch balance/cash/initialCash/equity/margin fields. Google AI Studio was not edited; the backend schema and API contracts are ready for a separate frontend handoff.
- Final automated verification: see `plans/Audit/PAPER-01-implementation-2026-12-25.md` for exact focused/full test counts and the one environment-dependent test excluded because Vite is not installed in the worktree dependency tree.
- Remaining handoff: wire the authoritative Google AI Studio settings/runtime UI to the frozen backend schema and diagnostics endpoints. This is outside the backend PAPER-01 scope and does not enable LIVE execution.
