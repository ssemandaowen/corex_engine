"use strict";

/**
 * corex-market-data — Index
 *
 * Central export for the CoreX Market Data Layer.
 * Re-exports all providers, contract, factory, and the MarketFeed singleton.
 *
 * On load, registers the built-in provider constructors. It deliberately does
 * NOT select or connect a process-wide provider: every runtime/job creates an
 * isolated adapter from its own account-owned connection and credentials.
 * No provider API key is read from the environment here.
 */

const DataProviderFactory = require("./src/DataProviderFactory");
const {
    DataProviderContract,
    validateProviderImplementation,
    DataProviderError,
    DATA_PROVIDER_CONTRACT_VERSION
} = require("./src/DataProviderContract");
const ProviderManifest = require("./src/ProviderManifest");
const ProviderPluginContract = require("./src/ProviderPluginContract");
const ProviderEvidenceCatalog = require("./src/ProviderEvidenceCatalog");
const { ProviderPluginRegistry } = require("./src/ProviderPluginRegistry");
const providerEvidenceCatalog = ProviderEvidenceCatalog.loadProviderEvidenceCatalog();
const validateTrustedProviderPluginCatalog = (descriptors) =>
    ProviderPluginContract.validateProviderPluginCatalog(descriptors, providerEvidenceCatalog);
const { TwelveDataProvider } = require("./src/providers/TwelveDataProvider");
const TwelveDataPlugin = require("./src/providers/TwelveDataPlugin");
const YahooFinancePlugin = require("./src/providers/YahooFinancePlugin");
const FileDataPlugin = require("./src/providers/FileDataPlugin");
const OandaPlugin = require("./src/providers/OandaPlugin");
const ProviderConnectorSchemas = require("./src/ProviderConnectorSchemas");
const publicProviderConnectorSchemas = Object.fromEntries(
    Object.entries(ProviderConnectorSchemas).filter(([key]) => key !== "registerProviderSideEffectRisk")
);
const { accountConnectorSchemas, registerAccountConnectorSchemas } = ProviderConnectorSchemas;
const providerPluginRegistry = new ProviderPluginRegistry({ evidenceCatalog: providerEvidenceCatalog });
TwelveDataPlugin.registerTwelveDataPlugin(providerPluginRegistry);
YahooFinancePlugin.registerYahooFinancePlugin(providerPluginRegistry);
FileDataPlugin.registerFileDataPlugin(providerPluginRegistry);
OandaPlugin.registerOandaPlugin(providerPluginRegistry);
const { FileDataProvider } = require("./src/providers/FileDataProvider");
const { YahooFinanceProvider } = require("./src/providers/YahooFinanceProvider");
const { fetchGuardedHistory, MAX_BARS_LIMIT } = require("./src/backtestDataResolver");
const MarketFeed = require("./src/MarketFeed");

// Register constructors, not shared instances. `createInstance()` builds one
// isolated adapter per account connection; no process-wide provider is
// selected or connected at import time.
try {
    DataProviderFactory.register("twelvedata", (options = {}) => new TwelveDataProvider(options));
    DataProviderFactory.register("yahoo", (options = {}) => new YahooFinanceProvider(options));
    DataProviderFactory.register("file", (options = {}) => new FileDataProvider(options));
} catch (err) {
    // Provider registration may fail in test environments without broker deps.
    // Tests can register mock providers as needed.
}

module.exports = {
    DataProviderFactory,
    DataProviderContract,
    validateProviderImplementation,
    DataProviderError,
    DATA_PROVIDER_CONTRACT_VERSION,
    ProviderManifest,
    ProviderPluginContract,
    ProviderEvidenceCatalog,
    ProviderPluginRegistry,
    providerPluginRegistry,
    providerEvidenceCatalog,
    validateTrustedProviderPluginCatalog,
    TwelveDataProvider,
    TwelveDataPlugin,
    YahooFinancePlugin,
    FileDataPlugin,
    OandaPlugin,
    ...publicProviderConnectorSchemas,
    FileDataProvider,
    YahooFinanceProvider,
    fetchGuardedHistory,
    MAX_BARS_LIMIT,
    MarketFeed
};
Object.defineProperty(module.exports, "accountConnectorSchemas", {
    enumerable: true,
    get: () => ProviderConnectorSchemas.listAccountConnectorSchemas()
});
