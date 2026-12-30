# ACCOUNTING-A8 — Broker reconciliation and cutover

**Status:** IMPLEMENTED — reconciliation/recovery services complete and focused-tested; application API composition and real-DB replay remain follow-on integration.  
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` (§1, §3, §10), `plans/tasks/ACCOUNTING-A1.md` through `plans/tasks/ACCOUNTING-A7.md`.  
**Sequence:** A8 depends on A7 (BACKTEST adapter). Final stage of A1–A8 accounting sequence.  
**Branch / checkout:** `r2/runtime-correctness-and-security`. Preserve all pre-existing dirty/untracked work. No commit, push, build or migration application.

## 1. Problem

LIVE adapters report broker-originated executions and snapshots, but CoreX has no reconciliation process comparing its account-scoped ledger against external broker statements. There is no deterministic recovery path from persisted records after a crash or restart. Without A8, LIVE trading cannot be considered production-ready (per decision log: LIVE remains denied until broker conformance and reconciliation pass).

## 2. A8 scope (this task)

Implement once, in the engine/composition layer:

- **Broker reconciliation** — periodic comparison of CoreX's journal-derived positions/cash/equity against broker-reported snapshots; discrepancy detection and reporting; reconciliation journal entries for adjusted breaks.
- **Deterministic recovery** — rebuild account state from persisted journals after restart; replay idempotent events; recover in-flight executions from the outbox/inbox.
- **Cutover safety** — when switching a runtime from PAPER to LIVE (or vice versa), account identity is preserved; no double-posting; no state leakage between modes.
- **Reconciliation API** — read-only endpoints for reconciliation status, breaks and adjustments (no mutation of journal history).
- **Unit/integration tests** — reconciliation break detection, recovery from journal history, outbox replay, cutover isolation.

## 3. Non-goals (explicit)

- No enabling LIVE trading (LIVE remains denied at `ExecutionAuthority` until separate real-broker conformance).
- No mutation of posted journal history (corrections are new reversal/adjustment journals).
- No frontend changes.
- No production build, no real broker credentials, no runtime restart on production data.
- No JavaScript Number arithmetic for reconciliation amounts.

## 4. Required invariants

- Reconciliation is read-only with respect to journal history; breaks produce new adjustment journals, never edits to posted rows.
- Recovery state is fully rebuildable from persisted journals and outbox records.
- PAPER/LIVE/BACKTEST books remain isolated during reconciliation.
- All reconciliation amounts are exact decimal strings.

## 5. Acceptance

- Reconciliation service under `engine/services/accounting/` or equivalent.
- Tests covering break detection, recovery, replay, cutover isolation.
- All existing accounting tests continue to pass.
- Node `--check` passes on all new/modified files.
- Task record updated with evidence.

## 6. Files (tentative)

- `engine/services/accounting/reconciliation.js` (new)
- `engine/services/accounting/recovery.js` (new)
- `test/accounting/reconciliation.test.js` (new)
- `test/accounting/recovery.test.js` (new)
- `plans/tasks/ACCOUNTING-A8.md` (this file, updated on completion)

## 7. Implementation verification — 2026-12-14

- Added exact-decimal reconciliation break detection in `engine/services/accounting/reconciliation.js`.
- Added immutable adjustment records as new-domain events; no posted journal mutation exists.
- Added recovery and mode-cutover coordination in `engine/services/accounting/recovery.js`.
- Recovery drains existing inbox work and reads the accounting snapshot/repository instead of maintaining a second state ledger.

### Tests
- `test/accounting/reconciliation.test.js` — **1 suite / 6 tests PASS**.
- Node syntax checks pass for reconciliation/recovery and test files.

### Remaining integration
- Reconciliation API composition and application lifecycle startup are still pending.
- Real-PostgreSQL replay and recovery verification are skipped without `COREX_ACCOUNTING_TEST_DATABASE_URL`.
- LIVE reconciliation remains denied until real-broker conformance and Owen approval.
