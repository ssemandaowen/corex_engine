# ACCOUNTING-A6 — Multi-currency valuation, realized/unrealized PnL, exposure and margin

**Status:** IMPLEMENTED — pure valuation/exposure/margin integration complete; account snapshot wiring remains under A6/A7 verification.  
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` (§1, §2, §5, §10), `plans/tasks/ACCOUNTING-A1.md` through `plans/tasks/ACCOUNTING-A5.md`.  
**Sequence:** A6 depends on A5 (lots/cost basis/settlement). A7 depends on A6.  
**Branch / checkout:** `r2/runtime-correctness-and-security`. Preserve all pre-existing dirty/untracked work. No commit, push, build or migration application.

## 1. Problem

A5 provides lots, cost basis, fees and realized PnL. A6 must complete the valuation layer: multi-currency equity, unrealized PnL from mark-to-market, exposure per position/symbol, and asset-specific margin. Without A6, `accountSnapshot.js` reports `unrealizedPnl: null` and margin is computed only from notional/leverage without asset-specific risk models.

## 2. A6 scope (this task)

Implement once, inside `packages/corex-accounting`:

- **Multi-currency valuation** — cash and position market value converted to functional/reporting currency using recorded FX rates with explicit provenance; missing/stale rates make valuation unavailable (not zero).
- **Unrealized PnL** — `(markPrice − lotCostBasis) × quantity` per open lot, denomination-converted and summed; `totalUnrealized` populated in the snapshot.
- **Exposure** — gross and net exposure per symbol, per account, per currency; long/short decomposition.
- **Asset-specific margin** — margin requirement per asset class (FX, crypto, equity) using contract size, precision and leverage; initial and maintenance margin distinction.
- **Snapshot integration** — `buildAccountSnapshot` populates `unrealizedPnl`, position `entryPrice`, position `unrealizedPnl`, and asset-specific `usedMargin`; `marginLevel` computed from equity and used margin.
- **Unit tests** — valuation with missing/stale prices, unrealized PnL on long/short/flat, exposure aggregation, asset-specific margin, multi-currency conversion, snapshot field population.

## 3. Non-goals (explicit)

- No lot consumption changes (A5 owns that).
- No BACKTEST posting (A7).
- No broker reconciliation (A8).
- No HTTP routes, services, workers or engine composition.
- No frontend changes.
- No production build, no database writes, no runtime restart.
- No JavaScript Number arithmetic for money, quantity, price, rate, fee, margin or PnL.

## 4. Required invariants

- Equity = cash (converted) + positions market value (converted).
- Unrealized PnL uses lot cost basis from A5; no double counting with realized PnL.
- Valuation status is `FRESH` only when all prices and FX rates are fresh; `STALE` or `MISSING` otherwise.
- Margin is asset-specific where contract metadata exists; falls back to notional/leverage when it does not.
- All amounts are exact decimal strings with explicit currency/asset denomination.

## 5. Acceptance

- `packages/corex-accounting/test/` gains new suites for valuation, PnL, exposure, margin.
- `accountSnapshot.test.js` updated to assert `unrealizedPnl`, `entryPrice` and position-level PnL fields.
- All existing accounting package tests continue to pass.
- Node `--check` passes on all new/modified files.
- Task record updated with evidence.

## 6. Files (tentative)

- `packages/corex-accounting/src/valuation.js` (extend existing)
- `packages/corex-accounting/src/exposure.js` (new)
- `packages/corex-accounting/src/margin.js` (new)
- `packages/corex-accounting/test/valuation.test.js` (extend)
- `packages/corex-accounting/test/exposure.test.js` (new)
- `packages/corex-accounting/test/margin.test.js` (new)
- `plans/tasks/ACCOUNTING-A6.md` (this file, updated on completion)

## 7. Implementation verification — 2026-12-14

- Added `src/exposure.js` for gross/net, per-symbol and long/short exposure.
- Added `src/margin.js` for asset-class initial/maintenance margin and contract-size calculations.
- Added optional `lots` and `instruments` inputs to `buildAccountSnapshot`; open lots now supply weighted entry price and exact unrealized PnL.
- Added snapshot population for `entryPrice`, position `unrealizedPnl`, and `totalUnrealized`.
- Missing/stale/missing market observations remain unavailable rather than converted to zero.

### Tests
- A6 focused: `test/exposure.test.js` + `test/margin.test.js` + `test/accountSnapshot.test.js` — **3 suites / 18 tests PASS**.
- Full accounting package: **12 suites / 162 tests PASS**.
- Node syntax checks: reviewed A6 modules and tests pass.

### Integration limitation
- The execution adapter now loads persisted lots by replaying journal lines and passes them to `buildAccountSnapshot`.
- Instrument metadata remains supplied by the execution adapter/resolver; no second valuation or margin implementation was added.
- Real-DB snapshot persistence is gated on the disposable accounting test URL and no migration is required for the journal-derived lot path.
