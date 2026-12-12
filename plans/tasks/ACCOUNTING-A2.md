# ACCOUNTING-A2 — Pure accounting core (posting, reversals, projections, lot/valuation contracts)

**Status:** COMPLETE — pure posting, reversal, projection, lot and valuation contracts reviewed through the PostgreSQL adapter integration; 7 suites / 80 package tests PASS.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A1.md`, `plans/tasks/ACCOUNTING-A0-DISCOVERY.md`.
**Scope owner:** Owen Ssemanda. Sequence A1–A8 is owner-directed 2026-12-11.
**Branch / checkout:** `engine/s0-safety-net` (existing dirty checkout; all pre-existing work preserved).

## 1. Problem

A1 defined journal commands and exact decimal contracts but could not post, reverse or project
anything. Without a deterministic pure core, A3 would be tempted to embed posting logic inside SQL
or an engine listener, creating a second accounting implementation.

A2 closes that gap: posting, reversal and balance projection are implemented once, inside
`packages/corex-accounting`, over injected ports. Persistence is still absent by design.

## 2. A2 scope (this task)

- Ledger-account and chart-of-accounts contracts (types, categories, normal side, denomination).
- Pure posting use-case over an injected repository port and an injected clock.
- Deterministic journal identity and line identity for replay-safe posting.
- Reversal and adjustment command builders; posted journals remain immutable.
- Rebuildable per-denomination balance projection from posted journals.
- Lot contract and deterministic FIFO/LIFO/specific ordering (contract only).
- Price/FX observation contracts with explicit provenance and missing/stale status.
- Unit tests covering replay, duplicate-key races, scope isolation, reversals, projection rebuilds,
  exact arithmetic and missing-price handling.

## 3. Non-goals (explicit)

- No PostgreSQL schema, migration, repository, transaction or locking implementation (A3; `db/migrations/` is protected).
- No HTTP route, service, worker or engine composition (A3/A4).
- No broker, PAPER or BACKTEST event wiring (A4/A7).
- No lot consumption, cost-basis allocation, fee/tax settlement, realized PnL, valuation snapshot, margin or reconciliation engine (A5/A6/A8).
- No frontend changes. The Funds & Risk placeholder remains until persisted server data exists.
- No production build, no database writes, no runtime restart.

## 4. Decisions implemented

- **Chart of accounts is explicit.** Every ledger account belongs to exactly one book, has one
  type (`ASSET`, `LIABILITY`, `EQUITY`, `INCOME`, `EXPENSE`), one category, and exactly one
  denomination (currency XOR asset id). Inventory accounts must name an instrument.
- **Normal side is derived from account type.** Assets/expenses are debit-normal; liabilities,
  equity and income are credit-normal. `netBalance` is always debit minus credit; `naturalBalance`
  applies the account's normal side.
- **Posting is pure and port-driven.** The service receives `findByIdempotencyKey` and `insert`.
  The adapter owns atomicity, unique constraints and serialization. The service owns deterministic
  behaviour and must not assume process-local locking is sufficient.
- **Duplicate delivery returns the original posting.** A reused key with different lines or event
  type is `ACCOUNTING_IDEMPOTENCY_CONFLICT`, not a silent success.
- **Journal and line ids are deterministic by default.** Journal id is derived from the
  book-scoped idempotency key; missing line ids are `<journalId>.l<n>`. Adapters may inject a
  stable id generator instead.
- **Projection is derived and rebuildable.** It skips drafts/rejected journals, re-validates every
  posted journal per denomination, checks every line against its account, and reports separate
  denomination totals. Unlike currencies are never summed.
- **Lots and valuation are contracts in A2.** This phase fixes invariants and ordering; it does
  not claim cost-basis or valuation calculations that belong to A5/A6.
- **Missing/stale prices are explicit.** `MISSING` observations carry `price: null`; zero is never
  substituted. Stale observations require an explicit `allowStale` decision.

Full reasoning: `plans/decisions.md` entry dated 2026-12-12.

## 5. Delivered files

- `packages/corex-accounting/src/ledgerAccount.js`
- `packages/corex-accounting/src/posting.js`
- `packages/corex-accounting/src/projection.js`
- `packages/corex-accounting/src/lots.js`
- `packages/corex-accounting/src/valuation.js`
- `packages/corex-accounting/src/errors.js` (additive A2 error codes)
- `packages/corex-accounting/src/idempotency.js` (deterministic `deriveJournalId`)
- `packages/corex-accounting/index.js` (A2 exports)
- `packages/corex-accounting/test/posting.test.js`
- `packages/corex-accounting/test/projection.test.js`
- `packages/corex-accounting/test/lotsValuation.test.js`
- `packages/corex-accounting/test/support/inMemoryPostingRepository.js`
- `packages/corex-accounting/AGENTS.md` (phase boundary), `package.json` (description/version)
- `plans/tasks/ACCOUNTING-A2.md` (this file)

## 6. Acceptance evidence

Command (package directory):

```text
npm test --prefix packages/corex-accounting
```

Result: **7 suites / 80 tests PASS** (A1 + A2 package coverage).

Covered invariants:

- A balanced journal posts once; replay returns the same journal and duplicate flag.
- A repository duplicate-key race resolves to the original committed posting.
- Reusing a key for different lines/event type fails with `ACCOUNTING_IDEMPOTENCY_CONFLICT`.
- Journals cannot post to an unknown account, another book's chart, or a mismatched denomination.
- Reversal flips every direction, references the original and leaves the original unchanged.
- A posted journal plus its reversal projects to zero natural balance.
- Projections rebuild deterministically, skip drafts/rejected journals and reject unbalanced posted journals.
- Exact arithmetic is preserved across journals (`0.1 + 0.2 = 0.3`).
- USD and EUR balances remain separate per-denomination totals.
- Lot FIFO/LIFO/specific ordering is deterministic; over-consumption is rejected.
- Missing prices/rates carry `null`, never zero; stale observations require explicit allowance.
- FX conversion is exact decimal multiplication with an explicit rate observation.

## 7. Remaining work in the approved sequence

| Phase | State | Gate |
|---|---|---|
| A1 | Complete — 44 tests | reviewed by this task |
| A2 | Complete — 7 suites / 80 tests | this task |
| A3 | Complete — PostgreSQL migration, repository and real integration verified | `ACCOUNTING-A3.md` |
| A4 | LIVE/PAPER execution event adapters | A2/A3 |
| A5 | Lots, fees, settlement | A3/A4 |
| A6 | Valuation, PnL, exposure, margin | A5 |
| A7 | BACKTEST adapter (run-scoped books) | A6 + BT gates |
| A8 | Reconciliation and cutover | all prior phases |

The Funds & Risk UI stays read-only/placeholder until A3 + A4 produce persisted, account-scoped
journal data and a server read API. No frontend balance computation is permitted.

## 8. Handoff

**Owner / agent:** OpenCode (Big Pickle)
**Date:** 2026-12-12
**Last verified commit:** working tree on `engine/s0-safety-net` (uncommitted A1 + A2 package)
**Commands and results:** package Jest 7 suites / 80 tests PASS. No production build run.
**Verified:** 7 package suites / 80 tests PASS; the A3 PostgreSQL adapter consumes these contracts and its real integration suite passes against PostgreSQL 18.1.
**Remaining boundaries:** no LIVE/PAPER adapters or API/UI yet; lot consumption and valuation snapshots remain A5/A6.
**Exact next action:** proceed to A4 LIVE/PAPER event adapters under `ACCOUNTING_ENGINE_ARCHITECTURE.md`.
**May another agent continue?** YES — read this file, `ACCOUNTING-A1.md` and the 2026-12-12
decision entry first.
