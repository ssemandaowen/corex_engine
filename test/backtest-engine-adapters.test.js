"use strict";

const BacktestDriver = require("../packages/corex-broker-contract/src/drivers/BacktestDriver");
const { ExecutionAdapter, normalizeSignal } = require("../packages/corex-backtest/src/index");

function makeExecution(config = {}) {
    const driver = new BacktestDriver({
        runtimeId: "bt-adapter-test",
        symbol: "EURUSD",
        initialCash: 10000,
        brokerConfig: {
            commissionPct: 0,
            slippageBps: 0,
            spread: 0
        }
    });
    driver._ready = true;
    return {
        driver,
        adapter: new ExecutionAdapter(driver, {
            symbol: "EURUSD",
            ...config
        })
    };
}

function bar(time, open, high, low, close) {
    return { time, open, high, low, close, volume: 1, symbol: "EURUSD" };
}

describe("ExecutionAdapter", () => {
    test("executes entry and exposes a mark-to-market equity curve", async () => {
        const { adapter } = makeExecution();
        await adapter.onBar(bar(1, 100, 101, 99, 100));
        adapter.execute({ intent: "ENTER", side: "long", quantity: 2, symbol: "EURUSD" }, bar(1, 100, 101, 99, 100));
        await adapter.onBar(bar(2, 100, 112, 100, 110));

        expect(await adapter.getEquity()).toBe(10020);
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(2);
    });

    test("uses legacy protection priority: absolute stop before absolute target", async () => {
        const { adapter } = makeExecution();
        const first = bar(1, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({
            intent: "ENTER",
            side: "long",
            quantity: 1,
            symbol: "EURUSD",
            sl: 95,
            tp: 105
        }, first);

        await adapter.onBar(bar(2, 100, 110, 90, 102));

        const trades = await adapter.getTrades();
        expect(trades).toHaveLength(1);
        expect(trades[0].exitPrice).toBe(95);
        expect(adapter.getPositionSnapshot().openCount).toBe(0);
    });

    test("applies global stop-loss percentage when no signal stop is set", async () => {
        const { adapter } = makeExecution({ stopLossPct: 5 });
        const first = bar(1, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 1, symbol: "EURUSD" }, first);

        await adapter.onBar(bar(2, 100, 101, 94, 96));

        expect((await adapter.getTrades())[0].exitPrice).toBe(95);
    });

    test("updates trailing high-water mark before testing the trailing stop", async () => {
        const { adapter } = makeExecution();
        const first = bar(1, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 1, symbol: "EURUSD", trailPct: 10 }, first);

        await adapter.onBar(bar(2, 100, 120, 100, 115));

        const trades = await adapter.getTrades();
        expect(trades).toHaveLength(1);
        expect(trades[0].exitPrice).toBe(108);
        expect(adapter.getPositionSnapshot().openCount).toBe(0);
    });

    test("suppresses same-side entries and closes before an opposite-side entry", async () => {
        const { adapter } = makeExecution();
        const first = bar(1, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 1, symbol: "EURUSD" }, first);

        const duplicate = adapter.execute({ intent: "ENTER", side: "long", quantity: 3, symbol: "EURUSD" }, first);
        expect(duplicate).toBeNull();
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(1);

        adapter.execute({ intent: "ENTER", side: "short", quantity: 2, symbol: "EURUSD" }, bar(2, 100, 101, 99, 100));
        expect(adapter.getPositionSnapshot().positions.EURUSD.side).toBe("short");
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(2);
        expect(await adapter.getTrades()).toHaveLength(1);
    });

    test("documents legacy SIM-08: a partial EXIT currently removes the whole position", async () => {
        const { adapter } = makeExecution();
        const first = bar(1, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 4, symbol: "EURUSD" }, first);

        adapter.execute({ intent: "EXIT", quantity: 1, symbol: "EURUSD" }, bar(2, 100, 101, 99, 100));

        expect(adapter.getPositionSnapshot().openCount).toBe(0);
        expect((await adapter.getTrades())[0].quantity).toBe(1);
    });

    test("destroys only the per-run broker", async () => {
        const { driver, adapter } = makeExecution();
        await adapter.destroy();
        expect(driver._ready).toBe(false);
        expect(driver.positions.size).toBe(0);
    });
});

describe("package signal normalization", () => {
    test("normalizes CoreX strategy signals using the legacy mapping", () => {
        expect(normalizeSignal({ action: "BUY", quantity: 2, symbol: "EURUSD" })).toMatchObject({
            intent: "BUY",
            side: "long",
            quantity: 2,
            symbol: "EURUSD"
        });
    });

    test("normalizes sell and short aliases", () => {
        expect(normalizeSignal({ action: "SELL", quantity: 1 }).side).toBe("short");
        expect(normalizeSignal({ intent: "ENTER", direction: "sell", quantity: 1 }).side).toBe("short");
    });
});
