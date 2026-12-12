"use strict";

/**
 * YahooFinanceProvider.js
 *
 * Yahoo Finance market data provider backed by the official
 * `yahoo-finance2` npm package (v4.x).
 *
 * Symbol normalization at provider boundary (spec #4 / decision #3):
 *   Yahoo symbols like "BRK.B", "VOW.DE" are normalized to canonical
 *   format (e.g. "BERKB", "VOWDE") before being used to emit ticks.
 *   Note: Yahoo symbol formats are lossy on normalization (BRK.B → BERKB),
 *   so the provider keeps an internal map from canonical → Yahoo symbol
 *   for API requests.
 *
 * Human verification required: requires real Yahoo Finance API access
 * to verify end-to-end against live data (per AGENTS.md §Human verification).
 */

const { SymbolNormalizer } = require("corex-broker-contract");
const {
    DataProviderContract,
    validateProviderImplementation,
    DataProviderError
} = require("../DataProviderContract");
const logger = require("@utils/logger");

const log = logger.createModuleLogger("YAHOO_PROVIDER");

const SUPPORTED_INTERVALS = ["1m", "2m", "5m", "15m", "30m", "60m", "1h", "1d", "1wk"];
const MAX_BARS = 5000;
const FX_CURRENCIES = new Set(["USD", "EUR", "GBP", "JPY", "CHF", "AUD", "CAD", "NZD", "SEK", "NOK", "SGD", "HKD", "CNY", "CNH", "MXN", "ZAR", "TRY", "PLN", "HUF", "CZK", "DKK", "THB", "INR", "ILS", "SAR", "AED"]);
const CRYPTO_BASES = new Set(["BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "AVAX", "DOT", "LINK", "LTC", "BCH", "BNB", "TRX", "SHIB"]);
const YAHOO_SYMBOL_ALIASES = Object.freeze({
    BTCUSD: "BTC-USD", ETHUSD: "ETH-USD", SOLUSD: "SOL-USD", XRPUSD: "XRP-USD",
    DOGEUSD: "DOGE-USD", ADAUSD: "ADA-USD", AVAXUSD: "AVAX-USD", DOTUSD: "DOT-USD",
    LINKUSD: "LINK-USD", LTCUSD: "LTC-USD", BCHUSD: "BCH-USD", BNBUSD: "BNB-USD",
    TRXUSD: "TRX-USD", SHIBUSD: "SHIB-USD"
});

const INTERVAL_MAP = {
    "1m": "1m",
    "2m": "2m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "60m",
    "1d": "1d",
    "1wk": "1wk"
};

const RANGE_MAP = {
    "1d": "1d",
    "5d": "5d",
    "1mo": "1mo",
    "3mo": "3mo",
    "6mo": "6mo",
    "1y": "1y",
    "2y": "2y",
    "5y": "5y",
    "max": "max"
};

class YahooFinanceProvider extends DataProviderContract {
    /**
     * @param {Object} [opts]
     * @param {string} [opts.apiKey]  — optional credential supplied by the selected account connection
     * @param {Object} [opts.yahooImpl] — inject a yahoo-finance2 instance (for testing)
     */
    constructor(opts = {}) {
        super();
        // Credentials/configuration are supplied by the selected account connection.
        this._apiKey = opts.apiKey || null;
        this._yahooImpl = opts.yahooImpl || null;
        this._connected = false;
        this._lastHeartbeat = null;
        /** Canonical symbol -> Yahoo symbol mapping */
        this._symbolMap = new Map();
        let configuredAliases = opts.symbolMap || {};
        if (opts.symbolMapJson != null && String(opts.symbolMapJson).trim()) {
            if (String(opts.symbolMapJson).length > 65536) {
                throw new DataProviderError("DATA_INVALID", { provider: "yahoo", message: "symbolMapJson exceeds 64 KiB." });
            }
            try {
                const parsed = JSON.parse(String(opts.symbolMapJson));
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("symbolMapJson must contain an object");
                configuredAliases = { ...parsed, ...configuredAliases };
            } catch (error) {
                throw new DataProviderError("DATA_INVALID", {
                    provider: "yahoo", message: `Invalid symbolMapJson: ${error.message}`, cause: error
                });
            }
        }
        if (!configuredAliases || typeof configuredAliases !== "object" || Array.isArray(configuredAliases) || Object.keys(configuredAliases).length > 1000) {
            throw new DataProviderError("DATA_INVALID", { provider: "yahoo", message: "symbolMap must be an object with at most 1000 aliases." });
        }
        this._configuredSymbolMap = new Map();
        for (const [key, value] of Object.entries(configuredAliases)) {
            const canonical = SymbolNormalizer.normalize(key).symbol;
            const ticker = String(value || "").trim().toUpperCase();
            if (!canonical || !/^[A-Z0-9^.=\\-]{1,32}$/.test(ticker)) {
                throw new DataProviderError("DATA_INVALID", { provider: "yahoo", message: "symbolMap contains an invalid canonical symbol or Yahoo ticker." });
            }
            this._configuredSymbolMap.set(canonical, ticker);
        }

        validateProviderImplementation(this);
    }

    /**
     * Lazily create the yahoo-finance2 instance on first connect.
     * This allows the test injector (yahooImpl) to bypass construction.
     */
    _getYahoo() {
        if (this._yahooImpl) return this._yahooImpl;
        const YahooFinance = require("yahoo-finance2").default;
        const opts = {};
        if (this._apiKey) {
            opts.fetchOptions = { headers: { "User-Agent": "Mozilla/5.0 (compatible; CoreX/1.0)" } };
        }
        this._yahooImpl = new YahooFinance(opts);
        return this._yahooImpl;
    }

    /**
     * Map a CoreX canonical symbol back to Yahoo's format.
     * Since normalization is lossy (strips separators), we rely on
     * a best-effort reverse mapping stored on first use.
     */
    _yahooSymbol(canonicalSymbol) {
        const configured = this._configuredSymbolMap.get(canonicalSymbol);
        if (configured) return configured;
        const knownAlias = YAHOO_SYMBOL_ALIASES[canonicalSymbol];
        if (knownAlias) return knownAlias;
        const subscribed = this._symbolMap.get(canonicalSymbol);
        if (subscribed && subscribed !== canonicalSymbol) return subscribed;
        if (canonicalSymbol.length === 6 &&
            FX_CURRENCIES.has(canonicalSymbol.slice(0, 3)) &&
            FX_CURRENCIES.has(canonicalSymbol.slice(3, 6))) {
            return `${canonicalSymbol}=X`;
        }
        const quote = canonicalSymbol.slice(-3);
        const base = canonicalSymbol.slice(0, -3);
        if (quote === "USD" && CRYPTO_BASES.has(base)) return `${base}-USD`;
        return canonicalSymbol;
    }

    async connect() {
        this._connected = true;
        this._lastHeartbeat = Date.now();
        return;
    }

    async subscribe(symbols) {
        const arr = Array.isArray(symbols) ? symbols : [];
        for (const sym of arr) {
            const normalized = SymbolNormalizer.normalize(sym);
            this._symbolMap.set(normalized.symbol, sym);
        }
        return;
    }

    async unsubscribe(symbols) {
        const arr = Array.isArray(symbols) ? symbols : [];
        for (const sym of arr) {
            const normalized = SymbolNormalizer.normalize(sym);
            this._symbolMap.delete(normalized.symbol);
        }
        return;
    }

    async fetchHistory({ symbol, interval, outputsize, signal } = {}) {
        if (signal?.aborted) {
            const abortError = signal.reason instanceof Error ? signal.reason : new Error("Yahoo Finance request cancelled");
            if (!abortError.name || abortError.name === "Error") abortError.name = "AbortError";
            throw abortError;
        }
        const { symbol: canonical } = SymbolNormalizer.normalize(symbol);
        if (!canonical) {
            throw new DataProviderError("SYMBOL_NOT_FOUND", { provider: "yahoo", message: "A valid symbol is required." });
        }
        if (!SUPPORTED_INTERVALS.includes(interval)) {
            throw new DataProviderError("INVALID_INTERVAL", { provider: "yahoo", symbol: canonical, message: "Unsupported Yahoo Finance interval: " + interval });
        }
        const requestedBars = outputsize == null ? MAX_BARS : Number(outputsize);
        if (!Number.isSafeInteger(requestedBars) || requestedBars < 1) {
            throw new DataProviderError("DATA_INVALID", { provider: "yahoo", symbol: canonical, message: "outputsize must be a positive integer." });
        }
        const barLimit = Math.min(requestedBars, MAX_BARS);
        const yahooSymbol = this._yahooSymbol(canonical);
        const apiInterval = INTERVAL_MAP[interval] || interval;

        // yahoo-finance2 v4 accepts per-request fetch options as its third argument.
        const intervalMs = this._intervalToMs(interval);
        const endMs = Date.now();
        const startMs = endMs - barLimit * intervalMs;

        const queryOpts = {
            period1: new Date(startMs),
            period2: new Date(endMs),
            interval: apiInterval,
            includePrePost: false
        };

        let yahoo;
        try {
            yahoo = this._getYahoo();
        } catch (err) {
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: "yahoo",
                symbol: canonical,
                message: "yahoo-finance2 not installed",
                cause: err
            });
        }

        let result;
        try {
            // symbol is the first positional argument in v4.x
            result = await yahoo.chart(yahooSymbol, queryOpts, signal ? { fetchOptions: { signal } } : undefined);
            if (signal?.aborted) {
                const abortError = signal.reason instanceof Error ? signal.reason : new Error("Yahoo Finance request cancelled");
                if (!abortError.name || abortError.name === "Error") abortError.name = "AbortError";
                throw abortError;
            }
        } catch (err) {
            if (signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR") throw err;
            const status = err?.result?.response?.status || err?.statusCode || err?.response?.status;
            if (status === 404) {
                throw new DataProviderError("SYMBOL_NOT_FOUND", {
                    provider: "yahoo",
                    symbol: canonical,
                    message: `Symbol not found on Yahoo Finance (${yahooSymbol})`
                });
            }
            if (status === 429 || /rate.?limit/i.test(err?.message || "")) {
                throw new DataProviderError("RATE_LIMITED", {
                    provider: "yahoo",
                    symbol: canonical,
                    message: "Rate limit exceeded"
                });
            }
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: "yahoo",
                symbol: canonical,
                message: err?.message || "Unknown Yahoo Finance error",
                cause: err
            });
        }

        const { quotes } = result;
        if (!quotes || !quotes.length) {
            throw new DataProviderError("SYMBOL_NOT_FOUND", {
                provider: "yahoo",
                symbol: canonical,
                message: "No chart data returned"
            });
        }

        const barCount = Math.min(barLimit, quotes.length, MAX_BARS);

        const bars = [];
        for (let i = 0; i < barCount; i++) {
            const quote = quotes[i] || {};
            const date = quote.date;
            const ts = date instanceof Date ? date.getTime() : Number(date);
            const open = quote.open == null ? NaN : Number(quote.open);
            const high = quote.high == null ? NaN : Number(quote.high);
            const low = quote.low == null ? NaN : Number(quote.low);
            const close = quote.close == null ? NaN : Number(quote.close);
            // Yahoo FX chart volume is a placeholder (typically zero), not traded volume.
            const volume = yahooSymbol.endsWith("=X") || quote.volume == null ? null : Number(quote.volume);

            if (!Number.isFinite(ts) || ts <= 0) continue;
            if (![open, high, low, close].every(Number.isFinite) || open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
            if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) continue;
            if (volume !== null && (!Number.isFinite(volume) || volume < 0)) continue;

            bars.push({ time: ts, open, high, low, close, volume, symbol: canonical });
        }

        if (bars.length === 0) {
            throw new DataProviderError("DATA_INVALID", {
                provider: "yahoo", symbol: canonical,
                message: "Yahoo Finance returned chart rows but none contained valid OHLC data."
            });
        }

        this._lastHeartbeat = Date.now();
        return bars;
    }

    _intervalToMs(interval) {
        if (interval === "1wk") return 7 * 86400000;
        const m = /(\d+)([smhd])/.exec(String(interval || ""));
        if (!m) throw new DataProviderError("INVALID_INTERVAL", { provider: "yahoo", message: "Unsupported Yahoo Finance interval: " + interval });
        const n = Number(m[1]);
        const unit = m[2];
        const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
        return n * multipliers[unit];
    }

    getCapabilities() {
        return {
            maxBars: MAX_BARS,
            supportedIntervals: [...SUPPORTED_INTERVALS],
            streaming: false
        };
    }

    getStatus() {
        return {
            connected: this._connected,
            authorized: !!this._apiKey,
            lastHeartbeat: this._lastHeartbeat
        };
    }

    async cleanup() {
        this._connected = false;
        this._symbolMap.clear();
        this._lastHeartbeat = null;
        if (this._yahooImpl && typeof this._yahooImpl.cleanup === "function") {
            try { this._yahooImpl.cleanup(); } catch { /* no-op */ }
        }
    }
}

function create(opts = {}) {
    return new YahooFinanceProvider(opts);
}

module.exports = {
    YahooFinanceProvider,
    create,
    MAX_BARS,
    SUPPORTED_INTERVALS
};
