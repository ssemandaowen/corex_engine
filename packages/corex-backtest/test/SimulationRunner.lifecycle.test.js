"use strict";

const { SimulationRunner } = require("corex-backtest");

function makeBars(count = 2) {
    return Array.from({ length: count }, (_, index) => ({
        time: 1000 + index * 60000,
        open: 10,
        high: 12,
        low: 8,
        close: 10.5,
        volume: 1,
        symbol: "EURUSD",
    }));
}

function makeExecution() {
    const calls = [];
    return {
        calls,
        onBar: jest.fn(),
        execute: jest.fn((signal, bar) => {
            calls.push({ intent: signal.intent, close: bar.close });
            if (signal.intent === "ENTER") {
                return { side: signal.side, quantity: signal.quantity, entryPrice: bar.close };
            }
            return null;
        }),
        getPerformanceMetrics: () => ({ trades: [], netProfit: 0 }),
        getAccount: () => ({ balance: 100, equity: 100 }),
        destroy: jest.fn(),
    };
}

function makeRequest(overrides = {}) {
    return {
        runId: "lifecycle-run",
        symbol: "EURUSD",
        timeframe: "1m",
        range: { mode: "points", points: 2 },
        initialCapital: 100,
        ...overrides,
    };
}

describe("SimulationRunner lifecycle and global risk controls", () => {
    test.each([
        { label: "global stop-loss percentage", risk: { stopLossPct: 10 }, expectedPrice: 9.45 },
        { label: "global take-profit percentage", risk: { takeProfitPct: 10 }, expectedPrice: 11.55 },
    ])("applies $label before strategy evaluation", async ({ risk, expectedPrice }) => {
        const execution = makeExecution();
        const strategy = {
            onBar: jest.fn((bar) => bar.time === 1000
                ? { intent: "ENTER", side: "long", quantity: 1 }
                : null),
        };
        const runner = new SimulationRunner({
            barSource: { loadBars: async () => makeBars() },
            executionFactory: { create: async () => execution },
            clock: { now: () => 1000 },
        });

        await runner.run({ request: makeRequest({ risk }), strategy });

        expect(execution.calls[1].intent).toBe("EXIT");
        expect(execution.calls[1].close).toBeCloseTo(expectedPrice, 8);
        expect(strategy.onBar).toHaveBeenCalledTimes(2);
    });

    test("runs strategy lifecycle hooks and publishes deterministic progress timestamps", async () => {
        const execution = makeExecution();
        const events = [];
        const lifecycle = [];
        const runner = new SimulationRunner({
            barSource: { loadBars: async () => makeBars() },
            executionFactory: { create: async () => execution },
            clock: { now: () => 1000 },
            progress: { publish: (event) => events.push(event) },
        });
        const strategy = {
            onStart: jest.fn(() => lifecycle.push("start")),
            onBar: jest.fn(() => null),
            onStop: jest.fn((context) => lifecycle.push(context.status)),
        };

        await runner.run({ request: makeRequest(), strategy });

        expect(lifecycle).toEqual(["start", "COMPLETED"]);
        expect(events.length).toBeGreaterThan(0);
        expect(events.every((event) => event.timestamp === 1000)).toBe(true);
        expect(events[events.length - 1]).toMatchObject({ stage: "BACKTEST_COMPLETE", progress: 100 });
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });

    test("checks cancellation after yielding at the configured batch boundary", async () => {
        const controller = new AbortController();
        const execution = makeExecution();
        execution.onBar.mockImplementation(() => {
            if (execution.onBar.mock.calls.length === 500) controller.abort();
        });
        const strategy = { onBar: jest.fn(() => null) };
        const runner = new SimulationRunner({
            barSource: { loadBars: async () => makeBars(501) },
            executionFactory: { create: async () => execution },
            clock: { now: () => 1000 },
        });

        await expect(runner.run({
            request: makeRequest({ range: { mode: "points", points: 501 } }),
            strategy,
            signal: controller.signal,
        })).rejects.toMatchObject({ code: "JOB_CANCELLED" });

        expect(strategy.onBar).toHaveBeenCalledTimes(500);
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });
});
