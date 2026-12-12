"use strict";

const { FileDataProvider } = require("./FileDataProvider");
const { DATA_PROVIDER_PLUGIN_CONTRACT_VERSION } = require("../ProviderPluginContract");

const FILE_PLUGIN_DESCRIPTOR = Object.freeze({
    contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    id: "file",
    version: "1.0.0",
    credentialKeys: Object.freeze([]),
    sideEffectRisk: "none",
    capabilities: Object.freeze({
        historical: Object.freeze({
            supported: true,
            intervals: Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]),
            maxBars: Infinity,
            pagination: "none",
            evidenceCapability: "candles / local-file / bar-open-time",
            evidence: Object.freeze({ state: "unknown", recordRef: "evidence/file.md" })
        }),
        realtime: Object.freeze({ supported: false, transport: null }),
        replay: Object.freeze({
            supported: true,
            evidenceCapability: "replay",
            evidence: Object.freeze({ state: "unknown", recordRef: "evidence/file.md" })
        }),
        priceComponents: Object.freeze(["last"])
    })
});

class FileDataPluginAdapter {
    constructor(options = {}) { this._provider = options.provider || new FileDataProvider(options); }
    connect() { return this._provider.connect(); }
    subscribe(symbols) { return this._provider.subscribe(symbols); }
    unsubscribe(symbols) { return this._provider.unsubscribe(symbols); }
    fetchHistory(options = {}) { return this._provider.fetchHistory(options); }
    startReplay(options = {}) { return this._provider.startReplay(options); }
    stopReplay() { return this._provider.stopReplay(); }
    getCapabilities() {
        return { historical: { supported: true }, realtime: { supported: false }, replay: { supported: true } };
    }
    getStatus() { return this._provider.getStatus(); }
    cleanup() { return this._provider.cleanup(); }
}

function registerFileDataPlugin(registry) {
    if (!registry || typeof registry.register !== "function") throw new TypeError("a ProviderPluginRegistry instance is required");
    return registry.register(FILE_PLUGIN_DESCRIPTOR, (options) => new FileDataPluginAdapter(options));
}

module.exports = { FILE_PLUGIN_DESCRIPTOR, FileDataPluginAdapter, registerFileDataPlugin };
