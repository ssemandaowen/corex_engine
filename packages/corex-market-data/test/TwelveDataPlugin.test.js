"use strict";

const { ProviderPluginRegistry } = require("../src/ProviderPluginRegistry");
const { loadProviderEvidenceCatalog } = require("../src/ProviderEvidenceCatalog");
const { TwelveDataTransport } = require("../src/providers/twelvedata/TwelveDataTransport");
const { bus, EVENTS } = require("@events/bus");
const {
    TWELVEDATA_PLUGIN_DESCRIPTOR,
    TwelveDataPluginAdapter,
    registerTwelveDataPlugin
} = require("../src/providers/TwelveDataPlugin");

describe("Twelve Data v1 plugin adapter", () => {
    test("descriptor is evidence-backed and can be registered", () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        const accepted = registerTwelveDataPlugin(registry);
        expect(accepted).toEqual(TWELVEDATA_PLUGIN_DESCRIPTOR);
        expect(registry.has("twelvedata")).toBe(true);
    });

    test("registry constructs the Twelve Data v1 adapter from injected connection options", async () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        registerTwelveDataPlugin(registry);
        const transport = {
            config: { apiKey: "connection-owned-key" },
            getStatus() { return { connected: false, symbols: [] }; },
            async connect() {},
            updateSymbols() {},
            async fetchHistory() { return []; },
            async cleanup() {},
            _normalize(value) { return value; }
        };
        const adapter = await registry.create("twelvedata", { transport });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true },
            realtime: { supported: true },
            replay: { supported: false }
        });
        await adapter.cleanup();
    });

    test("exposes v1 capabilities while delegating provider operations", async () => {
        const calls = [];
        const provider = {
            async connect() { calls.push("connect"); },
            async subscribe(symbols) { calls.push(["subscribe", symbols]); },
            async unsubscribe(symbols) { calls.push(["unsubscribe", symbols]); },
            async fetchHistory(options) { calls.push(["history", options]); return [{ time: 1 }]; },
            getCapabilities() { return { maxBars: 5000, supportedIntervals: ["1m"], streaming: true }; },
            getStatus() { return { connected: true }; },
            async cleanup() { calls.push("cleanup"); }
        };
        const adapter = new TwelveDataPluginAdapter({ provider });

        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true },
            realtime: { supported: true },
            replay: { supported: false }
        });
        await adapter.connect();
        await adapter.subscribe(["EURUSD"]);
        await adapter.unsubscribe(["EURUSD"]);
        const bars = await adapter.fetchHistory({ symbol: "EURUSD", interval: "1m", outputsize: 10 });
        expect(bars).toEqual([{ time: 1 }]);
        expect(adapter.getStatus()).toEqual({ connected: true });
        await adapter.cleanup();
        expect(calls.map((entry) => Array.isArray(entry) ? entry[0] : entry))
            .toEqual(["connect", "subscribe", "unsubscribe", "history", "cleanup"]);
    });

    test("owns REST and WebSocket resources without global config-refresh listeners", async () => {
        const before = bus.listenerCount(EVENTS.SYSTEM.CONFIG_REFRESH);
        const transport = new TwelveDataTransport({ apiKey: "test-key" });
        expect(transport.restClient).toBeDefined();
        expect(transport.websocketClient).toBeDefined();
        expect(bus.listenerCount(EVENTS.SYSTEM.CONFIG_REFRESH)).toBe(before);
        await transport.cleanup();
        expect(bus.listenerCount(EVENTS.SYSTEM.CONFIG_REFRESH)).toBe(before);
    });

    test("uses the supplied AbortSignal in the actual Twelve Data HTTP request config", async () => {
        const transport = new TwelveDataTransport({ apiKey: "test-key" });
        transport.config.restBase = "https://api.twelvedata.com";
        transport.httpClient.get = jest.fn().mockResolvedValue({
            data: {
                values: [{
                    datetime: "2026-11-28 10:00:00",
                    open: "1.1",
                    high: "1.2",
                    low: "1.0",
                    close: "1.15",
                    volume: "10"
                }]
            }
        });
        const controller = new AbortController();
        await transport.fetchHistory({
            symbol: "EUR/USD",
            interval: "1m",
            outputsize: 1,
            signal: controller.signal
        });
        expect(transport.httpClient.get.mock.calls[0][1].signal).toBe(controller.signal);
        await transport.cleanup();
    });

    test("passes cancellation signal through the v1 boundary", async () => {
        const controller = new AbortController();
        let received;
        const provider = {
            async connect() {},
            async subscribe() {},
            async unsubscribe() {},
            async fetchHistory(options) { received = options.signal; return []; },
            getCapabilities() { return {}; },
            getStatus() { return {}; },
            async cleanup() {}
        };
        const adapter = new TwelveDataPluginAdapter({ provider });
        await adapter.fetchHistory({ symbol: "EURUSD", interval: "1m", outputsize: 5, signal: controller.signal });
        expect(received).toBe(controller.signal);
    });
});
