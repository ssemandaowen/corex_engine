# PT-1 — Forex netting and P&L/equity prototype

> Status: DONE — accepted under delegated review on 2026-12-24; PR #91
> Owner: Owen Ssemanda (scope approval); ChatGPT (prototype implementation and delegated review/approval)
> Date started: 2026-12-22
> Branch: `prototype/pt-1-forex-netting-20261222`
> Base: current `main` at `35e3e0616cfad85654e2e3684ff0644981ea627b`

## Objective

Prove the smallest correct forex netting model for long and short exposure, realized/unrealized P&L, balance and equity. This is a reference prototype for later review; it is not wired into CoreX execution.

## Approved scope

- One forex currency pair per ledger instance.
- Netting mode only: one signed net position per pair.
- Long and short entries.
- Same-direction scale-in with weighted-average entry price.
- Opposite-direction partial close, full close and oversized reversal.
- Realized P&L on closed quantity.
- Unrealized P&L on remaining quantity.
- Equity = balance + unrealized P&L; balance = initial balance + cumulative realized P&L.
- Account currency must match the pair's quote currency in this prototype.

## Explicit non-goals

- No lot ledger, FIFO/LIFO lot matching, open-time history or trade-history records.
- No multi-asset ledger or simultaneous instruments in one ledger.
- No cross-currency conversion.
- No commission, spread, swap, funding or slippage model.
- No margin, leverage, liquidation or risk gates.
- No database, migrations, repositories, accounting inbox or persistence.
- No integration with `BaseBroker`, `RuntimeBrokerFactory`, PAPER, BACKTEST, LIVE, Socket_X or frontend.
- No changes to production broker or accounting semantics.

## Production baseline comparison (unchanged)

The current-main broker paths inspected during PT-1 do not yet implement this reference contract:

- `packages/corex-broker-contract/src/drivers/BacktestDriver.js::execute()` debits full notional on entry, replaces an existing same-symbol position on another entry, and removes the whole position on EXIT even when an exit quantity is supplied.
- `packages/corex-broker-contract/src/drivers/CoreXPaperDriver.js::_settlePosition()` debits full notional for a new position and discards any excess opposite-side quantity after closing the existing position. Its `execute()/_settle()` exit path also deletes the whole position after a quantity-bearing exit.
- These production differences were observed on the clean `main` baseline. PT-1 does not modify or integrate with those paths; resolving them requires a separate reviewed production-accounting task.

## Acceptance criteria

1. Opening long or short exposure does not debit the full notional from balance.
2. Long and short mark-to-market P&L have the correct sign and magnitude.
3. Same-direction entries increase the net position and update weighted-average entry.
4. Opposite-side orders close the existing exposure and realize P&L on the closed quantity.
5. Partial closes preserve the remaining side, quantity and average entry.
6. An oversized opposite-side order closes the old position and opens the residual quantity in the reverse direction at the new execution price.
7. Balance and equity reconcile after open, mark, partial close, close and reversal.
8. Invalid sides, non-positive quantities/prices and unsupported account-currency conversion fail explicitly.
9. All behavior is covered by deterministic automated tests.

## Implementation

- `prototypes/pt-1-forex-netting/src/ForexNettingLedger.js`
- `prototypes/pt-1-forex-netting/test/forex-netting-ledger.test.js`

The prototype deliberately avoids changes to protected production execution boundaries. Do not integrate it without a separate reviewed decision and an explicit owner-approved integration task.

## Verification

- Focused Jest run: 1 suite / 12 tests passed (exit code 0) with `--runInBand --forceExit`.
- `node --check prototypes/pt-1-forex-netting/src/ForexNettingLedger.js` passed.
- Jest emitted its standard `--forceExit` advisory; this focused run does not diagnose or claim to fix the repository-wide asynchronous-handle issue.
- No full root suite, database, migration, server, broker runtime, build or LIVE path was run.

## Handoff

PT-1 was reviewed against its acceptance criteria and accepted under the delegated authority recorded in `plans/ROADMAP.md`. PR #91 carries the accepted prototype for merge. Retain it as a reference model only; any production integration requires a separate staged task because broker execution and settlement are protected boundaries. Do not run a production server, database, migration, build or LIVE path.
