"use strict";

const { SimulationRunner } = require("corex-backtest");

function makePorts(bars, execution) {
    return {
        barSource: { loadBars: async () => bars },
        executionFactory: { create: async () => execution },
        clock: { now: () => 1000 },
    };
}

function executionPort() {
    let position = null;
    const calls = [];
    const trades = [];
    return {
        calls,
        trades,
        onBar: jest.fn(),
        execute: jest.fn((signal, bar) => {
            calls.push({ intent: signal.intent, side: signal.side, price: bar.close });
            if (signal.intent === "ENTER") {
                position = {
                    side: signal.side,
                    quantity: Number(signal.quantity || 1),
                    entryPrice: bar.close,
                    timestamp: bar.time,
                };
                return { ...position };
            }
            if (signal.intent === "EXIT" && position) {
                trades.push({ profit: 0, entryTime: position.timestamp, exitTime: bar.time });
                position = null;
            }
            return null;
        }),
        getPerformanceMetrics: () => ({ netProfit: 0, trades }),
        getAccount: () => ({ balance: 100, equity: 100 }),
        destroy: jest.fn(),
    };
}

function makeBars() {
    return [
        { time: 1000, open: 10, high: 10.2, low: 9.8, close: 10, volume: 1, symbol: "EURUSD" },
        { time: 2000, open: 10, high: 12, low: 9.9, close: 11, volume: 1, symbol: "EURUSD" },
        { time: 3000, open: 11, high: 11.2, low: 10.8, close: 11, volume: 1, symbol: "EURUSD" },
    ];
}

function makeRequest() {
    return {
        runId: "behavior-run",
        symbol: "EURUSD",
        timeframe: "1m",
        range: { mode: "points", points: 3 },
        initialCapital: 100,
    };
}

describe("SimulationRunner execution sequencing", () => {
    test("closes the current side before entering the opposite side", async () => {
        const execution = executionPort();
        const strategy = {
            onBar: (bar) => {
                if (bar.time === 1000) return { intent: "ENTER", side: "long", quantity: 1 };
                if (bar.time === 2000) return { intent: "ENTER", side: "short", quantity: 1 };
                if (bar.time === 3000) return { intent: "EXIT", quantity: 1 };
                return null;
            },
        };
        const runner = new SimulationRunner(makePorts(makeBars(), execution));
        await runner.run({ request: makeRequest(), strategy });
        expect(execution.calls.map((call) => [call.intent, call.side])).toEqual([
            ["ENTER", "long"],
            ["EXIT", undefined],
            ["ENTER", "short"],
            ["EXIT", ""],
        ]);
    });

    test.each([
        {
            name: "absolute take-profit",
            signal: { intent: "ENTER", side: "long", quantity: 1, tp: 11 },
            secondBar: { time: 2000, open: 10, high: 11.5, low: 9.9, close: 10.7, volume: 1, symbol: "EURUSD" },
            expectedExit: 11,
        },
        {
            name: "trailing stop",
            signal: { intent: "ENTER", side: "long", quantity: 1, trailPct: 10 },
            secondBar: { time: 2000, open: 11, high: 12, low: 10.5, close: 11, volume: 1, symbol: "EURUSD" },
            expectedExit: 10.8,
        },
    ])("applies $name protection before calling the strategy", async ({ signal, secondBar, expectedExit }) => {
        const bars = [makeBars()[0], secondBar];
        const execution = executionPort();
        const strategy = {
            onBar: (bar) => bar.time === 1000 ? signal : null,
        };
        const runner = new SimulationRunner(makePorts(bars, execution));
        await runner.run({
            request: { ...makeRequest(), range: { mode: "points", points: 2 } },
            strategy,
        });
        expect(execution.calls[1]).toEqual({ intent: "EXIT", side: undefined, price: expectedExit });
    });

    test("consumes a deferred entry through the public strategy port", async () => {
        const execution = executionPort();
        const strategy = {
            onBar: () => null,
            consumeDeferredSignal: jest.fn(() => ({ intent: "ENTER", side: "short", quantity: 1 })),
        };
        const runner = new SimulationRunner(makePorts(makeBars().slice(0, 1), execution));
        await runner.run({
            request: { ...makeRequest(), range: { mode: "points", points: 1 } },
            strategy,
        });
        expect(strategy.consumeDeferredSignal).toHaveBeenCalledWith("EURUSD");
        expect(execution.calls[0]).toEqual({ intent: "ENTER", side: "short", price: 10 });
    });
});
