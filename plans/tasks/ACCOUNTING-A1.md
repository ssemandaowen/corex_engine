# ACCOUNTING-A1 — Pure accounting domain contracts

**Status:** A1 COMPLETE — contracts implemented, package-tested and exercised by the A2 posting/projection core.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`, `plans/tasks/ACCOUNTING-A0-DISCOVERY.md`.
**Scope owner:** Owen Ssemanda. Sequence A1–A8 is owner-directed 2026-12-11.
**Branch / checkout:** `engine/s0-safety-net` (existing dirty checkout; all pre-existing work preserved).

## 1. Problem

`Accounts → Funds & Risk` in `front_end_next` currently renders a hard-coded placeholder. The
frontend accounts API has no financial operations and no account-scoped journal exists. The legacy
broker-balance endpoint is mode-based and must not be reused for the account-ID-based workspace
because it can mix balances between accounts.

The approved architecture requires one account-scoped journal as the financial source of truth.
This task starts the approved A1–A8 sequence; it does not create a competing accounting system.

## 2. A1 scope (this task)

Create `packages/corex-accounting` as a pure domain package that owns:

- exact decimal strings and arithmetic (private `decimal.js` precision/scale)
- ISO currency metadata and an explicit reporting/functional currency contract
- instrument identity, asset class and per-field precision
- ledger-book identity and mode isolation (`LIVE`, `PAPER`, `BACKTEST`)
- journal header/line commands with per-denomination debit/credit validation
- journal lifecycle (`DRAFT → POSTED → REVERSED`, posted immutability)
- deterministic idempotency identity from stable source events

## 3. Non-goals (explicit)

- No PostgreSQL schema, migration, repository or transaction work (A3; `db/migrations/` is protected).
- No HTTP route, service, worker or engine composition (A3/A4).
- No broker, PAPER or BACKTEST event wiring (A4/A7).
- No lot/cost-basis, fee settlement, valuation, margin or reconciliation engine (A5/A6/A8).
- No frontend changes. The Funds & Risk placeholder remains until persisted server data exists.
- No production build, no database writes, no runtime restart.

## 4. Decisions recorded

- Reporting currency is **configurable per ledger book**, with **USD as the initial default**.
- Functional currency is explicit and defaults to the reporting currency.
- Original transaction currencies and asset denominations are retained; no implicit conversion.
- `BACKTEST` books are run-scoped and may not declare a trading account.

Full reasoning: `plans/decisions.md` entry dated 2026-12-11.

## 5. Delivered files

- `packages/corex-accounting/package.json`
- `packages/corex-accounting/AGENTS.md`
- `packages/corex-accounting/index.js`
- `packages/corex-accounting/src/errors.js`
- `packages/corex-accounting/src/decimal.js`
- `packages/corex-accounting/src/validate.js`
- `packages/corex-accounting/src/currency.js`
- `packages/corex-accounting/src/identity.js`
- `packages/corex-accounting/src/instrument.js`
- `packages/corex-accounting/src/book.js`
- `packages/corex-accounting/src/idempotency.js`
- `packages/corex-accounting/src/journal.js`
- `packages/corex-accounting/src/lifecycle.js`
- `packages/corex-accounting/test/decimal.test.js`
- `packages/corex-accounting/test/contracts.test.js`
- `packages/corex-accounting/test/journal.test.js`
- `packages/corex-accounting/test/lifecycle.test.js`
- root `package.json`: additive `corex-accounting` module alias + Jest mapper.

## 6. Acceptance evidence

Command (package directory):

```text
npx jest --runInBand --testTimeout=20000
```

Result: **4 suites / 44 tests PASS**.

Covered invariants:

- JavaScript numbers and exponent notation are rejected.
- Decimal arithmetic is exact (`0.1 + 0.2 = 0.3`).
- Unknown ISO currencies and ambiguous/missing denominations are rejected.
- FX/crypto/equity instrument precision is validated.
- `LIVE`/`PAPER` books require a CoreX account identity; `BACKTEST` books are run-scoped and isolated.
- Journals require at least two lines and balance per denomination.
- Reversals require an original-journal reference; fills require an execution identity.
- Idempotency keys are deterministic and book-scoped; clock-derived source ids are rejected.
- Posted journals and all nested input are deeply frozen; duplicate idempotency delivery returns the original outcome.

## 7. Remaining work in the approved sequence

| Phase | State | Gate |
|---|---|---|
| A1 | Complete — 44 package tests | this task |
| A2 | Complete — pure posting/reversal/projection core, 7 suites / 80 tests | `ACCOUNTING-A2.md` |
| A3 | Complete — PostgreSQL journal/migration/repository with real integration verification | `ACCOUNTING-A3.md` |
| A4 | LIVE/PAPER execution event adapters | A2/A3 |
| A5 | Lots, fees, settlement | A3/A4 |
| A6 | Valuation, PnL, exposure, margin | A5 |
| A7 | BACKTEST adapter (run-scoped books) | A6 + BT gates |
| A8 | Reconciliation and cutover | all prior phases |

The Funds & Risk UI stays read-only/placeholder until A4 ingestion and the account-scoped server read API produce verified account data. No frontend balance computation is permitted.

## 8. Handoff

**Owner / agent:** OpenAI
**Date:** 2026-12-12
**Last verified commit:** working tree on `engine/s0-safety-net`; A1 package remains uncommitted with the existing checkout.
**Verification:** A1 contracts are exercised by the completed A2 package and A3 PostgreSQL integration; combined accounting verification passes 10 suites / 104 tests.
**Remaining boundaries:** no event ingestion, account read API or UI yet; A4 owns LIVE/PAPER integration.
**May another agent continue?** YES — read this file, `ACCOUNTING-A2.md` and the decision entry first.

## 9. Addendum — 2026-12-12

A2 exercised the A1 contracts without requiring changes to their meaning: journal validation,
book/mode isolation, per-denomination balancing, posted immutability and deterministic idempotency
are now covered on the posting and projection paths. A1 is treated as reviewed by that use.
