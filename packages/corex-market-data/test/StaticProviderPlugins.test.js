"use strict";

const { ProviderPluginRegistry } = require("../src/ProviderPluginRegistry");
const { loadProviderEvidenceCatalog } = require("../src/ProviderEvidenceCatalog");
const {
    YAHOO_PLUGIN_DESCRIPTOR,
    YahooFinancePluginAdapter,
    registerYahooFinancePlugin
} = require("../src/providers/YahooFinancePlugin");
const {
    FILE_PLUGIN_DESCRIPTOR,
    FileDataPluginAdapter,
    registerFileDataPlugin
} = require("../src/providers/FileDataPlugin");

describe("Yahoo Finance v1 plugin", () => {
    test("registers historical-only capability against the reviewed evidence row", () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        expect(registerYahooFinancePlugin(registry)).toEqual(YAHOO_PLUGIN_DESCRIPTOR);
        expect(registry.has("yahoo")).toBe(true);
    });

    test("constructs a historical-only adapter through the trusted registry", async () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        registerYahooFinancePlugin(registry);
        const adapter = await registry.create("yahoo", { yahooImpl: { chart: async () => ({ quotes: [] }) } });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true }, realtime: { supported: false }, replay: { supported: false }
        });
        await adapter.cleanup();
    });

    test("delegates history and lifecycle without claiming streaming", async () => {
        const calls = [];
        const provider = {
            async connect() { calls.push("connect"); },
            async subscribe() {},
            async unsubscribe() {},
            async fetchHistory(options) { calls.push(options); return [{ time: 1 }]; },
            getCapabilities() { return { streaming: false }; },
            getStatus() { return { connected: true }; },
            async cleanup() { calls.push("cleanup"); }
        };
        const adapter = new YahooFinancePluginAdapter({ provider });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true }, realtime: { supported: false }, replay: { supported: false }
        });
        await adapter.connect();
        expect(await adapter.fetchHistory({ symbol: "AAPL", interval: "1d", outputsize: 1 })).toEqual([{ time: 1 }]);
        await adapter.cleanup();
        expect(calls[0]).toBe("connect");
        expect(calls[calls.length - 1]).toBe("cleanup");
    });
});

describe("File data v1 plugin", () => {
    test("registers history and replay at unknown evidence state without overstating it", () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        expect(registerFileDataPlugin(registry)).toEqual(FILE_PLUGIN_DESCRIPTOR);
        expect(registry.getDescriptor("file").capabilities.replay.evidence.state).toBe("unknown");
    });

    test("constructs a history and replay adapter through the trusted registry", async () => {
        const registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
        registerFileDataPlugin(registry);
        const adapter = await registry.create("file", { path: "unused-until-connect.csv" });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true }, realtime: { supported: false }, replay: { supported: true }
        });
        await adapter.cleanup();
    });

    test("exposes replay and delegates lifecycle", async () => {
        const calls = [];
        const provider = {
            async connect() {},
            async subscribe() {},
            async unsubscribe() {},
            async fetchHistory() { return []; },
            async startReplay(options) { calls.push(["start", options]); },
            stopReplay() { calls.push(["stop"]); },
            getCapabilities() { return {}; },
            getStatus() { return { connected: true }; },
            async cleanup() { calls.push(["cleanup"]); }
        };
        const adapter = new FileDataPluginAdapter({ provider });
        expect(adapter.getCapabilities()).toEqual({
            historical: { supported: true }, realtime: { supported: false }, replay: { supported: true }
        });
        await adapter.startReplay({ symbol: "EURUSD" });
        adapter.stopReplay();
        await adapter.cleanup();
        expect(calls.map((entry) => entry[0])).toEqual(["start", "stop", "cleanup"]);
    });
});
