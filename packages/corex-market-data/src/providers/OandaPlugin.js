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
    "1h": "H1", "4h": "H4", "1d": "D", "1wk": "W", "1mo": "M"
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
        this._reconnectAttempt = 0;
        this._reconnectTimer = null;
        this._heartbeatTimer = null;
        this._reconnectBaseDelayMs = Number.isFinite(Number(options.reconnectBaseDelayMs)) ? Math.max(1, Number(options.reconnectBaseDelayMs)) : 1000;
        this._reconnectMaxDelayMs = Number.isFinite(Number(options.reconnectMaxDelayMs)) ? Math.max(this._reconnectBaseDelayMs, Number(options.reconnectMaxDelayMs)) : 30000;
        this._heartbeatTimeoutMs = Number.isFinite(Number(options.heartbeatTimeoutMs)) ? Math.max(1000, Number(options.heartbeatTimeoutMs)) : 30000;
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
        if (signal?.aborted) {
            const abortError = signal.reason instanceof Error ? signal.reason : new Error("OANDA historical request cancelled");
            if (!abortError.name || abortError.name === "Error") abortError.name = "AbortError";
            throw abortError;
        }
        const requestedCount = outputsize == null ? MAX_BARS : Number(outputsize);
        if (!Number.isSafeInteger(requestedCount) || requestedCount < 1) {
            throw new DataProviderError("DATA_INVALID", { provider: "oanda", symbol, message: "outputsize must be a positive integer." });
        }
        const count = Math.min(MAX_BARS, requestedCount);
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
                    if (!time || ![open, high, low, close].every(Number.isFinite) ||
                        open <= 0 || high <= 0 || low <= 0 || close <= 0 ||
                        high < Math.max(open, close, low) || low > Math.min(open, close, high)) return null;
                    const priceCount = candle.volume == null ? null : Number(candle.volume);
                    return {
                        time, open, high, low, close,
                        // OANDA's candle volume is a count of prices, not traded units.
                        volume: null,
                        metadata: { providerPriceCount: Number.isFinite(priceCount) && priceCount >= 0 ? priceCount : null },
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
        if (this._stream || this._reconnectTimer) this._stopStream();
        this._reconnectAttempt = 0;
        await this._openStream();
    }

    async _openStream() {
        if (this._closed || !this._symbols.size) return;
        const controller = new AbortController();
        this._streamAbort = controller;
        const instruments = Array.from(this._symbols.keys()).join(",");
        let response;
        try {
            response = await this._axios.get(
                OANDA_STREAM_HOSTS[this._environment] + "/v3/accounts/" +
                    encodeURIComponent(this._accountId) + "/pricing/stream",
                {
                    headers: this._headers(), params: { instruments },
                    responseType: "stream", signal: controller.signal
                }
            );
        } catch (error) {
            if (this._streamAbort === controller) this._streamAbort = null;
            if (controller.signal.aborted || this._closed || error?.name === "AbortError" || error?.code === "ERR_CANCELED") throw error;
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: "oanda", message: "OANDA pricing stream could not be opened."
            });
        }
        if (this._closed || controller.signal.aborted) {
            response?.data?.destroy?.();
            return;
        }
        const stream = response?.data;
        if (!stream || typeof stream.on !== "function") {
            if (this._streamAbort === controller) this._streamAbort = null;
            controller.abort();
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: "oanda", message: "OANDA returned an invalid pricing stream."
            });
        }
        this._stream = stream;
        this._pending = "";
        this._decoder = new StringDecoder("utf8");
        this._lastHeartbeat = Date.now();
        this._connected = true;
        stream.on("data", (chunk) => this._consumeChunk(chunk));
        stream.once("end", () => this._handleStreamLoss(stream));
        stream.once("error", () => this._handleStreamLoss(stream));
        this._startHeartbeatWatchdog();
    }

    _handleStreamLoss(stream) {
        if (this._stream !== stream) return;
        this._stream = null;
        this._connected = false;
        this._clearHeartbeatWatchdog();
        if (this._streamAbort) this._streamAbort.abort();
        this._streamAbort = null;
        this._scheduleReconnect();
    }

    _scheduleReconnect() {
        if (this._closed || !this._symbols.size || this._reconnectTimer) return;
        const delay = Math.min(this._reconnectMaxDelayMs, this._reconnectBaseDelayMs * (2 ** this._reconnectAttempt));
        this._reconnectAttempt += 1;
        this._reconnectTimer = setTimeout(async () => {
            this._reconnectTimer = null;
            if (this._closed || !this._symbols.size) return;
            try {
                await this._openStream();
            } catch (error) {
                if (!this._closed) this._scheduleReconnect();
            }
        }, delay);
        this._reconnectTimer.unref?.();
    }

    _startHeartbeatWatchdog() {
        this._clearHeartbeatWatchdog();
        const interval = Math.max(250, Math.min(5000, Math.floor(this._heartbeatTimeoutMs / 3)));
        this._heartbeatTimer = setInterval(() => {
            if (this._closed || !this._stream || this._lastHeartbeat == null) return;
            if (Date.now() - this._lastHeartbeat <= this._heartbeatTimeoutMs) return;
            const staleStream = this._stream;
            this._handleStreamLoss(staleStream);
            staleStream.destroy?.();
        }, interval);
        this._heartbeatTimer.unref?.();
    }

    _clearHeartbeatWatchdog() {
        if (this._heartbeatTimer) clearInterval(this._heartbeatTimer);
        this._heartbeatTimer = null;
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
        this._reconnectAttempt = 0;
        if (record.type !== "PRICE" || !record.instrument) return;
        const canonical = this._symbols.get(record.instrument);
        if (!canonical) return;
        const bid = Number(record.bids?.[0]?.price);
        const ask = Number(record.asks?.[0]?.price);
        const time = toEpochMs(record.time);
        // A midpoint is only meaningful when both sides and event time are valid.
        if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid || !time) return;
        const price = (bid + ask) / 2;
        bus.emit(EVENTS.MARKET.TICK, {
            ...(this._sourceId && { providerSourceId: this._sourceId }),
            symbol: canonical, time, price, mid: price, bid, ask,
            volume: null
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
        this._clearHeartbeatWatchdog();
        if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
        this._reconnectAttempt = 0;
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
            reconnecting: Boolean(this._reconnectTimer),
            reconnectAttempt: this._reconnectAttempt,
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
    credentialKeys: Object.freeze(["token"]),
    sideEffectRisk: "can-trade",
    capabilities: Object.freeze({
        historical: Object.freeze({
            supported: true,
            intervals: Object.freeze(Object.keys(GRANULARITIES)),
            maxBars: MAX_BARS,
            pagination: "none",
            evidenceCapability: "candles / rest-range / bar-open-time",
            evidence: Object.freeze({ state: "observed", recordRef: "evidence/oanda.md" })
        }),
        realtime: Object.freeze({
            supported: true,
            transport: "http-stream",
            evidenceCapability: "quotes / http-stream / event-time",
            evidence: Object.freeze({ state: "observed", recordRef: "evidence/oanda.md" })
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
