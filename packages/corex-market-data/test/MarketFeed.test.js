"use strict";

const { bus, EVENTS } = require("@events/bus");
const marketFeedModule = require("../src/MarketFeed");
const MarketFeed = marketFeedModule.MarketFeed;

function runtime(runtimeId, dataProviderSourceId = null) {
    const calls = { ticks: 0 };
    return {
        runtimeId,
        symbol: "EURUSD",
        mode: "PAPER",
        actualState: "ACTIVE",
        dataProviderSourceId,
        instance: {
            onMarketData: async () => { calls.ticks += 1; return null; }
        },
        broker: { onTick: jest.fn(async () => {}) },
        calls
    };
}

function mockProvider() {
    return {
        connect: jest.fn(async () => {}),
        subscribe: jest.fn(async () => {}),
        unsubscribe: jest.fn(async () => {}),
        cleanup: jest.fn(async () => {})
    };
}

describe("MarketFeed provider source isolation", () => {
    let feed;
    let entries;

    beforeEach(() => {
        feed = new MarketFeed();
        entries = [
            runtime("runtime-a", "runtime-a"),
            runtime("runtime-b", "runtime-b"),
            runtime("legacy-runtime", null)
        ];
        feed.setDeps({
            registry: { forSymbol: () => entries, get: (id) => entries.find((entry) => entry.runtimeId === id) },
            onStrategyCrash: jest.fn()
        });
    });

    afterEach(async () => {
        for (const entry of entries) {
            try { await feed.unsubscribe(entry.runtimeId, entry.symbol); } catch {}
        }
        feed.stop();
    });

    test("routes a provider-tagged tick only to the runtime owning that provider source", async () => {
        const providerA = mockProvider();
        const providerB = mockProvider();
        await feed.subscribe("runtime-a", "EURUSD", { provider: providerA, sourceId: "runtime-a" });
        await feed.subscribe("runtime-b", "EURUSD", { provider: providerB, sourceId: "runtime-b" });

        await feed._handleTick({
            providerSourceId: "runtime-a",
            symbol: "EURUSD",
            time: Date.now(),
            price: 1.1
        });

        expect(entries[0].calls.ticks).toBe(1);
        expect(entries[1].calls.ticks).toBe(0);
        expect(entries[2].calls.ticks).toBe(0);
    });

    test("rejects sharing one provider instance across runtime owners", async () => {
        const sharedProvider = mockProvider();
        await feed.subscribe("runtime-a", "EURUSD", { provider: sharedProvider, sourceId: "runtime-a" });

        await expect(feed.subscribe("runtime-b", "EURUSD", {
            provider: sharedProvider,
            sourceId: "runtime-b"
        })).rejects.toThrow("market-data provider instance is already owned by another runtime");

        expect(feed.getMetrics().delivery.activeSubscriptions).toBe(1);
        expect(sharedProvider.connect).toHaveBeenCalledTimes(1);
        expect(sharedProvider.subscribe).toHaveBeenCalledTimes(1);
    });

    test("does not deliver ticks to paused or stopping runtimes", async () => {
        const providerA = mockProvider();
        const providerB = mockProvider();
        entries[0].actualState = "STOPPING";
        entries[1].actualState = "PAUSED";
        await feed.subscribe("runtime-a", "EURUSD", { provider: providerA, sourceId: "runtime-a" });
        await feed.subscribe("runtime-b", "EURUSD", { provider: providerB, sourceId: "runtime-b" });

        await feed._handleTick({
            providerSourceId: "runtime-a", symbol: "EURUSD", time: Date.now(), price: 1.1
        });
        await feed._handleTick({
            providerSourceId: "runtime-b", symbol: "EURUSD", time: Date.now(), price: 1.2
        });

        expect(entries[0].calls.ticks).toBe(0);
        expect(entries[1].calls.ticks).toBe(0);
    });

    test("does not leak untagged legacy ticks into explicitly assigned provider runtimes", async () => {
        const providerA = mockProvider();
        await feed.subscribe("runtime-a", "EURUSD", { provider: providerA, sourceId: "runtime-a" });

        await feed._handleTick({
            symbol: "EURUSD",
            time: Date.now(),
            price: 1.1
        });

        expect(entries[0].calls.ticks).toBe(0);
        expect(entries[1].calls.ticks).toBe(0);
        expect(entries[2].calls.ticks).toBe(1);
    });

    test("does not deliver ticks from an unknown connection source", async () => {
        await feed._handleTick({
            providerSourceId: "not-owned",
            symbol: "EURUSD",
            time: Date.now(),
            price: 1.1
        });
        expect(entries.every((entry) => entry.calls.ticks === 0)).toBe(true);
    });

    test("publishes candles from the real strategy-owned aggregator", async () => {
        const { Strategy } = require("corex-strategy-engine");
        const candles = [];
        const handler = (payload) => candles.push(payload);
        bus.on(EVENTS.MARKET.CANDLE, handler);
        const runtimeId = "user-a::strategy-live::EURUSD::PAPER";
        class LiveCandleStrategy extends Strategy {
            static timeframe = "1m";
            onBar() { return null; }
        }
        const instance = new LiveCandleStrategy({ runtimeId, symbols: ["EURUSD"], timeframe: "1m" });
        const entry = {
            runtimeId, userId: "user-a", accountId: "account-a",
            symbol: "EURUSD", mode: "PAPER", actualState: "ACTIVE",
            instance, broker: { onTick: jest.fn(async () => {}) }
        };

        try {
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 1_000, price: 1.1, volume: 2 });
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 61_000, price: 1.15, volume: 3 });

            expect(candles).toHaveLength(3);
            expect(candles[0]).toMatchObject({ runtimeId, symbol: "EURUSD", timeframe: "1m", time: 0, close: 1.1, isClosed: false });
            expect(candles[1]).toMatchObject({ runtimeId, time: 0, close: 1.1, isClosed: true });
            expect(candles[2]).toMatchObject({ runtimeId, time: 60_000, close: 1.15, isClosed: false });
        } finally {
            bus.off(EVENTS.MARKET.CANDLE, handler);
            instance.destroy();
        }
    });

    test("publishes completed candles delivered through the bar adapter path", async () => {
        const candles = [];
        const handler = (payload) => candles.push(payload);
        bus.on(EVENTS.MARKET.CANDLE, handler);
        const runtimeId = "user-a::bar-strategy::EURUSD::PAPER";
        const { Strategy } = require("corex-strategy-engine");
        class BarStrategy extends Strategy {
            static timeframe = "1m";
            onBar() { return null; }
        }
        const instance = new BarStrategy({ runtimeId, symbols: ["EURUSD"], timeframe: "1m" });
        const entry = {
            runtimeId, userId: "user-a", accountId: "account-a",
            symbol: "EURUSD", mode: "PAPER", actualState: "ACTIVE",
            instance, broker: { onTick: jest.fn(async () => {}) }
        };
        feed.setDeps({
            registry: { get: () => entry, forSymbol: () => [entry] },
            onStrategyCrash: jest.fn()
        });

        try {
            await feed.feedBar(runtimeId, {
                symbol: "EURUSD", time: 60_000,
                open: 1.1, high: 1.2, low: 1.05, close: 1.15, volume: 8
            });
            expect(candles).toHaveLength(1);
            expect(candles[0]).toMatchObject({
                runtimeId, symbol: "EURUSD", timeframe: "1m", time: 60_000,
                open: 1.1, high: 1.2, low: 1.05, close: 1.15, volume: 8, isClosed: true
            });
        } finally {
            bus.off(EVENTS.MARKET.CANDLE, handler);
            instance.destroy();
        }
    });

    test("publishes the runtime's forming candle and closes it on timeframe rollover", async () => {
        const candles = [];
        const handler = (payload, meta) => candles.push({ payload, meta });
        bus.on(EVENTS.MARKET.CANDLE, handler);

        let active = null;
        let latest = null;
        const entry = {
            runtimeId: "user-a::strategy-a::EURUSD::PAPER",
            userId: "user-a",
            accountId: "account-a",
            symbol: "EURUSD",
            mode: "PAPER",
            actualState: "ACTIVE",
            instance: {
                timeframe: "1m",
                onMarketData: async (packet) => {
                    const bucket = Math.floor(packet.time / 60_000) * 60_000;
                    if (!active || active.time !== bucket) {
                        if (active) latest = { ...active };
                        active = {
                            time: bucket, open: packet.price, high: packet.price,
                            low: packet.price, close: packet.price, volume: packet.volume
                        };
                    } else {
                        active.high = Math.max(active.high, packet.price);
                        active.low = Math.min(active.low, packet.price);
                        active.close = packet.price;
                        active.volume += packet.volume;
                    }
                    return null;
                },
                getActiveCandle: () => active && { ...active },
                getLatestCandle: () => latest && { ...latest }
            },
            broker: { onTick: jest.fn(async () => {}) }
        };

        try {
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 1_000, price: 1.1, volume: 2 });
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 2_000, price: 1.2, volume: 3 });
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 61_000, price: 1.15, volume: 4 });

            expect(candles).toHaveLength(4);
            expect(candles[0].payload).toMatchObject({
                runtimeId: entry.runtimeId, symbol: "EURUSD", timeframe: "1m",
                time: 0, open: 1.1, high: 1.1, low: 1.1, close: 1.1,
                volume: 2, isClosed: false
            });
            expect(candles[1].payload).toMatchObject({ time: 0, high: 1.2, close: 1.2, volume: 5, isClosed: false });
            expect(candles[2].payload).toMatchObject({ time: 0, close: 1.2, volume: 5, isClosed: true });
            expect(candles[3].payload).toMatchObject({ time: 60_000, open: 1.15, close: 1.15, isClosed: false });
            expect(candles.every(({ meta }) => meta.userId === "user-a" && meta.runtimeId === entry.runtimeId)).toBe(true);
        } finally {
            bus.off(EVENTS.MARKET.CANDLE, handler);
        }
    });
});
