"use strict";

const { createBacktestAccountingAdapter } = require("../../engine/adapters/accounting/backtest/adapter");

describe("CoreX Accounting BACKTEST adapter", () => {
    test("normalizes run-scoped fill and keeps no trading account", async () => {
        let received = null;
        const adapter = createBacktestAccountingAdapter({ accounting: {
            async handleFill(fill) { received = fill; return { accepted: true, status: "POSTED" }; },
        } });
        const result = await adapter.handleFill({
            userId: "user-a",
            backtestRunId: "bt-run-unique-1",
            executionId: "bt-fill-1",
            symbol: "EURUSD",
            side: "BUY",
            quantity: "100",
            price: "1.1",
            commission: "0",
            timestamp: "2026-12-14T10:00:00.000Z",
        });
        expect(result.status).toBe("POSTED");
        expect(received.mode).toBe("BACKTEST");
        expect(received.backtestRunId).toBe("bt-run-unique-1");
        expect(received.tradingAccountId).toBeNull();
    });

    test("initializes run-scoped opening balance and exposes projection mark/readback", async () => {
        const calls = [];
        const accounting = {
            async handleFill() { return { accepted: true, status: "POSTED" }; },
            async ensureBacktestRun(input) { calls.push(["ensure", input]); return { bookId: "book-1" }; },
            async updateBacktestPriceObservation(input) { calls.push(["mark", input]); return { equity: "10100" }; },
            async getBacktestSnapshot(input) { calls.push(["snapshot", input]); return { equity: "10100" }; }
        };
        const adapter = createBacktestAccountingAdapter({ accounting });

        await adapter.ensureRun({ userId: "user-a", backtestRunId: "run-a", initialCash: "10000", currency: "USD" });
        await adapter.updateMark({ userId: "user-a", backtestRunId: "run-a", symbol: "EURUSD", price: "1.1", observedAt: 1780 });
        const snapshot = await adapter.getSnapshot({ userId: "user-a", backtestRunId: "run-a" });

        expect(calls[0]).toEqual(["ensure", expect.objectContaining({ userId: "user-a", backtestRunId: "run-a", initialCash: "10000", accountCurrency: "USD" })]);
        expect(calls[1]).toEqual(["mark", expect.objectContaining({ userId: "user-a", backtestRunId: "run-a", symbol: "EURUSD", price: "1.1" })]);
        expect(snapshot).toEqual({ equity: "10100" });
    });

    test("rejects fills without run identity", async () => {
        const adapter = createBacktestAccountingAdapter({ accounting: { async handleFill() { throw new Error("unexpected"); } } });
        const result = await adapter.handleFill({ userId: "user-a", executionId: "bt-fill-2", symbol: "EURUSD", side: "BUY", quantity: "1", price: "1" });
        expect(result.reasonCode).toBe("ACCOUNTING_BACKTEST_SCOPE_REQUIRED");
    });

    test("isolates two run ids in normalized calls", async () => {
        const calls = [];
        const adapter = createBacktestAccountingAdapter({ accounting: { async handleFill(fill) { calls.push(fill); return { accepted: true }; } } });
        await adapter.handleFill({ userId: "user-a", backtestRunId: "run-a", executionId: "fill-a", symbol: "EURUSD", side: "BUY", quantity: "1", price: "1" });
        await adapter.handleFill({ userId: "user-a", backtestRunId: "run-b", executionId: "fill-b", symbol: "EURUSD", side: "BUY", quantity: "1", price: "1" });
        expect(calls.map((entry) => entry.backtestRunId)).toEqual(["run-a", "run-b"]);
    });
});