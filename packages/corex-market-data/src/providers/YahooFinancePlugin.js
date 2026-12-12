"use strict";

const { YahooFinanceProvider } = require("./YahooFinanceProvider");
const { DATA_PROVIDER_PLUGIN_CONTRACT_VERSION } = require("../ProviderPluginContract");
const { YAHOO_ACCOUNT_CONNECTOR_SCHEMA: ACCOUNT_CONNECTOR_SCHEMA } = require("../ProviderConnectorSchemas");

const YAHOO_PLUGIN_DESCRIPTOR = Object.freeze({
    contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    id: "yahoo",
    version: "1.0.0",
    credentialKeys: Object.freeze([]),
    sideEffectRisk: "read-only",
    capabilities: Object.freeze({
        historical: Object.freeze({
            supported: true,
            intervals: Object.freeze(["1m", "2m", "5m", "15m", "30m", "60m", "1h", "1d", "1wk"]),
            maxBars: 5000,
            pagination: "time-range",
            evidenceCapability: "candles / rest-range / bar-open-time",
            evidence: Object.freeze({ state: "observed", recordRef: "evidence/yahoo.md" })
        }),
        realtime: Object.freeze({ supported: false, transport: null }),
        replay: Object.freeze({ supported: false }),
        priceComponents: Object.freeze(["last"])
    })
});

class YahooFinancePluginAdapter {
    constructor(options = {}) { this._provider = options.provider || new YahooFinanceProvider(options); }
    connect() { return this._provider.connect(); }
    subscribe(symbols) { return this._provider.subscribe(symbols); }
    unsubscribe(symbols) { return this._provider.unsubscribe(symbols); }
    fetchHistory(options = {}) { return this._provider.fetchHistory(options); }
    getCapabilities() {
        return { historical: { supported: true }, realtime: { supported: false }, replay: { supported: false } };
    }
    getStatus() { return this._provider.getStatus(); }
    cleanup() { return this._provider.cleanup(); }
}

function registerYahooFinancePlugin(registry) {
    if (!registry || typeof registry.register !== "function") throw new TypeError("a ProviderPluginRegistry instance is required");
    return registry.register(YAHOO_PLUGIN_DESCRIPTOR, (options) => new YahooFinancePluginAdapter(options), {
        accountConnectorSchema: ACCOUNT_CONNECTOR_SCHEMA
    });
}

module.exports = { ACCOUNT_CONNECTOR_SCHEMA, YAHOO_PLUGIN_DESCRIPTOR, YahooFinancePluginAdapter, registerYahooFinancePlugin };
