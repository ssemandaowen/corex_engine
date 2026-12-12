"use strict";

const { TwelveDataProvider } = require("./TwelveDataProvider");
const { DATA_PROVIDER_PLUGIN_CONTRACT_VERSION } = require("../ProviderPluginContract");
const { TWELVEDATA_ACCOUNT_CONNECTOR_SCHEMA: ACCOUNT_CONNECTOR_SCHEMA } = require("../ProviderConnectorSchemas");

const TWELVEDATA_PLUGIN_DESCRIPTOR = Object.freeze({
    contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    id: "twelvedata",
    version: "1.0.0",
    credentialKeys: Object.freeze(["apiKey"]),
    sideEffectRisk: "read-only",
    capabilities: Object.freeze({
        historical: Object.freeze({
            supported: true,
            intervals: Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]),
            maxBars: 5000,
            pagination: "none",
            evidenceCapability: "candles / rest-range / bar-open-time",
            evidence: Object.freeze({
                state: "observed",
                recordRef: "evidence/twelvedata.md"
            })
        }),
        realtime: Object.freeze({
            supported: true,
            transport: "websocket",
            evidenceCapability: "quotes / websocket / event-time",
            evidence: Object.freeze({
                state: "observed",
                recordRef: "evidence/twelvedata.md"
            })
        }),
        replay: Object.freeze({ supported: false }),
        priceComponents: Object.freeze(["last"])
    })
});

/**
 * v1 boundary around the established Twelve Data adapter. The wrapped adapter
 * retains its current transport and event-bus behavior; this class exposes
 * only the versioned plugin contract to new registry consumers.
 */
class TwelveDataPluginAdapter {
    constructor(options = {}) {
        this._provider = options.provider || new TwelveDataProvider(options);
    }

    connect() {
        return this._provider.connect();
    }

    subscribe(symbols) {
        return this._provider.subscribe(symbols);
    }

    unsubscribe(symbols) {
        return this._provider.unsubscribe(symbols);
    }

    fetchHistory(options = {}) {
        return this._provider.fetchHistory(options);
    }

    getCapabilities() {
        return {
            historical: { supported: true },
            realtime: { supported: true },
            replay: { supported: false }
        };
    }

    getStatus() {
        return this._provider.getStatus();
    }

    cleanup() {
        return this._provider.cleanup();
    }
}

function registerTwelveDataPlugin(registry) {
    if (!registry || typeof registry.register !== "function") {
        throw new TypeError("a ProviderPluginRegistry instance is required");
    }
    return registry.register(
        TWELVEDATA_PLUGIN_DESCRIPTOR,
        (options) => new TwelveDataPluginAdapter(options),
        { accountConnectorSchema: ACCOUNT_CONNECTOR_SCHEMA }
    );
}

module.exports = {
    ACCOUNT_CONNECTOR_SCHEMA,
    TWELVEDATA_PLUGIN_DESCRIPTOR,
    TwelveDataPluginAdapter,
    registerTwelveDataPlugin
};
