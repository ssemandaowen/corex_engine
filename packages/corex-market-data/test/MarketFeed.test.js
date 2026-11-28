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
});
