"use strict";

const { createEngineBrokerPort } = require("../../engine/adapters/backtest/packageBrokerPort");

describe("Accounting + backtest broker integration", () => {
    test("forwards package execution fill to the backtest accounting adapter", async () => {
        const fills = [];
        class FakeDriver {
            async initialize() { this._ready = true; }
            async onBar() {}
            execute() { return { status: "FILLED", orderId: "bt-fill-unique", side: "BUY", filled: "1", entryPrice: 1.1, avgFillPrice: "1.1", commission: "0.01", timestamp: 1780 }; }
        }
        const accountingAdapter = { async handleFill(fill) { fills.push(fill); return { accepted: true, status: "POSTED" }; } };
        const port = createEngineBrokerPort({ createDriver: async (config) => new FakeDriver(config), accountingAdapter });
        const spec = {
            market: { symbol: "EURUSD" },
            account: { initialCapital: "10000", currency: "USD" },
            costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
            protections: {},
            strategy: { id: "demo" },
        };
        const adapter = await port.create(spec, { userId: "user-a", backtestRunId: "bt-run-integrated-1", runtimeId: "bt-runtime-1" });
        await adapter.execute({ intent: "ENTER", side: "long", quantity: "1", entryPrice: "1.1", price: "1.1", type: "MARKET" }, { close: 1.1 });
        expect(fills).toHaveLength(1);
        expect(fills[0]).toMatchObject({ userId: "user-a", backtestRunId: "bt-run-integrated-1", executionId: "bt-run-integrated-1:1", symbol: "EURUSD", quantity: "1", price: "1.1" });
    });

    test("awaits accounting for package-owned stop-loss exits as well as entries", async () => {
        const fills = [];
        class FakeDriver {
            constructor() { this.positions = new Map(); }
            async initialize() { this._ready = true; }
            async onBar() {}
            execute(intent, bar) {
                if (intent.intent === "ENTER") {
                    const position = { symbol: "EURUSD", side: intent.side, quantity: Number(intent.quantity), entryPrice: Number(bar.close), commissionPaid: 0, timestamp: bar.time };
                    this.positions.set("EURUSD", position);
                    return position;
                }
                const position = this.positions.get("EURUSD");
                if (!position) return null;
                this.positions.delete("EURUSD");
                return { symbol: "EURUSD", quantity: Number(intent.quantity), price: Number(bar.close), commission: 0, timestamp: bar.time };
            }
        }
        const accountingAdapter = { async handleFill(fill) { fills.push(fill); return { accepted: true, status: "POSTED" }; } };
        const port = createEngineBrokerPort({ createDriver: async () => new FakeDriver(), accountingAdapter });
        const spec = {
            market: { symbol: "EURUSD" },
            account: { initialCapital: "10000", currency: "USD" },
            costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
            protections: { stopLossPct: 5 },
            strategy: { id: "demo" }
        };
        const adapter = await port.create(spec, { userId: "user-a", backtestRunId: "bt-run-stop-1", runtimeId: "bt-runtime-stop-1" });
        await adapter.execute({ intent: "ENTER", side: "long", quantity: "1" }, { time: 1000, close: 100 });
        await adapter.onBar({ time: 2000, open: 100, high: 101, low: 90, close: 94 });

        expect(fills).toHaveLength(2);
        expect(fills.map((fill) => fill.side)).toEqual(["BUY", "SELL"]);
        expect(fills.map((fill) => fill.executionId)).toEqual(["bt-run-stop-1:1", "bt-run-stop-1:2"]);
        expect(fills[1]).toMatchObject({ kind: "EXIT", quantity: "1", price: "95" });
    });

    test("initializes a run book and reads back its final journal projection with the last market mark", async () => {
        const ensureRun = jest.fn(async () => ({ bookId: "book-run-2" }));
        const updateMark = jest.fn(async () => ({ equity: "10050" }));
        const getSnapshot = jest.fn(async () => ({ bookId: "book-run-2", equity: "10050" }));
        const accountingAdapter = {
            ensureRun,
            async handleFill() { return { accepted: true, status: "POSTED" }; },
            updateMark,
            getSnapshot
        };
        class FakeDriver {
            async initialize() { this._ready = true; }
            async onBar() {}
            execute() { return null; }
        }
        const port = createEngineBrokerPort({ createDriver: async () => new FakeDriver(), accountingAdapter });
        const spec = {
            market: { symbol: "EURUSD" },
            account: { initialCapital: "10000", currency: "USD" },
            costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
            protections: {},
            strategy: { id: "demo" }
        };
        const adapter = await port.create(spec, { userId: "user-a", backtestRunId: "bt-run-snapshot-2", runtimeId: "bt-runtime-2" });
        await adapter.onBar({ time: 1780, open: 1.1, high: 1.2, low: 1.0, close: 1.15 });
        const snapshot = await port.getAccountingSnapshot();

        expect(ensureRun).toHaveBeenCalledWith({ userId: "user-a", backtestRunId: "bt-run-snapshot-2", initialCash: "10000", currency: "USD" });
        expect(updateMark).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-a", backtestRunId: "bt-run-snapshot-2", symbol: "EURUSD", price: "1.15", observedAt: 1780 }));
        expect(snapshot).toMatchObject({ bookId: "book-run-2", equity: "10050" });
    });
});