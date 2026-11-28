"use strict";

/**
 * MarketFeed ↔ DataProviderFactory ↔ TwelveDataProvider subscription lifecycle.
 *
 * Verifies the shared contract: MarketFeed.unsubscribe() reports only the
 * symbols that lost their last subscriber, and the provider removes exactly
 * those from the upstream tracked set. Symbols still used by another runtime
 * must never produce an upstream unsubscribe.
 */

const MarketFeed = require("../src/MarketFeed");
const DataProviderFactory = require("../src/DataProviderFactory");
const { TwelveDataProvider } = require("../src/providers/TwelveDataProvider");
const { bus, EVENTS } = require("@events/bus");

class FakeLegacyBroker {
    constructor() {
        this.connected = false;
        this.connectCalls = 0;
        this.symbols = new Set();
        this.messages = [];
        this.__symbolNormalized = false;
    }

    connect() {
        this.connectCalls += 1;
        // Match TwelveData's empty-registry guard: do not connect until a symbol is tracked.
        if (this.symbols.size > 0) this.connected = true;
    }

    // Mirrors src/legacy/twelvedata.js updateSymbols(): set replacement that
    // emits the add/remove deltas upstream.
    updateSymbols(symbolArray = []) {
        const next = new Set(symbolArray);
        const added = [...next].filter((s) => !this.symbols.has(s));
        const removed = [...this.symbols].filter((s) => !next.has(s));
        this.symbols = next;
        if (added.length) this.messages.push({ action: "subscribe", symbols: added });
        if (removed.length) this.messages.push({ action: "unsubscribe", symbols: removed });
    }

    getStatus() {
        return { connected: this.connected, symbols: Array.from(this.symbols) };
    }

    cleanup() { this.connected = false; }
}

function flush() {
    return new Promise((resolve) => setImmediate(resolve));
}

describe("MarketFeed subscription lifecycle", () => {
    const RUNTIME_A = "user-a::strategy-a::EURUSD::PAPER";
    const RUNTIME_B = "user-b::strategy-b::GBPUSD::PAPER";

    let broker;
    let provider;

    beforeEach(async () => {
        MarketFeed._subscribers.clear();
        MarketFeed._legacySubscribers.clear();
        MarketFeed._runtimeProviders.clear();
        broker = new FakeLegacyBroker();
        provider = new TwelveDataProvider({ broker });
        DataProviderFactory.register("fake", provider);
        DataProviderFactory.setActive("fake");
        await DataProviderFactory.connect();
    });

    afterEach(async () => {
        MarketFeed._subscribers.clear();
        MarketFeed._legacySubscribers.clear();
        MarketFeed._runtimeProviders.clear();
    });

    afterAll(async () => {
        await DataProviderFactory.cleanup();
    });

    test("the first runtime subscription starts the provider after an empty-registry boot", async () => {
        expect(broker.connected).toBe(false);
        expect(broker.connectCalls).toBe(1);

        MarketFeed.subscribe(RUNTIME_A, "EURUSD");
        await flush();

        expect(broker.connected).toBe(true);
        expect(broker.connectCalls).toBe(2);
        expect(Array.from(broker.symbols)).toEqual(["EUR/USD"]);
    });

    test("market tick events reach the matching Paper runtime callback and increment delivery metrics", async () => {
        const received = [];
        const entry = {
            runtimeId: RUNTIME_A,
            mode: "PAPER",
            instance: {
                onMarketData: async (packet, context) => {
                    received.push({ packet, context });
                    return null;
                }
            },
            broker: { onTick: async () => {} }
        };
        MarketFeed.setDeps({
            registry: { forSymbol: (symbol) => symbol === "EURUSD" ? [entry] : [], get: () => entry },
            onStrategyCrash: () => {}
        });

        const before = MarketFeed.getMetrics().delivery;
        MarketFeed.start();
        bus.emit(EVENTS.MARKET.TICK, { symbol: "EURUSD", price: 1.1025, time: 1700000000000 });
        await flush();
        const after = MarketFeed.getMetrics().delivery;

        expect(received).toHaveLength(1);
        expect(received[0].packet).toMatchObject({ symbol: "EURUSD", price: 1.1025, close: 1.1025 });
        expect(received[0].context).toEqual({ source: "tick" });
        expect(after.matchedRuntimeTicks - before.matchedRuntimeTicks).toBe(1);
        expect(after.processedRuntimeTicks - before.processedRuntimeTicks).toBe(1);
    });

    test("slash-form runtime symbols match canonical provider tick symbols", async () => {
        const received = [];
        const entry = {
            runtimeId: RUNTIME_A,
            mode: "PAPER",
            instance: {
                onMarketData: async (packet) => {
                    received.push(packet);
                    return null;
                }
            },
            broker: { onTick: async () => {} }
        };
        MarketFeed.setDeps({
            registry: { forSymbol: (symbol) => symbol === "BTCUSD" ? [entry] : [], get: () => entry },
            onStrategyCrash: () => {}
        });

        MarketFeed.subscribe(RUNTIME_A, "BTC/USD");
        MarketFeed.start();
        bus.emit(EVENTS.MARKET.TICK, { symbol: "BTCUSD", price: 65000, time: 1700000000000 });
        await flush();

        expect(received).toHaveLength(1);
        expect(received[0]).toMatchObject({ symbol: "BTCUSD", price: 65000, close: 65000 });
        expect(MarketFeed.getMetrics().delivery.matchedRuntimeTicks).toBeGreaterThan(0);
    });

    test("a subscribed symbol is tracked upstream in provider form", async () => {
        MarketFeed.subscribe(RUNTIME_A, "EURUSD");
        MarketFeed.subscribe(RUNTIME_B, "GBPUSD");
        await flush();

        expect(Array.from(broker.symbols)).toEqual(["EUR/USD", "GBP/USD"]);
        expect(broker.messages).toEqual([
            { action: "subscribe", symbols: ["EUR/USD"] },
            { action: "subscribe", symbols: ["GBP/USD"] }
        ]);
    });

    test("removing a runtime unsubscribes only the symbols it no longer uses", async () => {
        MarketFeed.subscribe(RUNTIME_A, "EURUSD");
        MarketFeed.subscribe(RUNTIME_B, "GBPUSD");
        await flush();

        MarketFeed.unsubscribe(RUNTIME_A, "EURUSD");
        await flush();

        expect(broker.messages.filter((m) => m.action === "unsubscribe")).toEqual([
            { action: "unsubscribe", symbols: ["EUR/USD"] }
        ]);
        expect(Array.from(broker.symbols)).toEqual(["GBP/USD"]);
    });

    test("removing one of two runtimes on the same symbol keeps it subscribed", async () => {
        MarketFeed.subscribe(RUNTIME_A, "EURUSD");
        MarketFeed.subscribe(RUNTIME_B, "EURUSD");
        await flush();

        MarketFeed.unsubscribe(RUNTIME_A, "EURUSD");
        await flush();

        expect(broker.messages.filter((m) => m.action === "unsubscribe")).toEqual([]);
        expect(Array.from(broker.symbols)).toEqual(["EUR/USD"]);

        MarketFeed.unsubscribe(RUNTIME_B, "EURUSD");
        await flush();

        expect(broker.messages.filter((m) => m.action === "unsubscribe")).toEqual([
            { action: "unsubscribe", symbols: ["EUR/USD"] }
        ]);
    });
});
