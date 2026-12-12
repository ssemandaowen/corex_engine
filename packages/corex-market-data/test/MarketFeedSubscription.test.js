"use strict";

const MarketFeed = require("../src/MarketFeed");
const { TwelveDataProvider } = require("../src/providers/TwelveDataProvider");
const { bus, EVENTS } = require("@events/bus");

class FakeTransport {
    constructor() {
        this.connected = false;
        this.symbols = new Set();
        this.subscribed = [];
        this.unsubscribed = [];
        this.__symbolNormalized = false;
        this.config = { apiKey: "test-key" };
    }
    connect() { if (this.symbols.size) this.connected = true; }
    updateSymbols(symbols) {
        const next = new Set(symbols);
        for (const symbol of next) if (!this.symbols.has(symbol)) this.subscribed.push(symbol);
        for (const symbol of this.symbols) if (!next.has(symbol)) this.unsubscribed.push(symbol);
        this.symbols = next;
    }
    getStatus() { return { connected: this.connected, symbols: [...this.symbols] }; }
    async subscribe() {}
    async unsubscribe() {}
    async cleanup() { this.connected = false; }
    _normalize(data) { return { ...data }; }
}

function flush() {
    return new Promise((resolve) => setImmediate(resolve));
}

describe("MarketFeed runtime-owned provider subscriptions", () => {
    const RUNTIME_A = "user-a::strategy-a::EURUSD::PAPER";
    const RUNTIME_B = "user-b::strategy-b::GBPUSD::PAPER";
    let providerA;
    let transportA;

    beforeEach(() => {
        MarketFeed.stop();
        MarketFeed._subscribers.clear();
        MarketFeed._runtimeProviders.clear();
        MarketFeed._runtimeStats.clear();
        transportA = new FakeTransport();
        providerA = new TwelveDataProvider({ transport: transportA });
    });

    afterEach(async () => {
        MarketFeed.stop();
        await providerA.cleanup();
        MarketFeed._subscribers.clear();
        MarketFeed._runtimeProviders.clear();
        MarketFeed._runtimeStats.clear();
    });

    test("first runtime subscription connects its own provider after symbol registration", async () => {
        await providerA.connect();
        expect(transportA.connected).toBe(false);

        await MarketFeed.subscribe(RUNTIME_A, "EURUSD", { provider: providerA, sourceId: RUNTIME_A });

        expect(transportA.connected).toBe(true);
        expect([...transportA.symbols]).toEqual(["EUR/USD"]);
    });

    test("different runtimes use isolated provider instances and subscriptions", async () => {
        const transportB = new FakeTransport();
        const providerB = new TwelveDataProvider({ transport: transportB });

        await MarketFeed.subscribe(RUNTIME_A, "EURUSD", { provider: providerA, sourceId: RUNTIME_A });
        await MarketFeed.subscribe(RUNTIME_B, "GBPUSD", { provider: providerB, sourceId: RUNTIME_B });

        expect([...transportA.symbols]).toEqual(["EUR/USD"]);
        expect([...transportB.symbols]).toEqual(["GBP/USD"]);

        await MarketFeed.unsubscribe(RUNTIME_A, "EURUSD");
        expect(transportA.symbols.size).toBe(0);
        expect(transportA.connected).toBe(false);
        expect([...transportB.symbols]).toEqual(["GBP/USD"]);
        await providerB.cleanup();
    });

    test("market ticks reach only the runtime pinned to the provider source", async () => {
        const received = [];
        const entry = {
            runtimeId: RUNTIME_A,
            mode: "PAPER",
            actualState: "ACTIVE",
            dataProviderSourceId: RUNTIME_A,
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

        await MarketFeed.subscribe(RUNTIME_A, "EURUSD", { provider: providerA, sourceId: RUNTIME_A });
        bus.emit(EVENTS.MARKET.TICK, {
            symbol: "EURUSD",
            price: 1.1025,
            time: 1700000000000,
            providerSourceId: RUNTIME_A
        });
        await flush();

        expect(received).toHaveLength(1);
        expect(received[0].packet).toMatchObject({ symbol: "EURUSD", price: 1.1025, close: 1.1025 });
        expect(received[0].context).toEqual({ source: "tick" });
    });

    test("exposes provider state and tick freshness per runtime without mixing users", async () => {
        const transportB = new FakeTransport();
        const providerB = new TwelveDataProvider({ transport: transportB });
        const entries = new Map([
            [RUNTIME_A, { runtimeId: RUNTIME_A, userId: "user-a", mode: "PAPER", symbol: "EURUSD", actualState: "ACTIVE" }],
            [RUNTIME_B, { runtimeId: RUNTIME_B, userId: "user-b", mode: "PAPER", symbol: "GBPUSD", actualState: "ACTIVE" }]
        ]);
        MarketFeed.setDeps({
            registry: { get: (runtimeId) => entries.get(runtimeId) || null, forSymbol: () => [] },
            onStrategyCrash: () => {}
        });

        await MarketFeed.subscribe(RUNTIME_A, "EURUSD", { provider: providerA, sourceId: RUNTIME_A });
        await MarketFeed.subscribe(RUNTIME_B, "GBPUSD", { provider: providerB, sourceId: RUNTIME_B });
        MarketFeed._runtimeStats.set(RUNTIME_A, {
            receivedTicks: 8, processedTicks: 8, failedTicks: 0, lastTickAt: Date.now() - 1250
        });

        const scoped = MarketFeed.getProviderStatuses({ userId: "user-a" });
        expect(scoped).toHaveLength(1);
        expect(scoped[0].runtimeIds).toEqual([RUNTIME_A]);
        expect(scoped[0].runtimes[0]).toMatchObject({
            runtimeId: RUNTIME_A,
            mode: "PAPER",
            symbol: "EURUSD",
            actualState: "ACTIVE",
            receivedTicks: 8,
            processedTicks: 8,
            failedTicks: 0
        });
        expect(scoped[0].runtimes[0].lastTickAgeMs).toBeGreaterThanOrEqual(1250);

        await providerB.cleanup();
    });

    test("refuses to subscribe through a process-wide provider fallback", async () => {
        await expect(MarketFeed.subscribe(RUNTIME_A, "EURUSD")).rejects.toThrow(
            "runtime market-data provider context is required"
        );
    });
});
