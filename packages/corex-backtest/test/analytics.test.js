"use strict";

const { buildBacktestAnalytics } = require("corex-backtest");

const base = {
    meta: { id: "analytics-001" },
    initialCapital: 100,
    fallbackTimestamp: 1000,
};

describe("backtest analytics", () => {
    test("uses null profit factor when there are no losses", () => {
        const report = buildBacktestAnalytics({
            ...base,
            trades: [{ profit: 10, entryTime: 1000, exitTime: 2000 }],
        });
        expect(report.performance.profitFactor).toBeNull();
    });

    test("uses null profit factor when there are no trades", () => {
        const report = buildBacktestAnalytics({ ...base, trades: [] });
        expect(report.performance.profitFactor).toBeNull();
    });

    test("uses zero profit factor when there are losses but no gross profit", () => {
        const report = buildBacktestAnalytics({
            ...base,
            trades: [{ profit: -10, entryTime: 1000, exitTime: 2000 }],
        });
        expect(report.performance.profitFactor).toBe(0);
    });

    test("calculates gross profit / gross loss when both are present", () => {
        const report = buildBacktestAnalytics({
            ...base,
            trades: [{ profit: 20 }, { profit: -5 }],
        });
        expect(report.performance.profitFactor).toBe(4);
        expect(report.performance.netProfit).toBe(15);
    });

    test("builds equity, drawdown, underwater and return series", () => {
        const report = buildBacktestAnalytics({
            ...base,
            trades: [
                { profit: 10, entryTime: 1000, exitTime: 2000 },
                { profit: -5, entryTime: 2000, exitTime: 3000 },
            ],
        });
        expect(report.equityCurve).toEqual([
            { time: 1000, equity: 100 },
            { time: 2000, equity: 110 },
            { time: 3000, equity: 105 },
        ]);
        expect(report.analytics.drawdownCurve[2].drawdown).toBeCloseTo(-4.5454545, 6);
        expect(report.analytics.underwaterCurve[2].underwater).toBe(-5);
        expect(report.analytics.returns).toHaveLength(2);
        expect(report.performance.maxDrawdownPercent).toBeCloseTo(4.5454545, 6);
    });

    test("emits only finite numeric analytics and JSON null for undefined profit factor", () => {
        const report = buildBacktestAnalytics({ ...base, trades: [{ profit: 1 }] });
        const json = JSON.stringify(report);
        expect(json).not.toContain("Infinity");
        expect(json).not.toContain("NaN");
        expect(JSON.parse(json).performance.profitFactor).toBeNull();
    });

    test("omits raw trades when requested while retaining the count", () => {
        const report = buildBacktestAnalytics({
            ...base,
            trades: [{ profit: 1 }],
            includeTrades: false,
        });
        expect(report.trades).toEqual([]);
        expect(report.totalTradesCount).toBe(1);
        expect(report.performance.totalTrades).toBe(1);
    });
});
