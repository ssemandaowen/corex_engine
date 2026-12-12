"use strict";

const BacktestDriver = require("../packages/corex-broker-contract/src/drivers/BacktestDriver");
const { SimulationRunner } = require("../packages/corex-backtest/src/sim/SimulationRunner");
const { ExecutionAdapter } = require("../packages/corex-backtest/src/index");
const { createStrategyPort } = require("../engine/adapters/backtest/packageStrategyPort");

function makeBars() {
    return [
        { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
        { time: 2000, open: 100, high: 106, low: 96, close: 104, volume: 10 },
        { time: 3000, open: 104, high: 112, low: 103, close: 110, volume: 10 },
        { time: 4000, open: 110, high: 111, low: 108, close: 109, volume: 10 },
        { time: 5000, open: 109, high: 110, low: 105, close: 106, volume: 10 }
    ].map((bar) => ({ ...bar, symbol: "EURUSD" }));
}

function makeStrategy() {
    const signals = [
        { intent: "ENTER", side: "long", quantity: 2, sl: 95, tp: 110, symbol: "EURUSD" },
        null,
        null,
        { intent: "ENTER", side: "short", quantity: 1, symbol: "EURUSD" },
        { intent: "EXIT", side: "short", quantity: 1, symbol: "EURUSD" }
    ];
    let index = 0;
    return {
        symbols: ["EURUSD"],
        onBar: jest.fn(() => signals[index++] || null)
    };
}

function makeDriver() {
    const driver = new BacktestDriver({
        runtimeId: "bt-parity",
        symbol: "EURUSD",
        initialCash: 10000,
        brokerConfig: { commissionPct: 0, slippageBps: 0, spread: 0 }
    });
    driver._ready = true;
    return driver;
}

function makeBarSource(bars) {
    return {
        async *chunks() {
            const chunk = { length: bars.length };
            for (const field of ["time", "open", "high", "low", "close", "volume"]) {
                chunk[field] = Float64Array.from(bars, (bar) => bar[field]);
            }
            yield chunk;
        }
    };
}

const config = {
    symbol: "EURUSD",
    initialCapital: 10000,
    stopLossPct: 0,
    takeProfitPct: 0,
    barBudgetMs: 10000,
    barBudgetStrikes: 5,
    batchSize: 500
};

function tradeProjection(trades) {
    return trades.map((trade) => ({
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        direction: trade.direction || trade.side,
        entryPrice: trade.entryPrice,
        exitPrice: trade.exitPrice,
        quantity: trade.quantity,
        profit: trade.profit ?? trade.netProfit,
        commissionPaid: trade.commissionPaid ?? trade.commission
    }));
}

test("engine adapters reproduce the captured zero-cost legacy trade path", async () => {
    const bars = makeBars();
    const packageDriver = makeDriver();
    const execution = new ExecutionAdapter(packageDriver, config);
    const strategy = await createStrategyPort({
        loadStrategy: async () => ({ instance: makeStrategy(), symbol: "EURUSD" })
    }).load({}, { market: { symbol: "EURUSD" }, broker: execution });
    const spec = {
        market: { symbol: "EURUSD", barsPerYear: 252 },
        account: { initialCapital: 10000 },
        limits: {
            maxBars: 100,
            batchSize: 500,
            barBudgetMs: 10000,
            barBudgetStrikes: 5
        }
    };

    const result = await new SimulationRunner().run({
        spec,
        barSource: makeBarSource(bars),
        strategy,
        broker: execution,
        progress: async () => {}
    });

    expect(tradeProjection(result.trades)).toEqual([
        {
            entryTime: 1000,
            exitTime: 3000,
            direction: "long",
            entryPrice: 100,
            exitPrice: 110,
            quantity: 2,
            profit: 20,
            commissionPaid: 0
        },
        {
            entryTime: 4000,
            exitTime: 5000,
            direction: "short",
            entryPrice: 109,
            exitPrice: 106,
            quantity: 1,
            profit: 3,
            commissionPaid: 0
        }
    ]);
    expect(result.barsProcessed).toBe(bars.length);
});
