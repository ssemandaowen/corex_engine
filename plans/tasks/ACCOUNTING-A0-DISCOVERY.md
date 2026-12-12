# Accounting A0 — Repository discovery findings

**Status:** Discovery evidence captured; no schema or accounting implementation changes made.
**Authority:** `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`.

## 1. Existing persistence map

| Area | Current evidence | Consequence |
|---|---|---|
| Trading account identity | `trading_accounts` from migration 025; `account_id`, owner, type, label, broker binding, status and timestamps. Migration 028/029 adds default-account behavior. | Account identity is not a financial ledger. |
| Provider connections | `connections` is repointed to `trading_accounts` by 027; `config_json` and `settings_version` added in 032; provider uniqueness removed in 033. | Suitable account-owned connection identity, but runtime consumers still need exact connection pinning. |
| Orders and fills | `orders` and `order_fills` from 002; account IDs added nullable in 031. Order carries symbol/side/quantity/status/environment; fill carries price/quantity/commission/time and optional external deal ID. | Incomplete economic-event evidence; no immutable journal or denomination metadata. |
| PAPER history | `paper_trades` created in 006 and extended in 011/012. No current `INSERT INTO paper_trades` producer was found in repository search. | Treat as legacy/history until its consumers and row lineage are proven. |
| Positions | Legacy `positions` table from 002 uses `symbol` as the primary key and stores net quantity/average price. | Not account-scoped; cannot be the authoritative multi-account position ledger. |
| User cash/risk defaults | Migration 023 creates `user_engine_settings.default_paper_balance`, daily loss and position percentage fields. Legacy broker settings persist user/mode cash and initial cash through `pgStore`. | These are legacy defaults, not account-owned balances or journal-backed risk profiles. |
| Accounting package | No `packages/corex-accounting` package or journal header/line migration exists. Searches found no `journal_entries`, `account_balance` or `risk_profile` schema. | Funds & Risk cannot be truthfully completed by adding UI fields to current account records. |

## 2. Fill and execution path findings

- `CoreXPaperDriver` updates an in-memory `balance` and `positions` map, then emits `EVENTS.ORDER.FILLED` with account/user/mode/symbol/side/quantity/price/commission/time.
- `MetaApiDriver` emits the same event shape after broker-side fill processing, but its event currently uses a generated local order ID and local receipt timestamp rather than a proven broker execution ID.
- `corex-portfolio/OrderFillListener` subscribes to `EVENTS.ORDER.FILLED` and persists `orders` plus `order_fills` in a PostgreSQL transaction. It currently generates fill identity using `fill_${orderId}_${Date.now()}` and does not populate `external_deal_id`.
- The fill listener catches/logs persistence failures and returns; the event producer does not await a durable accounting acknowledgement. This is not sufficient for authoritative financial posting.
- `TradeHistoryService` derives reports from orders/fills using JavaScript `Number`, fallback capital and analytics helpers. It is reporting/history, not an exact-decimal accounting source of truth.
- `positions` has no account key in its original schema and uses one global primary key per symbol; it cannot safely represent multiple accounts or isolated backtest books.

## 3. Migration and data safety

- Existing migrations 001–035 include legacy account, connection, order, fill, paper trade, runtime and settings resources. No accounting journal tables were found.
- `order_fills.account_id` and `orders.account_id` are nullable for legacy compatibility; do not guess/backfill ownership for null rows.
- `paper_trades` and `orders/order_fills` may contain overlapping history. Do not aggregate both without deduplication and lineage analysis.
- User-level `broker_settings` and `user_engine_settings` contain cash/initial capital defaults. Do not silently promote those values into account books.
- No migration was applied and no database rows were changed during this discovery.

## 4. Required A1 decisions before accounting implementation

1. Choose functional/reporting currency per account/book and how multi-currency books are represented.
2. Define instrument master identity, asset/currency denomination and precision/rounding policies for FX, Crypto and Equities.
3. Define PAPER funding/opening-balance events and how legacy initial cash maps to a journal posting without treating user defaults as existing account money.
4. Define broker execution identity and source event idempotency for LIVE; PAPER deterministic fill identity; reversal/correction semantics.
5. Define the transition plan for legacy positions and historical fills, including null account IDs and duplicate paper_trades history.
6. Select exact-decimal library and PostgreSQL NUMERIC precision/scale after range/precision analysis.
7. Choose transaction serialization, journal/outbox atomicity and rebuildable projection strategy.

## 5. Next safe step

Implement A1 domain contracts in a new pure `packages/corex-accounting` package, with no PostgreSQL/Express/broker dependencies. Do not add a Funds & Risk write API or migration until A1/A2 invariants and real adapter ownership are defined and tested.