"use strict";

const marketFeed = require("../src/MarketFeed");

describe("MarketFeed provider source routing", () => {
    const originalFeedRuntime = marketFeed._feedRuntime;

    beforeEach(() => {
        marketFeed._feedRuntime = jest.fn(async () => {});
    });

    afterEach(() => {
        marketFeed._feedRuntime = originalFeedRuntime;
        marketFeed._providersByRuntime.clear();
        marketFeed._subscribers.clear();
    });

    test("connects, subscribes and unsubscribes through the runtime's own provider", async () => {
        const provider = {
            _sourceId: "runtime-a",
            connect: jest.fn(async () => {}),
            subscribe: jest.fn(async () => {}),
            unsubscribe: jest.fn(async () => {}),
        };
        marketFeed.setDeps({
            registry: { get: () => ({ dataProviderSourceId: "runtime-a" }), forSymbol: () => [] },
            onStrategyCrash: jest.fn(),
        });

        await marketFeed.subscribe("runtime-a", "EURUSD", { provider, sourceId: "runtime-a" });
        expect(provider.connect).toHaveBeenCalledTimes(1);
        expect(provider.subscribe).toHaveBeenCalledWith(["EURUSD"]);

        await marketFeed.unsubscribe("runtime-a", "EURUSD", provider);
        expect(provider.unsubscribe).toHaveBeenCalledWith(["EURUSD"]);
        expect(marketFeed._providersByRuntime.has("runtime-a")).toBe(false);
    });

    test("delivers a tick only to the runtime pinned to its provider source", async () => {
        const entries = [
            { runtimeId: "runtime-a", mode: "PAPER", dataProviderSourceId: "runtime-a" },
            { runtimeId: "runtime-b", mode: "PAPER", dataProviderSourceId: "runtime-b" },
            { runtimeId: "runtime-live", mode: "LIVE", dataProviderSourceId: "runtime-a" },
        ];
        marketFeed.setDeps({ registry: { forSymbol: () => entries }, onStrategyCrash: jest.fn() });

        await marketFeed._handleTick({ symbol: "EURUSD", price: 1.1, sourceId: "runtime-a" });

        expect(marketFeed._feedRuntime).toHaveBeenCalledTimes(2);
        expect(marketFeed._feedRuntime.mock.calls.map(([entry]) => entry.runtimeId)).toEqual(["runtime-a", "runtime-live"]);
    });

    test("does not let an untagged legacy tick feed a runtime with an explicit source pin", async () => {
        const entries = [
            { runtimeId: "runtime-pinned", mode: "PAPER", dataProviderSourceId: "runtime-pinned" },
            { runtimeId: "runtime-legacy", mode: "PAPER" },
        ];
        marketFeed.setDeps({ registry: { forSymbol: () => entries }, onStrategyCrash: jest.fn() });

        await marketFeed._handleTick({ symbol: "EURUSD", price: 1.1 });

        expect(marketFeed._feedRuntime).toHaveBeenCalledTimes(1);
        expect(marketFeed._feedRuntime.mock.calls[0][0].runtimeId).toBe("runtime-legacy");
    });
});
