"use strict";

const axiosDefault = require("axios");
const { StringDecoder } = require("string_decoder");
const { SymbolNormalizer } = require("corex-broker-contract");
const { bus, EVENTS } = require("@events/bus");
const { DataProviderError } = require("../DataProviderContract");
const { DATA_PROVIDER_PLUGIN_CONTRACT_VERSION } = require("../ProviderPluginContract");

const OANDA_HOSTS = Object.freeze({
    practice: "https://api-fxpractice.oanda.com",
    live: "https://api-fxtrade.oanda.com"
});
const OANDA_STREAM_HOSTS = Object.freeze({
    practice: "https://stream-fxpractice.oanda.com",
    live: "https://stream-fxtrade.oanda.com"
});
const GRANULARITIES = Object.freeze({
    "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30",
    "1h": "H1", "4h": "H4", "1d": "D", "1wk": "W"
});
const MAX_BARS = 5000;

function toOandaInstrument(symbol) {
    const canonical = SymbolNormalizer.normalize(symbol).symbol;
    if (!/^[A-Z]{6}$/.test(canonical)) {
        throw new DataProviderError("SYMBOL_UNSUPPORTED", {
            provider: "oanda", symbol: canonical,
            message: "OANDA v20 FX instruments must map to a six-letter currency pair."
        });
    }
    return canonical.slice(0, 3) + "_" + canonical.slice(3);
}

function toEpochMs(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : null;
}

class OandaDataProvider {
    constructor(options = {}) {
        this._token = options.token || options.apiToken || null;
        this._accountId = options.accountId || null;
        this._sourceId = options.sourceId || null;
        const environment = options.environment || "practice";
        if (environment !== "practice" && environment !== "live") {
            throw new TypeError("OANDA environment must be practice or live");
        }
        this._environment = environment;
        this._axios = options.axios || axiosDefault;
        this._connected = false;
        this._lastHeartbeat = null;
        this._stream = null;
        this._streamAbort = null;
        this._symbols = new Map();
        this._decoder = new StringDecoder("utf8");
        this._pending = "";
        this._closed = false;
    }

    _assertCredentials() {
        if (!this._token || !this._accountId) {
            throw new DataProviderError("PROVIDER_KEY_MISSING", {
                provider: "oanda",
                message: "OANDA data access requires an account-scoped token and account ID."
            });
        }
    }

    _headers() {
        return { Authorization: "Bearer " + this._token, Accept: "application/json" };
    }

    async connect() {
        this._assertCredentials();
        this._connected = true;
        this._closed = false;
        return;
    }

    async fetchHistory({ symbol, interval, outputsize = MAX_BARS, signal } = {}) {
        this._assertCredentials();
        const instrument = toOandaInstrument(symbol);
        const granularity = GRANULARITIES[interval];
        if (!granularity) {
            throw new DataProviderError("INVALID_INTERVAL", {
                provider: "oanda", symbol,
                message: "Unsupported OANDA candle interval: " + interval
            });
        }
        const count = Math.min(MAX_BARS, Math.max(1, Number(outputsize) || MAX_BARS));
        try {
            const response = await this._axios.get(
                OANDA_HOSTS[this._environment] + "/v3/instruments/" + instrument + "/candles",
                {
                    headers: this._headers(),
                    params: { granularity, count, price: "M" },
                    signal
                }
            );
            const candles = response?.data?.candles;
            if (!Array.isArray(candles)) {
                throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                    provider: "oanda", symbol,
                    message: "OANDA returned an invalid candle response."
                });
            }
            this._lastHeartbeat = Date.now();
            return candles.filter((candle) => candle && candle.complete !== false)
                .map((candle) => {
                    const mid = candle.mid || {};
                    const time = toEpochMs(candle.time);
                    const open = Number(mid.o);
                    const high = Number(mid.h);
                    const low = Number(mid.l);
                    const close = Number(mid.c);
                    if (!time || ![open, high, low, close].every(Number.isFinite)) return null;
                    return {
                        time, open, high, low, close,
                        volume: Number(candle.volume) || 0,
                        symbol: SymbolNormalizer.normalize(symbol).symbol
                    };
                }).filter(Boolean);
        } catch (error) {
            if (signal?.aborted || error?.name === "AbortError" || error?.code === "ERR_CANCELED") throw error;
            if (error instanceof DataProviderError) throw error;
            const status = error?.response?.status;
            const code = status === 401 || status === 403 ? "AUTH_FAILED"
                : status === 404 ? "SYMBOL_NOT_FOUND"
                    : status === 429 ? "RATE_LIMITED" : "PROVIDER_UNAVAILABLE";
            throw new DataProviderError(code, {
                provider: "oanda", symbol,
                message: "OANDA historical request failed" + (status ? " (HTTP " + status + ")" : "")
            });
        }
    }

    async subscribe(symbols) {
        this._assertCredentials();
        let changed = false;
        for (const symbol of (Array.isArray(symbols) ? symbols : [])) {
            const canonical = SymbolNormalizer.normalize(symbol).symbol;
            const instrument = toOandaInstrument(canonical);
            if (!this._symbols.has(instrument)) changed = true;
            this._symbols.set(instrument, canonical);
        }
        if (!this._symbols.size || this._closed) return;
        if (this._stream && !changed) return;
        if (this._stream) this._stopStream();
        this._streamAbort = new AbortController();
        const instruments = Array.from(this._symbols.keys()).join(",");
        let response;
        try {
            response = await this._axios.get(
                OANDA_STREAM_HOSTS[this._environment] + "/v3/accounts/" +
                    encodeURIComponent(this._accountId) + "/pricing/stream",
                {
                    headers: this._headers(),
                    params: { instruments },
                    responseType: "stream",
                    signal: this._streamAbort.signal
                }
            );
        } catch (error) {
            this._streamAbort = null;
            if (error?.name === "AbortError" || error?.code === "ERR_CANCELED") throw error;
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: "oanda",
                message: "OANDA pricing stream could not be opened."
            });
        }
        const stream = response.data;
        this._stream = stream;
        this._pending = "";
        this._decoder = new StringDecoder("utf8");
        stream.on("data", (chunk) => this._consumeChunk(chunk));
        stream.on("end", () => {
            if (this._stream === stream) { this._stream = null; this._connected = false; }
        });
        stream.on("error", () => {
            if (this._stream === stream) { this._stream = null; this._connected = false; }
        });
        this._connected = true;
    }

    _consumeChunk(chunk) {
        this._pending += this._decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const lines = this._pending.split("\n");
        this._pending = lines.pop() || "";
        for (const line of lines) this._consumeLine(line);
    }

    _consumeLine(line) {
        if (!line.trim()) return;
        let record;
        try { record = JSON.parse(line); } catch { return; }
        this._lastHeartbeat = Date.now();
        if (record.type !== "PRICE" || !record.instrument) return;
        const canonical = this._symbols.get(record.instrument);
        if (!canonical) return;
        const bid = Number(record.bids?.[0]?.price);
        const ask = Number(record.asks?.[0]?.price);
        const price = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2
            : Number.isFinite(bid) ? bid : Number.isFinite(ask) ? ask : null;
        if (price === null) return;
        const time = toEpochMs(record.time) || Date.now();
        bus.emit(EVENTS.MARKET.TICK, {
            ...(this._sourceId && { providerSourceId: this._sourceId }),
            symbol: canonical, time, price,
            ...(Number.isFinite(bid) && { bid }),
            ...(Number.isFinite(ask) && { ask }),
            volume: 0
        });
    }

    async unsubscribe(symbols) {
        for (const symbol of (Array.isArray(symbols) ? symbols : [])) {
            const canonical = SymbolNormalizer.normalize(symbol).symbol;
            this._symbols.delete(toOandaInstrument(canonical));
        }
        this._stopStream();
        if (this._symbols.size && !this._closed) await this.subscribe([]);
    }

    _stopStream() {
        if (this._streamAbort) this._streamAbort.abort();
        if (this._stream && typeof this._stream.destroy === "function") this._stream.destroy();
        this._stream = null;
        this._streamAbort = null;
        this._pending = "";
        this._connected = false;
    }

    getCapabilities() {
        return { historical: { supported: true }, realtime: { supported: true }, replay: { supported: false } };
    }

    getStatus() {
        return {
            connected: this._connected,
            authorized: !!(this._token && this._accountId),
            lastHeartbeat: this._lastHeartbeat,
            symbols: Array.from(this._symbols.values())
        };
    }

    async cleanup() {
        this._closed = true;
        this._stopStream();
        this._symbols.clear();
        this._lastHeartbeat = null;
    }
}

const OANDA_PLUGIN_DESCRIPTOR = Object.freeze({
    contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    id: "oanda",
    version: "1.0.0",
    sideEffectRisk: "can-trade",
    capabilities: Object.freeze({
        historical: Object.freeze({
            supported: true,
            intervals: Object.freeze(Object.keys(GRANULARITIES)),
            maxBars: MAX_BARS,
            pagination: "none",
            evidenceCapability: "candles / rest-range / bar-open-time",
            evidence: Object.freeze({ state: "documented", recordRef: "evidence/oanda.md" })
        }),
        realtime: Object.freeze({
            supported: true,
            transport: "http-stream",
            evidenceCapability: "quotes / http-stream / event-time",
            evidence: Object.freeze({ state: "documented", recordRef: "evidence/oanda.md" })
        }),
        replay: Object.freeze({ supported: false }),
        priceComponents: Object.freeze(["mid", "bid", "ask"])
    })
});

class OandaPluginAdapter extends OandaDataProvider {}

function registerOandaPlugin(registry) {
    if (!registry || typeof registry.register !== "function") {
        throw new TypeError("a ProviderPluginRegistry instance is required");
    }
    return registry.register(OANDA_PLUGIN_DESCRIPTOR, (options) => new OandaPluginAdapter(options));
}

module.exports = {
    OANDA_PLUGIN_DESCRIPTOR,
    OandaDataProvider,
    OandaPluginAdapter,
    registerOandaPlugin,
    toOandaInstrument,
    GRANULARITIES,
    MAX_BARS
};
