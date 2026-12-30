"use strict";

jest.mock("@data", () => ({
    MarketFeed: {
        subscribe: jest.fn(),
        unsubscribe: jest.fn(),
        stop: jest.fn()
    },
    providerPluginRegistry: {}
}));

const RuntimeLifecycle = require("../core/runtime/RuntimeLifecycle");
const { Strategy } = require("corex-strategy-engine");

const BARS = [
    { time: 60_000, open: 1.1, high: 1.12, low: 1.09, close: 1.11, volume: 1 },
    { time: 120_000, open: 1.11, high: 1.13, low: 1.1, close: 1.12, volume: 1 },
    { time: 180_000, open: 1.12, high: 1.14, low: 1.11, close: 1.13, volume: 1 }
];

function makeStrategy() {
    return {
        timeframe: "1m",
        lookback: 3,
        onStart: jest.fn(),
        onBar: jest.fn(),
        onTick: jest.fn(),
        _ensureInitialized: jest.fn(),
        dataManager: { ingestBar: jest.fn() },
        _indicatorManager: { updateIndicators: jest.fn() }
    };
}

function makeLifecycle() {
    return new RuntimeLifecycle({ connectionResolver: {}, pluginRegistry: {} });
}

const PROFILE = { runtimeId: "u::s::EURUSD::PAPER", symbol: "EURUSD" };

describe("RuntimeLifecycle warmup pre-roll (R2)", () => {
    test("ingests each warmup bar and advances indicators through the completed-bar path", async () => {
        const strategy = makeStrategy();
        const provider = { fetchHistory: jest.fn(async () => BARS) };
        const lifecycle = makeLifecycle();

        const ok = await lifecycle._warmup(
            strategy, PROFILE, provider, null, { connectorType: "oanda" }
        );

        expect(ok).toBe(true);
        expect(strategy._ensureInitialized).toHaveBeenCalledTimes(1);
        expect(strategy.dataManager.ingestBar).toHaveBeenCalledTimes(BARS.length);
        expect(strategy._indicatorManager.updateIndicators).toHaveBeenCalledTimes(BARS.length);
        expect(strategy.onStart).not.toHaveBeenCalled();
        expect(strategy.onBar).not.toHaveBeenCalled();
        expect(strategy.onTick).not.toHaveBeenCalled();
    });

    test("a provider failure cold-starts with a typed diagnostic and no ReferenceError", async () => {
        const strategy = makeStrategy();
        const provider = {
            fetchHistory: jest.fn(async () => {
                const err = new Error("provider exploded");
                err.code = "PROVIDER_REQUEST_ERROR";
                throw err;
            })
        };
        const lifecycle = makeLifecycle();

        await expect(
            lifecycle._warmup(strategy, PROFILE, provider, null, null)
        ).resolves.toBe(false);
        expect(strategy.dataManager.ingestBar).not.toHaveBeenCalled();
    });

    test("onStart fires once after warmup and before the first data hook", async () => {
        class OrderedStrategy extends Strategy {
            constructor() {
                super({ runtimeId: "ordered", symbols: ["EURUSD"], timeframe: "1m", lookback: 3 });
                this.order = [];
            }
            onStart() { this.order.push("onStart"); }
            onBar() { this.order.push("onBar"); return null; }
            onTick() { this.order.push("onTick"); return null; }
        }

        const strategy = new OrderedStrategy();
        const provider = { fetchHistory: jest.fn(async () => BARS) };
        const lifecycle = makeLifecycle();

        const ok = await lifecycle._warmup(strategy, PROFILE, provider, null, { connectorType: "oanda" });

        expect(ok).toBe(true);
        expect(strategy.order).toEqual([]);

        strategy.onMarketData({
            symbol: "EURUSD",
            time: 240_000,
            open: 1.13,
            high: 1.15,
            low: 1.12,
            close: 1.14,
            volume: 1
        }, { source: "bar" });

        expect(strategy.order).toEqual(["onStart", "onBar"]);

        strategy.onMarketData({
            symbol: "EURUSD",
            time: 240_500,
            open: 1.14,
            high: 1.145,
            low: 1.135,
            close: 1.14,
            volume: 1
        }, { source: "bar" });

        expect(strategy.order).toEqual(["onStart", "onBar", "onBar"]);
    });

    test("partial history is not successful warmup", async () => {
        const strategy = makeStrategy();
        strategy.lookback = 5;
        const provider = { fetchHistory: jest.fn(async () => BARS) };
        const lifecycle = makeLifecycle();

        await expect(
            lifecycle._warmup(strategy, { ...PROFILE, symbol: "EURUSD" }, provider, null, null)
        ).resolves.toBe(false);
        expect(strategy.dataManager.ingestBar).toHaveBeenCalledTimes(BARS.length);
    });

    test("honors abort without ingesting bars", async () => {
        const strategy = makeStrategy();
        const controller = new AbortController();
        const provider = { fetchHistory: jest.fn(() => new Promise(() => {})) };
        const lifecycle = makeLifecycle();

        const pending = lifecycle._warmup(
            strategy, PROFILE, provider, controller.signal, null
        );
        controller.abort();

        await expect(pending).resolves.toBe(false);
        expect(strategy.dataManager.ingestBar).not.toHaveBeenCalled();
    });
});
