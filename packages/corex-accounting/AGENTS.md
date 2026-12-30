# AGENTS.md — corex-accounting

Package: `corex-accounting` — the authoritative accounting domain contract.

## Conventions
- Node.js >= 18. CommonJS (`require` / `module.exports`).
- Tests: `npm test` runs `jest --passWithNoTests --testTimeout=20000`; specs live in `test/**/*.test.js`.
- Exact decimal arithmetic uses the private `decimal.js` clone in `src/decimal.js`. Never introduce JavaScript `Number` arithmetic for money, quantity, price, rate, fee, margin or PnL.
- All amounts cross the boundary as plain decimal strings with an explicit currency code or asset id.

## Architecture
- This is a **pure domain package**. It must not import PostgreSQL, SQL, Express, WebSocket, filesystem/storage, workers, broker SDKs, credentials, engines, frontends or other CoreX packages.
- `journal` is the financial source of truth. Postings, balances and projections are derived from it; none of them may create a second ledger.
- Posting and projection are pure use-cases over injected ports. Persistence, transaction boundaries, idempotency uniqueness and clocks live outside this package.
- A locked book is one mode: `LIVE`, `PAPER` or `BACKTEST`. A BACKTEST book is run-scoped and can never post into a trading account.
- Denomination is never inferred from a symbol. Every line declares either a currency or an asset id, and balancing is per denomination.
- Posted journals are immutable. Corrections are new `REVERSAL` / `ADJUSTMENT` journals referencing the original.
- Idempotency identity comes from a stable upstream source event id; clock- or random-derived keys are rejected.
- Reporting currency is configurable per book; USD is the initial default. Original transaction currencies are always retained.

## Phase boundary
- A1 (complete): value objects, exact arithmetic, book/instrument/currency contracts, journal command validation, lifecycle and idempotency.
- A2 (implemented): pure posting/reversal use-cases, ledger-account/chart contracts, rebuildable balance projections, lot ordering contracts and price/FX observation contracts.
- A3 (implemented): PostgreSQL persistence, atomic journal/idempotency/outbox writes and incremental/rebuildable balance projections.
- A4 (active): normalized LIVE/PAPER execution ingestion, PAPER account initialization, journal-derived account snapshots and exact initial-margin gating. The account snapshot is a read model; it does not create financial facts.
- A5/A6 remain sequenced work: persisted lots/cost basis/fees/settlement, then complete multi-currency valuation, realized/unrealized P&L, exposure and asset-specific margin. Do not claim those capabilities from the A4 read model.
- A7 integrates BACKTEST through isolated run-scoped books; A8 covers broker reconciliation and cutover.
- Do not add migrations or API/UI figures outside the owning phase task.
- The package remains pure: no database, clock, filesystem, network or environment access.

## Boundaries
- No network, database, clock, randomness or environment access inside this package.
- `db/migrations/` is a protected boundary; the PostgreSQL adapter is a separate, explicitly approved phase (A3).
- Do not weaken validation to make a caller pass; fix the caller or add an explicit new contract.
