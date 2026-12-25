"use strict";

const { TwelveDataProvider } = require("./providers/TwelveDataProvider");
const twelveDataBroker = require("./legacy/twelvedata");

class ProviderPluginRegistry {
    constructor() {
        this._plugins = new Map();
    }

    register(connectorType, descriptor, factory) {
        const id = String(connectorType || "").trim().toLowerCase();
        if (!id || !descriptor || typeof factory !== "function") {
            throw new TypeError("PROVIDER_PLUGIN_REGISTRATION_INVALID");
        }
        if (this._plugins.has(id)) throw new Error("PROVIDER_PLUGIN_ALREADY_REGISTERED");
        const capabilities = Object.freeze({
            ...(descriptor.capabilities || {}),
            ...(descriptor.capabilities?.realtime
                ? { realtime: Object.freeze({ ...descriptor.capabilities.realtime }) }
                : {}),
        });
        this._plugins.set(id, {
            descriptor: Object.freeze({ id, version: String(descriptor.version || "1.0.0"), capabilities }),
            factory,
        });
    }

    getDescriptor(connectorType) {
        const id = String(connectorType || "").trim().toLowerCase();
        return this._plugins.get(id)?.descriptor || null;
    }

    create(connectorType, config = {}) {
        const id = String(connectorType || "").trim().toLowerCase();
        const plugin = this._plugins.get(id);
        if (!plugin) throw new Error("DATA_PROVIDER_PLUGIN_UNAVAILABLE");
        const provider = plugin.factory({ ...config });
        if (!provider || typeof provider.connect !== "function" || typeof provider.fetchHistory !== "function") {
            throw new Error("DATA_PROVIDER_PLUGIN_INVALID");
        }
        return provider;
    }
}

const providerPluginRegistry = new ProviderPluginRegistry();
providerPluginRegistry.register(
    "twelvedata",
    { version: "1.0.0", capabilities: { realtime: { supported: true } } },
    (config) => new TwelveDataProvider({
        apiKey: config.apiKey,
        sourceId: config.sourceId,
        broker: typeof twelveDataBroker.createInstance === "function"
            ? twelveDataBroker.createInstance()
            : twelveDataBroker,
    })
);

module.exports = { ProviderPluginRegistry, providerPluginRegistry };
