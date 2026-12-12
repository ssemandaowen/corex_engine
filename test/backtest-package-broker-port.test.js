"use strict";

require("module-alias/register");

const { Strategy } = require("../packages/corex-strategy-engine");
const { resolveSpec } = require("../packages/corex-backtest");
const { SimulationRunner } = require("../packages/corex-backtest/src/sim/SimulationRunner");
const { createEngineBrokerPort } = require("../engine/adapters/backtest/packageBrokerPort");
const { createStrategyPort, sha256Hex } = require("../engine/adapters/backtest/packageStrategyPort");

const PIN = sha256Hex("source");

function bar(time, open, high, low, close) {
    return { time, open, high, low, close, volume: 1, symbol: "EURUSD" };
}

function spec(overrides = {}) {
    return {
        strategy: { id: "bt2-s4", sourceHash: PIN },
        market: { symbol: "EURUSD", timeframe: "1m", barsPerYear: 525600 },
        data: { kind: "dataset", datasetRef: { id: "d1", contentHash: "b".repeat(64) } },
        account: { initialCapital: 10000 },
        costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
        limits: { maxBars: 100, maxBytes: 1000, batchSize: 500, barBudgetMs: 10000, barBudgetStrikes: 5 },
        ...overrides
    };
}

function barSource(bars) {
    return {
        async *chunks() {
            const chunk = { length: bars.length };
            for (const field of ["time", "open", "high", "low", "close", "volume"]) {
                chunk[field] = Float64Array.from(bars, (item) => item[field]);
            }
            yield chunk;
        }
    };
}

describe("package execution adapter port (BT-2 S4)", () => {
    test("converts fractional commission to the driver percent contract", async () => {
        const port = createEngineBrokerPort();
        const adapter = await port.create(
            resolveSpec(spec({ costs: { commissionPct: 0.001, slippageBps: 10, spread: 0.2 } })),
            { runtimeId: "bt2-s4-costs", userId: "user-1" }
        );

        expect(adapter.driver.config).toMatchObject({
            commissionPct: 0.1,
            slippageBps: 10,
            spread: 0.2,
            partialExits: true
        });
        expect(adapter.strategyRuntime).toBe(adapter.driver);

        const first = bar(1000, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 10, symbol: "EURUSD" }, first);
        await adapter.onBar(bar(2000, 100, 111, 99, 110));
        adapter.execute({ intent: "EXIT", quantity: 10, symbol: "EURUSD" }, bar(2000, 100, 111, 99, 110));

        const trades = await adapter.getTrades();
        expect(trades).toHaveLength(1);
        expect(trades[0].exitPrice).toBeCloseTo(109.79, 8);
        expect(trades[0].netProfit).toBeCloseTo(93.8001, 8);
        expect(await adapter.getEquity()).toBeCloseTo(10093.8001, 8);
    });

    test("preserves a residual position across partial exits and allocates entry commission", async () => {
        const port = createEngineBrokerPort();
        const adapter = await port.create(
            resolveSpec(spec({ costs: { commissionPct: 0.001, slippageBps: 0, spread: 0 } })),
            { runtimeId: "bt2-s4-partial" }
        );

        const first = bar(1000, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 4, symbol: "EURUSD" }, first);
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(4);

        adapter.execute({ intent: "EXIT", quantity: 1, symbol: "EURUSD" }, bar(2000, 100, 101, 99, 100));
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(3);
        expect(adapter.driver.positions.get("EURUSD").commissionPaid).toBeCloseTo(0.3, 8);

        adapter.execute({ intent: "EXIT", quantity: 2, symbol: "EURUSD" }, bar(3000, 110, 111, 109, 110));
        expect(adapter.getPositionSnapshot().positions.EURUSD.quantity).toBe(1);

        adapter.execute({ intent: "EXIT", quantity: 1, symbol: "EURUSD" }, bar(4000, 100, 101, 99, 100));
        expect(adapter.getPositionSnapshot().openCount).toBe(0);

        const trades = await adapter.getTrades();
        expect(trades).toHaveLength(3);
        expect(trades.map((trade) => trade.quantity)).toEqual([1, 2, 1]);
        [-0.2, 19.58, -0.2].forEach((expected, index) => {
            expect(trades[index].netProfit).toBeCloseTo(expected, 8);
        });
        expect(await adapter.getEquity()).toBeCloseTo(10019.18, 8);
    });

    test("marks the residual position to market after a partial exit", async () => {
        const adapter = await createEngineBrokerPort().create(
            resolveSpec(spec()),
            { runtimeId: "bt2-s4-mtm" }
        );

        const first = bar(1000, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 2, symbol: "EURUSD" }, first);
        await adapter.onBar(bar(2000, 100, 111, 99, 110));
        expect(await adapter.getEquity()).toBe(10020);

        adapter.execute({ intent: "EXIT", quantity: 1, symbol: "EURUSD" }, bar(2000, 100, 111, 99, 110));
        expect(await adapter.getEquity()).toBe(10020);

        await adapter.onBar(bar(3000, 110, 111, 107, 108));
        expect(await adapter.getEquity()).toBe(10018);
        adapter.execute({ intent: "EXIT", quantity: 1, symbol: "EURUSD" }, bar(3000, 110, 111, 107, 108));
        expect(await adapter.getEquity()).toBe(10018);
    });

    test("applies spec protections through the single execution owner", async () => {
        const adapter = await createEngineBrokerPort().create(
            resolveSpec(spec({ protections: { stopLossPct: 5 } })),
            { runtimeId: "bt2-s4-protections" }
        );

        const first = bar(1000, 100, 101, 99, 100);
        await adapter.onBar(first);
        adapter.execute({ intent: "ENTER", side: "long", quantity: 1, symbol: "EURUSD" }, first);
        await adapter.onBar(bar(2000, 100, 101, 94, 96));

        const trades = await adapter.getTrades();
        expect(trades).toHaveLength(1);
        expect(trades[0].exitPrice).toBe(95);
        expect(adapter.getPositionSnapshot().openCount).toBe(0);
    });

    test("keeps the zero-cost trade path for full exits", async () => {
        class DifferentialStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-s4-diff", name: "BT2S4Diff", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
            }
            onBar(ctx, packet) {
                if (packet.time === 1000) return this.entryLong({ symbol: "EURUSD", quantity: 2, price: packet.close });
                if (packet.time === 3000) return this.exitAll({ symbol: "EURUSD", quantity: 2, price: packet.close });
                if (packet.time === 4000) return this.entryShort({ symbol: "EURUSD", quantity: 1, price: packet.close });
                if (packet.time === 5000) return this.exitAll({ symbol: "EURUSD", quantity: 1, price: packet.close });
                return null;
            }
        }

        const bars = [
            bar(1000, 100, 101, 99, 100),
            bar(2000, 100, 106, 96, 104),
            bar(3000, 104, 112, 103, 110),
            bar(4000, 110, 111, 108, 109),
            bar(5000, 109, 110, 105, 106)
        ];

        const packageStrategy = new DifferentialStrategy();
        const packageBroker = await createEngineBrokerPort().create(
            resolveSpec(spec()),
            { runtimeId: "bt2-s4-package" }
        );
        const packageStrategyAdapter = await createStrategyPort({
            loadStrategy: async () => ({ instance: packageStrategy, sourceHash: PIN, symbol: "EURUSD" })
        }).load({ id: "bt2-s4-diff", sourceHash: PIN }, {
            market: { symbol: "EURUSD" },
            broker: packageBroker
        });
        const packageResult = await new SimulationRunner().run({
            spec: {
                market: { symbol: "EURUSD", barsPerYear: 525600 },
                account: { initialCapital: 10000 },
                limits: { maxBars: 100, batchSize: 500, barBudgetMs: 10000, barBudgetStrikes: 5 }
            },
            barSource: barSource(bars),
            strategy: packageStrategyAdapter,
            broker: packageBroker,
            progress: async () => {}
        });

        await packageStrategyAdapter.destroy();
        await packageBroker.destroy();
        expect(packageResult.trades.map((trade) => ({
            entryTime: trade.entryTime,
            exitTime: trade.exitTime,
            direction: trade.direction || trade.side,
            entryPrice: Number(trade.entryPrice),
            exitPrice: Number(trade.exitPrice),
            quantity: Number(trade.quantity),
            netProfit: Number(trade.netProfit ?? trade.profit)
        }))).toEqual([
            { entryTime: 1000, exitTime: 3000, direction: "long", entryPrice: 100, exitPrice: 110, quantity: 2, netProfit: 20 },
            { entryTime: 4000, exitTime: 5000, direction: "short", entryPrice: 109, exitPrice: 106, quantity: 1, netProfit: 3 }
        ]);
    });

    test("rejects unsupported protection keys during spec resolution", () => {
        expect(() => resolveSpec(spec({ protections: { trailingStopLossPct: 2 } })))
            .toThrow(/Unsupported protection keys/);
        expect(() => resolveSpec(spec({ protections: { stopLossPct: 150 } })))
            .toThrow(/between 0 and 100/);
    });
});