# ACCOUNTING-A5 — Position lots, cost basis, fees and settlement

**Status:** IMPLEMENTED — package domain and settlement core complete; persistence/engine integration acceptance remains governed by A5 evidence and A6 dependencies.  
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` (§1, §2, §4, §5), `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A2.md`, `plans/tasks/ACCOUNTING-A3.md`, `plans/tasks/ACCOUNTING-A4.md`.  
**Sequence:** A5 depends on A4 (PAPER ledger authority). A6 depends on A5.  
**Branch / checkout:** `r2/runtime-correctness-and-security`. Preserve all pre-existing dirty/untracked work. No commit, push, build or migration application.

## 1. Problem

A1–A4 define journal contracts, posting, projections, snapshots and margin gating. A2 explicitly defers lot consumption, cost-basis allocation, fee/tax settlement, realized PnL and valuation snapshots to A5/A6. Without A5, the accounting snapshot reports `unrealizedPnl: null` and `entryPrice: null` (§40 comment in `accountSnapshot.js`). No persistent lot movement exists, so cost basis and realized PnL cannot be computed.

## 2. A5 scope (this task)

Implement once, inside `packages/corex-accounting`:

- **Lot contract** — deterministic lot identity, quantity, cost basis, open/closed state, FIFO/LIFO/specific-lot ordering contract (contract only; A6 selects the lot-picking policy).
- **Lot consumption** — on a fill, match against open lots by the selected policy; create new lots for opening quantities, reduce/close lots for reducing quantities; track remaining quantity per lot.
- **Cost basis** — weighted-average or FIFO cost per lot; basis updates on opening/reducing; basis preserved on partial closes.
- **Fee/tax settlement** — fee category and tax category on journal lines; fee allocation to lots or to a fees expense account; commission and fee precision by asset/currency.
- **Realized PnL** — computed when a lot is fully or partially closed: `realizedPnL = (exitPrice − lotCostBasis) × closedQuantity − allocatedFees`; denomination-converted to functional/reporting currency with recorded FX rate.
- **Journal integration** — lot-consuming postings emit journal lines with `lot_id`, `quantity`, `unit_price`, `fee_category`, `tax_category`; lot state is derived from journals (rebuildable), not a separate mutable ledger.
- **Unit tests** — replay, lot creation/reduction/closure, FIFO ordering, cost-basis updates, fee allocation, realized PnL computation, multi-denomination conversion, immutable lot history.

## 3. Non-goals (explicit)

- No valuation snapshot, unrealized PnL, exposure or margin (A6).
- No BACKTEST posting (A7).
- No broker reconciliation (A8).
- No HTTP routes, services, workers or engine composition.
- No frontend changes. Funds & Risk placeholder remains.
- No production build, no database writes, no runtime restart.
- No JavaScript Number arithmetic for money, quantity, price, rate, fee, margin or PnL — all decimal-safe.

## 4. Required invariants

- Lot state is derived from posted journals; it is rebuildable after restart.
- A lot's cost basis and remaining quantity are exact decimal strings.
- Realized PnL is computed only on lot closure/reduction; no unrealized PnL in A5.
- Fees are denominated and paired with an explicit currency or asset id.
- Idempotency: re-delivery of the same source fill does not double-consume lots.
- Backward compatible: A4 snapshot fields (`unrealizedPnl: null`, `entryPrice: null`) remain until A6 populates them.

## 5. Acceptance

- `packages/corex-accounting/test/` gains new suites for lots, cost basis, fees, realized PnL.
- All existing accounting package tests continue to pass.
- Node `--check` passes on all new/modified files.
- Task record updated with evidence (test counts, file locations).
- No competing lot/cost-basis implementation exists outside `corex-accounting` (per §18 one-authoritative-implementation rule).

## 6. Files (tentative)

- `packages/corex-accounting/src/lots.js` (extend existing)
- `packages/corex-accounting/src/settlement.js` (new)
- `packages/corex-accounting/test/lots.test.js` (new)
- `packages/corex-accounting/test/settlement.test.js` (new)
- `plans/tasks/ACCOUNTING-A5.md` (this file, updated on completion)

## 7. Implementation status and verification — 2026-12-14

**Implemented in the working tree:**
- `src/lots.js` now owns lot reduction, FIFO/LIFO/SPECIFIC matching and journal-derived lot reconstruction.
- `src/settlement.js` now owns exact realized-PnL calculation, direct/inverse FX conversion, fee allocation and BUY/SELL trade settlement line generation.
- `src/journal.js` carries `lotId`, `feeCategory`, `taxCategory`, quantity and unit price on normalized journal lines.
- `index.js` exports the lot, settlement and account-snapshot surfaces through the accounting package public API.

**Verification:**
- Focused A5 suites: `test/lots.test.js` + `test/settlement.test.js` — **2 suites / 63 tests PASS**.
- Full accounting package: **10 suites / 153 tests PASS**.
- Syntax: `node --check` passed separately for `src/lots.js`, `src/settlement.js`, `test/lots.test.js` and `test/settlement.test.js`.
- No JavaScript `Number` arithmetic was introduced in the reviewed lot/settlement paths; calculations use the package decimal implementation.

**Implementation limitations:**
- A5 is a pure package implementation. PostgreSQL persistence for persistent lot movements and lot-derived replay is not added here; engine composition remains outside A5 scope.
- No migration was applied, no accounting row was written, no runtime was restarted and no broker/LIVE action was performed.
- A4/A5 production acceptance still requires the stated external credentials/reconciliation gates and real-PostgreSQL re-verification where applicable.

### Handoff — 2026-12-14
Owner / agent: OpenCode
Status: IMPLEMENTED / package verification complete
Branch: `r2/runtime-correctness-and-security`
Last verified commit: unchanged by this work; files remain uncommitted
Files changed: `packages/corex-accounting/src/lots.js`, `src/settlement.js`, `test/lots.test.js`, `test/settlement.test.js`, `src/journal.js`, `index.js`, `plans/tasks/ACCOUNTING-A5.md`
Completed: lot replay/reduction/matching, settlement/fee/PnL/FX calculations, journal line metadata, focused and full package verification
Commands and test results:
- focused: 2 suites / 63 tests PASS
- full package: 10 suites / 153 tests PASS
- node syntax checks: PASS for all four reviewed A5 files
Unverified items / limitations: persisted lot projection, disposable-PostgreSQL acceptance, engine adapters and external broker verification
Decisions needed: none for the package implementation; persistence integration belongs to the established follow-on scope and requires the normal authorization gates
Blockers: real PostgreSQL URL only if persistence verification is required in this session; no migration authorization present
Exact next action: update roadmap evidence and proceed to the next approved implementation workstream only after confirming scope priority.
May another agent continue? YES — preserve unrelated dirty/untracked work and do not claim A5 persistence or A4/A5 production acceptance beyond package evidence.
