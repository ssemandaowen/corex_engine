"use strict";

const { PassThrough } = require("stream");
const { bus, EVENTS } = require("@events/bus");
const { ProviderPluginRegistry } = require("../src/ProviderPluginRegistry");
const { loadProviderEvidenceCatalog } = require("../src/ProviderEvidenceCatalog");
const {
    OANDA_PLUGIN_DESCRIPTOR,
    OandaDataProvider,
    registerOandaPlugin,
    toOandaInstrument
} = require("../src/providers/OandaPlugin");

describe("OANDA v20 data-only plugin", () => {
    test("registers documented candle and HTTP-stream capabilities", () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        expect(registerOandaPlugin(registry)).toEqual(OANDA_PLUGIN_DESCRIPTOR);
        expect(registry.has("oanda")).toBe(true);
        expect(OANDA_PLUGIN_DESCRIPTOR.sideEffectRisk).toBe("can-trade");
    });

    test("constructs an adapter through the trusted registry", async () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        registerOandaPlugin(registry);
        const adapter = await registry.create("oanda", {
            token: "test-token", accountId: "acct", axios: { get: async () => ({ data: { candles: [] } }) }
        });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true }, realtime: { supported: true }, replay: { supported: false }
        });
        await adapter.cleanup();
    });

    test("maps canonical FX symbols to OANDA instrument names", () => {
        expect(toOandaInstrument("EURUSD")).toBe("EUR_USD");
        expect(() => toOandaInstrument("EUR")).toThrow("six-letter currency pair");
    });

    test("fetches normalized completed candles with account-scoped auth and cancellation", async () => {
        const controller = new AbortController();
        let request;
        const provider = new OandaDataProvider({
            token: "test-token",
            accountId: "practice-account",
            axios: { get: async (url, config) => {
                request = { url, config };
                return { data: { candles: [
                    { time: "2026-11-28T10:00:00.000000000Z", complete: true,
                      mid: { o: "1.1", h: "1.2", l: "1.0", c: "1.15" }, volume: 12 },
                    { time: "2026-11-28T10:01:00Z", complete: false,
                      mid: { o: "1.1", h: "1.2", l: "1.0", c: "1.15" }, volume: 2 }
                ] } };
            } }
        });
        const bars = await provider.fetchHistory({
            symbol: "EURUSD", interval: "1m", outputsize: 100, signal: controller.signal
        });
        expect(request.url).toContain("/v3/instruments/EUR_USD/candles");
        expect(request.config.headers.Authorization).toBe("Bearer test-token");
        expect(request.config.signal).toBe(controller.signal);
        expect(request.config.params).toEqual({ granularity: "M1", count: 100, price: "M" });
        expect(bars).toHaveLength(1);
        expect(bars[0]).toMatchObject({
            open: 1.1, high: 1.2, low: 1, close: 1.15, volume: 12, symbol: "EURUSD"
        });
        await provider.cleanup();
    });

    test("parses split newline stream records and emits canonical midpoint ticks", async () => {
        const stream = new PassThrough();
        let streamRequest;
        const provider = new OandaDataProvider({
            token: "test-token", accountId: "acct", sourceId: "runtime-oanda",
            axios: { get: async (url, config) => {
                streamRequest = { url, config };
                return { data: stream };
            } }
        });
        const received = [];
        const listener = (tick) => received.push(tick);
        bus.on(EVENTS.MARKET.TICK, listener);
        try {
            await provider.subscribe(["EURUSD"]);
            expect(streamRequest.url).toContain("/v3/accounts/acct/pricing/stream");
            expect(streamRequest.config.params.instruments).toBe("EUR_USD");
            stream.write('{"type":"HEARTBEAT","time":"2026-11-28T10:00:00Z"}\n{"type":"PRICE","instrument":"EUR_USD","time":"2026-11-28T10:00:01Z","bids":[{"price":"1.1000"}],');
            stream.write('"asks":[{"price":"1.1010"}]}\n');
            expect(received).toHaveLength(1);
            expect(received[0]).toMatchObject({ providerSourceId: "runtime-oanda", symbol: "EURUSD", price: 1.1005, bid: 1.1, ask: 1.101 });
        } finally {
            bus.off(EVENTS.MARKET.TICK, listener);
            await provider.cleanup();
        }
    });

    test("restarts the HTTP stream when the subscribed instrument set changes", async () => {
        const streams = [];
        const requests = [];
        const provider = new OandaDataProvider({
            token: "test-token", accountId: "acct",
            axios: { get: async (url, config) => {
                requests.push(config.params.instruments);
                const stream = new PassThrough();
                streams.push(stream);
                return { data: stream };
            } }
        });
        await provider.subscribe(["EURUSD"]);
        await provider.subscribe(["GBPUSD"]);
        expect(requests).toEqual(["EUR_USD", "EUR_USD,GBP_USD"]);
        expect(streams[0].destroyed).toBe(true);
        await provider.unsubscribe(["EURUSD"]);
        expect(requests[2]).toBe("GBP_USD");
        await provider.cleanup();
        expect(streams[2].destroyed).toBe(true);
    });

    test("rejects an unsupported environment instead of silently routing to practice", () => {
        expect(() => new OandaDataProvider({ environment: "production" }))
            .toThrow("OANDA environment must be practice or live");
    });

    test("rejects missing credentials and does not expose trading methods", async () => {
        const provider = new OandaDataProvider();
        await expect(provider.connect()).rejects.toMatchObject({ code: "PROVIDER_KEY_MISSING" });
        expect(provider.placeOrder).toBeUndefined();
        expect(provider.createOrder).toBeUndefined();
        await provider.cleanup();
    });
});
