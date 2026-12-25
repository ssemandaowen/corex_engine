"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { SimulationRunner, ArrayBarSource } = require("corex-backtest");

const BT0C_GOLDEN = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, "../../../plans/Audit/BT-0c-local-output.json"),
    "utf8"
)).repeatComparison.firstRun;

function barsFromCloses(closes, start = 1767225600000) {
    return closes.map((close, index) => ({
        time: start + index * 60000,
        open: close - 0.00002,
        high: close + 0.00003,
        low: close - 0.00005,
        close,
        volume: 100,
        symbol: "EURUSD",
    }));
}

function makeExecution(initialCapital = 10000) {
    let lastBar = null;
    let position = null;
    let balance = initialCapital;
    const trades = [];
    const equityCurve = [{ time: 1767225600000, equity: initialCapital }];
    const execution = {
        onBar: jest.fn(async (bar) => { lastBar = bar; }),
        execute: jest.fn((signal, bar) => {
            if (signal.intent === "ENTER") {
                const fillPrice = Number(bar.close);
                position = {
                    side: signal.side,
                    quantity: Number(signal.quantity || 1000),
                    entryPrice: fillPrice,
                    timestamp: bar.time,
                };
                return { ...position };
            }
            if (signal.intent === "EXIT" && position) {
                const exitPrice = Number(bar.close);
                const pnl = position.side === "long"
                    ? (exitPrice - position.entryPrice) * position.quantity
                    : (position.entryPrice - exitPrice) * position.quantity;
                balance += pnl;
                const trade = {
                    direction: position.side,
                    entryPrice: position.entryPrice,
                    exitPrice,
                    quantity: position.quantity,
                    entryTime: position.timestamp,
                    exitTime: bar.time,
                    profit: pnl,
                    profitPct: (pnl / (position.entryPrice * position.quantity)) * 100,
                    symbol: "EURUSD",
                    commissionPaid: 0,
                };
                trades.push(trade);
                equityCurve.push({ time: bar.time, equity: balance });
                position = null;
                return { ...trade };
            }
            return null;
        }),
        getPerformanceMetrics: jest.fn(() => {
            const returns = trades.map((trade) => trade.profitPct / 100).filter((value) => value !== 0);
            const mean = returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : 0;
            const sumSq = returns.reduce((sum, value) => sum + (value * value), 0);
            const variance = returns.length ? Math.max(0, (sumSq / returns.length) - (mean * mean)) : 0;
            const std = Math.sqrt(variance);
            return {
                netProfit: balance - initialCapital,
                maxDrawdownPercent: 0,
                sharpeRatio: std > 0 ? (mean / std) * Math.sqrt(252) : 0,
                trades: trades.map((trade) => ({ ...trade })),
                equityCurve: equityCurve.map((point) => ({ ...point })),
            };
        }),
        getAccount: jest.fn(() => ({ balance, equity: balance, currency: "USD" })),
        destroy: jest.fn(async () => undefined),
    };
    return { execution, trades, getLastBar: () => lastBar };
}

function makePorts({ bars, execution, clock, progress } = {}) {
    return {
        barSource: { loadBars: jest.fn(async () => bars) },
        executionFactory: { create: jest.fn(async () => execution) },
        clock: clock || { now: jest.fn(() => 1767225600000) },
        ...(progress ? { progress } : {}),
    };
}

function request(overrides = {}) {
    return {
        runId: "bt2-run-001",
        symbol: "EURUSD",
        timeframe: "1m",
        range: { mode: "points", points: 120 },
        initialCapital: 10000,
        ...overrides,
    };
}

describe("SimulationRunner", () => {
    test("matches the BT-0c deterministic fixture apart from the corrected no-loss profit factor", async () => {
        const bars = barsFromCloses(Array.from({ length: 120 }, (_, index) =>
            Number((1.1 + index * 0.0001).toFixed(5))
        ));
        const { execution, trades } = makeExecution();
        const strategy = {
            id: "bt-0c-golden-strategy",
            name: "BT-0c Golden Strategy",
            onBar: jest.fn((bar) => {
                const index = Math.round((bar.time - 1767225600000) / 60000);
                if (index % 20 === 1) return { intent: "ENTER", side: "long", quantity: 1000 };
                if (index % 20 === 6) return { intent: "EXIT", side: "long", quantity: 1000 };
                return null;
            }),
        };
        const runner = new SimulationRunner({
            barSource: new ArrayBarSource(bars),
            executionFactory: { create: jest.fn(async () => execution) },
            clock: { now: jest.fn(() => 1767225600000) },
        });

        const runRequest = request({ runId: "bt-0c-golden-run", strategyId: "bt-0c-golden-strategy" });
        const report = await runner.run({ request: runRequest, strategy });
        const { execution: secondExecution } = makeExecution();
        const secondReport = await new SimulationRunner({
            barSource: new ArrayBarSource(bars),
            executionFactory: { create: jest.fn(async () => secondExecution) },
            clock: { now: jest.fn(() => 1767225600000) },
        }).run({ request: runRequest, strategy });

        expect(secondReport.meta).toEqual(report.meta);
        expect(secondReport.performance).toEqual(report.performance);
        expect(secondReport.equityCurve).toEqual(report.equityCurve);
        expect(secondReport.trades).toEqual(report.trades);

        const performanceFields = [
            "netProfit", "roiPercent", "maxDrawdownPercent", "totalTrades", "winRate",
            "sharpeRatio", "profitFactor", "grossProfit", "grossLoss", "avgWin",
            "avgLoss", "expectancy", "totalCommission",
        ];
        const projected = {
            meta: {
                id: report.meta.id,
                strategyId: report.meta.strategyId,
                strategyName: report.meta.strategyName,
                symbol: report.meta.symbol,
                timeframe: report.meta.timeframe,
            },
            performance: Object.fromEntries(performanceFields.map((key) => [key, report.performance[key] ?? null])),
            equityCurve: report.equityCurve.map((point) => ({ time: point.time, equity: point.equity })),
            trades: report.trades.map((trade) => ({
                direction: trade.direction ?? null,
                entryPrice: trade.entryPrice ?? null,
                exitPrice: trade.exitPrice ?? null,
                quantity: trade.quantity ?? null,
                profit: trade.profit ?? null,
                profitPct: trade.profitPct ?? null,
                entryTime: trade.entryTime ?? null,
                exitTime: trade.exitTime ?? null,
                symbol: trade.symbol ?? null,
                commissionPaid: trade.commissionPaid ?? null,
            })),
        };
        const expected = {
            meta: {
                id: BT0C_GOLDEN.meta.id,
                strategyId: BT0C_GOLDEN.meta.strategyId,
                strategyName: BT0C_GOLDEN.meta.strategyName,
                symbol: BT0C_GOLDEN.meta.symbol,
                timeframe: BT0C_GOLDEN.meta.timeframe,
            },
            performance: { ...BT0C_GOLDEN.performance, profitFactor: null },
            equityCurve: BT0C_GOLDEN.equityCurve,
            trades: BT0C_GOLDEN.trades,
        };

        expect(trades).toHaveLength(6);
        expect(projected).toEqual(expected);
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });

    test("stably orders bars before simulation without mutating the source array", async () => {
        const ordered = barsFromCloses([1.1, 1.2, 1.3]);
        const sourceBars = [ordered[2], ordered[0], ordered[1]];
        const original = sourceBars.map((bar) => ({ ...bar }));
        const { execution } = makeExecution();
        const seen = [];
        const runner = new SimulationRunner(makePorts({ bars: sourceBars, execution }));
        await runner.run({
            request: request({ range: { mode: "points", points: 3 } }),
            strategy: { onBar: (bar) => { seen.push(bar.time); return null; } },
        });
        expect(seen).toEqual(ordered.map((bar) => bar.time));
        expect(sourceBars).toEqual(original);
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });

    test("applies an absolute stop loss before the strategy decision", async () => {
        const bars = [
            { time: 1000, open: 10, high: 10.2, low: 9.9, close: 10, volume: 1, symbol: "EURUSD" },
            { time: 2000, open: 10, high: 10.1, low: 9.4, close: 9.8, volume: 1, symbol: "EURUSD" },
        ];
        const { execution } = makeExecution(100);
        const strategy = {
            onBar: jest.fn((bar) => bar.time === 1000
                ? { intent: "ENTER", side: "long", quantity: 1, sl: 9.5 }
                : null),
        };
        const runner = new SimulationRunner(makePorts({ bars, execution }));
        const report = await runner.run({ request: request({ initialCapital: 100, range: { mode: "points", points: 2 } }), strategy });
        expect(execution.execute).toHaveBeenLastCalledWith(
            { intent: "EXIT", symbol: "EURUSD", quantity: 1 },
            expect.objectContaining({ close: 9.5 })
        );
        expect(report.performance.totalTrades).toBe(1);
    });

    test("checks cancellation between bars and still destroys execution", async () => {
        const controller = new AbortController();
        const bars = barsFromCloses([1.1, 1.2, 1.3]);
        const { execution } = makeExecution();
        const strategy = {
            onBar: jest.fn(() => {
                controller.abort();
                return null;
            }),
        };
        const runner = new SimulationRunner(makePorts({ bars, execution }));
        await expect(runner.run({ request: request({ range: { mode: "points", points: 3 } }), strategy, signal: controller.signal }))
            .rejects.toMatchObject({ code: "JOB_CANCELLED" });
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });

    test("does not let progress sink failures interrupt a run", async () => {
        const bars = barsFromCloses([1.1, 1.2]);
        const { execution } = makeExecution();
        const runner = new SimulationRunner(makePorts({
            bars,
            execution,
            progress: { publish: jest.fn(() => { throw new Error("sink unavailable"); }) },
        }));
        const report = await runner.run({
            request: request({ range: { mode: "points", points: 2 } }),
            strategy: { onBar: () => null },
        });
        expect(report.performance.totalTrades).toBe(0);
    });

    test("enforces configured consecutive bar-budget strikes using the injected clock", async () => {
        const bars = barsFromCloses([1.1]);
        const { execution } = makeExecution();
        let timestamp = 1000;
        const runner = new SimulationRunner(makePorts({
            bars,
            execution,
            clock: { now: jest.fn(() => { timestamp += 100; return timestamp; }) },
        }));
        await expect(runner.run({
            request: request({
                range: { mode: "points", points: 1 },
                limits: { barBudgetMs: 10, barBudgetStrikes: 1 },
            }),
            strategy: { onBar: () => null },
        })).rejects.toMatchObject({ code: "STRATEGY_QUOTA_EXCEEDED" });
        expect(execution.destroy).toHaveBeenCalledTimes(1);
    });

    test("reports cleanup failures when there is no earlier run failure", async () => {
        const bars = barsFromCloses([1.1]);
        const { execution } = makeExecution();
        execution.destroy.mockRejectedValue(new Error("cleanup failed"));
        const runner = new SimulationRunner(makePorts({ bars, execution }));
        await expect(runner.run({
            request: request({ range: { mode: "points", points: 1 } }),
            strategy: { onBar: () => null },
        })).rejects.toMatchObject({ code: "EXECUTION_DESTROY_FAILED" });
    });

    test("preserves the primary simulation failure when cleanup also fails", async () => {
        const bars = barsFromCloses([1.1]);
        const { execution } = makeExecution();
        execution.destroy.mockRejectedValue(new Error("cleanup failed"));
        const runner = new SimulationRunner(makePorts({ bars, execution }));
        await expect(runner.run({
            request: request({ range: { mode: "points", points: 1 } }),
            strategy: { onBar: () => { throw new Error("strategy failed"); } },
        })).rejects.toThrow("strategy failed");
    });
});
