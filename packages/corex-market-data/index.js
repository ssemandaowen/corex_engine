"use strict";

/**
 * corex-market-data — Index
 *
 * Central export for the CoreX Market Data Layer.
 * Re-exports all providers, contract, factory, and the MarketFeed singleton.
 *
 * On load, auto-registers the default TwelveDataProvider (wrapping the
 * legacy TwelveData singleton) as the active provider so that
 * integration points calling DataProviderFactory.fetchHistorical() work
 * without explicit setup.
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
const providerPluginRegistry = new ProviderPluginRegistry({ evidenceCatalog: providerEvidenceCatalog });
TwelveDataPlugin.registerTwelveDataPlugin(providerPluginRegistry);
YahooFinancePlugin.registerYahooFinancePlugin(providerPluginRegistry);
FileDataPlugin.registerFileDataPlugin(providerPluginRegistry);
OandaPlugin.registerOandaPlugin(providerPluginRegistry);
const { FileDataProvider } = require("./src/providers/FileDataProvider");
const { YahooFinanceProvider } = require("./src/providers/YahooFinanceProvider");
const { fetchGuardedHistory, MAX_BARS_LIMIT } = require("./src/backtestDataResolver");
const MarketFeed = require("./src/MarketFeed");
const legacyMarketData = require("./src/legacy/twelvedata");

// Register provider constructors, not shared instances. Runtime startup can
// create one isolated adapter per account connection; the active provider below
// remains only as a legacy compatibility path for older engine integrations.
try {
    DataProviderFactory.register("twelvedata", (options = {}) => new TwelveDataProvider(options));
    DataProviderFactory.register("yahoo", (options = {}) => new YahooFinanceProvider(options));
    DataProviderFactory.register("file", (options = {}) => new FileDataProvider(options));
    DataProviderFactory.setActive("twelvedata");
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
    FileDataProvider,
    YahooFinanceProvider,
    fetchGuardedHistory,
    MAX_BARS_LIMIT,
    MarketFeed,
    legacyMarketData
};
