"use strict";

const ForexNettingLedger = require("../src/ForexNettingLedger");

describe("PT-1 forex netting prototype", () => {
    test("opening a long position does not debit the full notional from balance", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EUR/USD",
            initialBalance: 10000
        });

        const result = ledger.execute({
            side: "BUY",
            quantity: 10000,
            price: 1.1
        });

        expect(result.balance).toBe(10000);
        expect(result.equity).toBe(10000);
        expect(result.position).toMatchObject({
            side: "LONG",
            quantity: 10000,
            averageEntryPrice: 1.1
        });
    });

    test("same-direction entries net into one position using weighted average entry", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const result = ledger.execute({ side: "LONG", quantity: 20000, price: 1.12 });

        expect(result.position.side).toBe("LONG");
        expect(result.position.quantity).toBe(30000);
        expect(result.position.averageEntryPrice).toBeCloseTo(1.1133333333333333, 12);
        expect(result.balance).toBe(10000);
        expect(result.realizedPnl).toBe(0);
    });

    test("long unrealized P&L changes equity without changing balance", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const marked = ledger.mark(1.11);
        expect(marked.balance).toBe(10000);
        expect(marked.unrealizedPnl).toBeCloseTo(100, 8);
        expect(marked.equity).toBeCloseTo(10100, 8);

        const loss = ledger.mark(1.09);
        expect(loss.balance).toBe(10000);
        expect(loss.unrealizedPnl).toBeCloseTo(-100, 8);
        expect(loss.equity).toBeCloseTo(9900, 8);
    });

    test("short unrealized P&L is the inverse of long P&L", () => {
        const ledger = new ForexNettingLedger({
            symbol: "GBPUSD",
            initialBalance: 20000
        });

        ledger.execute({ side: "SELL", quantity: 50000, price: 1.25 });
        const profit = ledger.mark(1.24);

        expect(profit.balance).toBe(20000);
        expect(profit.unrealizedPnl).toBeCloseTo(500, 8);
        expect(profit.equity).toBeCloseTo(20500, 8);

        const loss = ledger.mark(1.26);
        expect(loss.unrealizedPnl).toBeCloseTo(-500, 8);
        expect(loss.equity).toBeCloseTo(19500, 8);
    });

    test("partial close realizes P&L and preserves the remaining net position", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const result = ledger.execute({ side: "SELL", quantity: 4000, price: 1.12 });

        expect(result.closedQuantity).toBe(4000);
        expect(result.openedQuantity).toBe(0);
        expect(result.realizedPnlThisExecution).toBeCloseTo(80, 8);
        expect(result.realizedPnl).toBeCloseTo(80, 8);
        expect(result.balance).toBeCloseTo(10080, 8);
        expect(result.position).toMatchObject({
            side: "LONG",
            quantity: 6000,
            averageEntryPrice: 1.1
        });
        expect(result.unrealizedPnl).toBeCloseTo(120, 8);
        expect(result.equity).toBeCloseTo(10200, 8);
    });

    test("cumulative realized P&L increases across multiple partial closes", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const first = ledger.execute({ side: "SELL", quantity: 3000, price: 1.11 });
        const second = ledger.execute({ side: "SELL", quantity: 2000, price: 1.12 });

        expect(first.realizedPnlThisExecution).toBeCloseTo(30, 8);
        expect(first.realizedPnl).toBeCloseTo(30, 8);
        expect(second.realizedPnlThisExecution).toBeCloseTo(40, 8);
        expect(second.realizedPnl).toBeCloseTo(70, 8);
        expect(second.balance).toBeCloseTo(10070, 8);
        expect(second.position).toMatchObject({
            side: "LONG",
            quantity: 5000,
            averageEntryPrice: 1.1
        });
        expect(second.unrealizedPnl).toBeCloseTo(100, 8);
        expect(second.equity).toBeCloseTo(10170, 8);
    });

    test("closing the full position transfers unrealized P&L into realized balance", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const result = ledger.execute({ side: "SELL", quantity: 10000, price: 1.12 });

        expect(result.closedQuantity).toBe(10000);
        expect(result.openedQuantity).toBe(0);
        expect(result.position.side).toBe("FLAT");
        expect(result.position.quantity).toBe(0);
        expect(result.unrealizedPnl).toBe(0);
        expect(result.realizedPnl).toBeCloseTo(200, 8);
        expect(result.balance).toBeCloseTo(10200, 8);
        expect(result.equity).toBeCloseTo(10200, 8);
    });

    test("an oversized opposite-side order closes and reverses the remaining quantity", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 });
        const result = ledger.execute({ side: "SELL", quantity: 15000, price: 1.09 });

        expect(result.closedQuantity).toBe(10000);
        expect(result.openedQuantity).toBe(5000);
        expect(result.realizedPnlThisExecution).toBeCloseTo(-100, 8);
        expect(result.realizedPnl).toBeCloseTo(-100, 8);
        expect(result.balance).toBeCloseTo(9900, 8);
        expect(result.position).toMatchObject({
            side: "SHORT",
            quantity: 5000,
            averageEntryPrice: 1.09
        });

        const marked = ledger.mark(1.08);
        expect(marked.unrealizedPnl).toBeCloseTo(50, 8);
        expect(marked.equity).toBeCloseTo(9950, 8);
    });

    test("an oversized BUY reverses an existing short into a long", () => {
        const ledger = new ForexNettingLedger({
            symbol: "GBPUSD",
            initialBalance: 10000
        });

        ledger.execute({ side: "SELL", quantity: 8000, price: 1.25 });
        const result = ledger.execute({ side: "BUY", quantity: 12000, price: 1.24 });

        expect(result.closedQuantity).toBe(8000);
        expect(result.openedQuantity).toBe(4000);
        expect(result.realizedPnlThisExecution).toBeCloseTo(80, 8);
        expect(result.realizedPnl).toBeCloseTo(80, 8);
        expect(result.position).toMatchObject({
            side: "LONG",
            quantity: 4000,
            averageEntryPrice: 1.24
        });
        expect(result.balance).toBeCloseTo(10080, 8);
    });

    test("balance and equity identities hold across entry, mark, partial close and reversal", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 20000
        });

        const states = [
            ledger.execute({ side: "BUY", quantity: 10000, price: 1.1 }),
            ledger.mark(1.11),
            ledger.execute({ side: "BUY", quantity: 5000, price: 1.12 }),
            ledger.execute({ side: "SELL", quantity: 7000, price: 1.13 }),
            ledger.execute({ side: "SELL", quantity: 10000, price: 1.08 }),
            ledger.mark(1.07)
        ];

        for (const state of states) {
            expect(state.balance).toBeCloseTo(20000 + state.realizedPnl, 8);
            expect(state.equity).toBeCloseTo(state.balance + state.unrealizedPnl, 8);
            expect(state.position.quantity).toBeGreaterThanOrEqual(0);
        }

        expect(states[4].position.side).toBe("SHORT");
        expect(states[4].position.quantity).toBeCloseTo(2000, 8);
    });

    test("flat snapshots use zero unrealized P&L and no average entry price", () => {
        const ledger = new ForexNettingLedger({
            symbol: "USDJPY",
            initialBalance: 5000
        });

        expect(ledger.snapshot()).toMatchObject({
            balance: 5000,
            realizedPnl: 0,
            unrealizedPnl: 0,
            equity: 5000,
            position: {
                side: "FLAT",
                quantity: 0,
                signedQuantity: 0,
                averageEntryPrice: null
            }
        });
    });

    test("rejects invalid sides, non-positive quantities, invalid prices and cross-currency accounts", () => {
        const ledger = new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000
        });

        expect(() => ledger.execute({ side: "HOLD", quantity: 1, price: 1.1 })).toThrow(/side/);
        expect(() => ledger.execute({ side: "BUY", quantity: 0, price: 1.1 })).toThrow(/quantity/);
        expect(() => ledger.execute({ side: "BUY", quantity: -1, price: 1.1 })).toThrow(/quantity/);
        expect(() => ledger.execute({ side: "BUY", quantity: 1, price: 0 })).toThrow(/price/);
        expect(() => new ForexNettingLedger({
            symbol: "EURUSD",
            initialBalance: 10000,
            accountCurrency: "GBP"
        })).toThrow(/quote currency/);
    });
});
