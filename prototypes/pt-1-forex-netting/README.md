# PT-1 Forex Netting Prototype

Standalone reference model for one netted forex currency pair.

The prototype treats quantity as base-currency units and P&L as quote-currency units. The account currency must equal the pair quote currency. Balance changes only when a position is reduced or closed; equity is balance plus mark-to-market unrealized P&L. Each execution returns `realizedPnlThisExecution`; the snapshot field `realizedPnl` is cumulative.

This intentionally excludes margin, leverage calculations, costs, cross-currency conversion, lot history, persistence, multi-asset portfolios and CoreX execution integration. It must not be wired into production without a separate reviewed integration task.

Run the focused tests from the repository root:

```powershell
node node_modules/jest/bin/jest.js --runInBand --forceExit prototypes/pt-1-forex-netting/test/forex-netting-ledger.test.js
```
