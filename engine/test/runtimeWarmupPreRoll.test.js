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
const StrategyDataManager = require("corex-strategy-engine/src/StrategyDataManager");

const BARS = [
    { time: 60_000, open: 1.1, high: 1.12, low: 1.09, close: 1.11, volume: 1 },
    { time: 120_000, open: 1.11, high: 1.13, low: 1.1, close: 1.12, volume: 1 },
    { time: 180_000, open: 1.12, high: 1.14, low: 1.11, close: 1.13, volume: 1 }
];

function makeStrategy() {
    return {
        timeframe: "1m",
        tfMs: 60_000,
        lookback: 3,
        onStart: jest.fn(),
        onBar: jest.fn(),
        onTick: jest.fn(),
        _ensureInitialized: jest.fn(),
        dataManager: { ingestBar: jest.fn(() => ({})) },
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

    test("moves the forming historical candle into the live active candle without counting it as warmup", async () => {
        const now = 240_500;
        const dateNow = jest.spyOn(Date, "now").mockReturnValue(now);
        try {
            const strategy = makeStrategy();
            strategy.tfMs = 60_000;
            strategy.dataManager = new StrategyDataManager({ symbols: ["EURUSD"], maxHistory: 10 });
            const ingestSpy = jest.spyOn(strategy.dataManager, "ingestBar");
            const seedSpy = jest.spyOn(strategy.dataManager, "seedActiveCandle");
            const bars = [
                ...BARS,
                { time: 240_000, open: 1.13, high: 1.15, low: 1.12, close: 1.14, volume: 2 }
            ];
            const provider = { fetchHistory: jest.fn(async () => bars) };
            const lifecycle = makeLifecycle();

            const ok = await lifecycle._warmup(strategy, PROFILE, provider, null, null);

            expect(ok).toBe(true);
            expect(provider.fetchHistory).toHaveBeenCalledWith(expect.objectContaining({ outputsize: 4 }));
            expect(ingestSpy).toHaveBeenCalledTimes(3);
            expect(seedSpy).toHaveBeenCalledTimes(1);
            expect(strategy.dataManager.getLookbackWindow("EURUSD")).toHaveLength(3);
            expect(strategy.dataManager.getActiveCandle("EURUSD")).toEqual({
                time: 240_000, open: 1.13, high: 1.15, low: 1.12, close: 1.14, volume: 2
            });
            expect(strategy.dataManager.discardNextActiveCandle).toBe(false);
            expect(strategy._indicatorManager.updateIndicators).toHaveBeenCalledTimes(3);
        } finally {
            dateNow.mockRestore();
        }
    });

    test("marks the first live-built candle for discard when history has no forming candle", async () => {
        const dateNow = jest.spyOn(Date, "now").mockReturnValue(240_500);
        try {
            const strategy = makeStrategy();
            strategy.dataManager = new StrategyDataManager({ symbols: ["EURUSD"], maxHistory: 10 });
            const provider = { fetchHistory: jest.fn(async () => BARS) };
            const lifecycle = makeLifecycle();

            await expect(lifecycle._warmup(strategy, PROFILE, provider, null, null)).resolves.toBe(true);

            expect(strategy.dataManager.getActiveCandle("EURUSD")).toBeNull();
            expect(strategy.dataManager.discardNextActiveCandle).toBe(true);
        } finally {
            dateNow.mockRestore();
        }
    });

    test("indicator initialization errors fail warmup instead of cold-starting the runtime", async () => {
        const strategy = makeStrategy();
        strategy._ensureInitialized = jest.fn(() => {
            const error = new Error("Indicator 'macd' failed to initialize: invalid MACD period");
            error.code = "INDICATOR_INITIALIZATION_FAILED";
            throw error;
        });
        const provider = { fetchHistory: jest.fn(async () => BARS) };
        const lifecycle = makeLifecycle();

        await expect(lifecycle._warmup(strategy, PROFILE, provider, null, null))
            .rejects.toThrow(/Indicator 'macd' failed to initialize/);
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

    test("rejects a multi-symbol strategy before reserving or booting a runtime", async () => {
        const strategy = { symbols: ["EURUSD", "BTCUSD"] };
        const lifecycle = makeLifecycle();

        await expect(lifecycle.boot({
            runtimeId: "multi-symbol-runtime",
            strategyInstance: strategy,
            profile: {
                ...PROFILE,
                runtimeId: "multi-symbol-runtime",
                mode: "PAPER",
                accountId: "account-a",
                userId: "user-a",
                riskSettingsSnapshot: { maxDrawdownPct: 10 }
            }
        })).rejects.toThrow("MULTI_SYMBOL_RUNTIME_UNSUPPORTED");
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
