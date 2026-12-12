"use strict";

/**
 * Production execution-path characterization.
 *
 * These assertions were originally captured by diffing the retired
 * BacktestManager against the package runner. With the manager retired they
 * pin the package path directly: fills, protections, deferred same-bar flips
 * and mark-to-market equity must stay stable.
 */

require("module-alias/register");

const { Strategy } = require("../packages/corex-strategy-engine");
const { resolveSpec } = require("../packages/corex-backtest");
const { SimulationRunner } = require("../packages/corex-backtest/src/sim/SimulationRunner");
const { createEngineBrokerPort } = require("../engine/adapters/backtest/packageBrokerPort");
const { createStrategyPort, sha256Hex } = require("../engine/adapters/backtest/packageStrategyPort");

const PIN = sha256Hex("diff-source");

const BARS = [
    { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
    { time: 2000, open: 100, high: 106, low: 96, close: 104, volume: 10 },
    { time: 3000, open: 104, high: 112, low: 103, close: 110, volume: 10 },
    { time: 4000, open: 110, high: 111, low: 108, close: 109, volume: 10 },
    { time: 5000, open: 109, high: 110, low: 105, close: 106, volume: 10 }
].map((bar) => ({ ...bar, symbol: "EURUSD" }));

class DifferentialStrategy extends Strategy {
    constructor() {
        super({
            id: "bt2-real-differential",
            name: "BT2RealDifferential",
            symbols: ["EURUSD"],
            timeframe: "1m",
            lookback: 2
        });
    }

    onBar(ctx, bar) {
        if (bar.time === 1000) return this.entryLong({ symbol: "EURUSD", quantity: 2, price: bar.close });
        if (bar.time === 3000) return this.exitAll({ symbol: "EURUSD", quantity: 2, price: bar.close });
        if (bar.time === 4000) return this.entryShort({ symbol: "EURUSD", quantity: 1, price: bar.close });
        if (bar.time === 5000) return this.exitAll({ symbol: "EURUSD", quantity: 1, price: bar.close });
        return null;
    }
}

function spec(overrides = {}) {
    return resolveSpec({
        strategy: { id: "bt2-real-differential", sourceHash: PIN },
        market: { symbol: "EURUSD", timeframe: "1m", barsPerYear: 252 },
        data: { kind: "dataset", datasetRef: { id: "d1", contentHash: "b".repeat(64) } },
        account: { initialCapital: 10000 },
        costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
        protections: { stopLossPct: 0, takeProfitPct: 0 },
        limits: {
            maxBars: 100,
            maxBytes: 1024,
            batchSize: 500,
            barBudgetMs: 10000,
            barBudgetStrikes: 5
        },
        ...overrides
    });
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

async function run(instance, bars, brokerSpec = spec()) {
    const broker = await createEngineBrokerPort().create(brokerSpec, { runtimeId: "bt2-diff-package" });
    const strategy = await createStrategyPort({
        loadStrategy: async () => ({ instance, sourceHash: PIN, symbol: "EURUSD" })
    }).load({ id: brokerSpec.strategy.id, sourceHash: PIN }, {
        market: { symbol: "EURUSD" },
        broker
    });
    try {
        const result = await new SimulationRunner().run({
            spec: brokerSpec,
            barSource: makeBarSource(bars),
            strategy,
            broker,
            progress: async () => {}
        });
        const snapshot = broker.getPositionSnapshot();
        return { result, snapshot };
    } finally {
        await strategy.destroy();
        await broker.destroy();
    }
}

function projectTrades(trades) {
    return trades.map((trade) => ({
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        direction: trade.direction || trade.side,
        entryPrice: Number(trade.entryPrice),
        exitPrice: Number(trade.exitPrice),
        quantity: Number(trade.quantity),
        netProfit: Number(trade.netProfit ?? trade.profit)
    }));
}

describe("package execution path characterization", () => {
    test("runs a real Strategy instance through the production adapters", async () => {
        const { result } = await run(new DifferentialStrategy(), BARS);

        expect(projectTrades(result.trades)).toEqual([
            {
                entryTime: 1000,
                exitTime: 3000,
                direction: "long",
                entryPrice: 100,
                exitPrice: 110,
                quantity: 2,
                netProfit: 20
            },
            {
                entryTime: 4000,
                exitTime: 5000,
                direction: "short",
                entryPrice: 109,
                exitPrice: 106,
                quantity: 1,
                netProfit: 3
            }
        ]);
        expect(result.barsProcessed).toBe(BARS.length);
    });

    test("keeps absolute-protection priority with a real Strategy instance", async () => {
        class ProtectionStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-protection", name: "BT2Protection", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
            }
            onBar(ctx, bar) {
                if (bar.time === 1000) {
                    return this.entryLong({ symbol: "EURUSD", quantity: 1, price: bar.close, sl: 95, tp: 105 });
                }
                return null;
            }
        }

        const bars = [
            { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 1, symbol: "EURUSD" },
            { time: 2000, open: 100, high: 110, low: 90, close: 102, volume: 1, symbol: "EURUSD" }
        ];
        const { result, snapshot } = await run(new ProtectionStrategy(), bars);

        expect(result.trades[0].exitPrice).toBe(95);
        expect(snapshot.openCount).toBe(0);
    });

    test("keeps deferred same-bar flip ordering with a real Strategy instance", async () => {
        class FlipStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-flip", name: "BT2Flip", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
            }
            onBar(ctx, bar) {
                if (bar.time === 1000) {
                    return this.entryLong({ symbol: "EURUSD", quantity: 1, price: bar.close });
                }
                if (bar.time === 2000) {
                    return this.flipToShort({ symbol: "EURUSD", quantity: 2, price: bar.close });
                }
                return null;
            }
        }

        const bars = [
            { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 1, symbol: "EURUSD" },
            { time: 2000, open: 100, high: 102, low: 98, close: 101, volume: 1, symbol: "EURUSD" }
        ];
        const { result, snapshot } = await run(new FlipStrategy(), bars);

        expect(result.trades).toHaveLength(1);
        expect(result.trades[0].direction).toBe("long");
        expect(snapshot.positions.EURUSD).toMatchObject({ side: "short", quantity: 2 });
    });

    test("marks an open position to market without inventing a closed trade", async () => {
        class OpenPositionStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-open-position", name: "BT2OpenPosition", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
            }
            onBar(ctx, bar) {
                if (bar.time === 1000) {
                    return this.entryLong({ symbol: "EURUSD", quantity: 2, price: bar.close });
                }
                return null;
            }
        }

        const bars = [
            { time: 1000, open: 100, high: 101, low: 99, close: 100, volume: 1, symbol: "EURUSD" },
            { time: 2000, open: 100, high: 112, low: 100, close: 110, volume: 1, symbol: "EURUSD" }
        ];
        const { result, snapshot } = await run(new OpenPositionStrategy(), bars);

        expect(result.trades).toHaveLength(0);
        expect(snapshot.positions.EURUSD).toMatchObject({ side: "long", quantity: 2 });
        expect(result.metrics.endingEquity).toBe(10020);
    });
});
