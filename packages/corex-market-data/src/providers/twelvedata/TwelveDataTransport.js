"use strict";

const { bus, EVENTS } = require("@events/bus");
const logger = require("@utils/logger");
const { TwelveDataRestClient } = require("./TwelveDataRestClient");
const { TwelveDataWebSocketClient } = require("./TwelveDataWebSocketClient");

class TwelveDataTransport {
    constructor(options = {}) {
        this.config = {
            restBase: options.restBase || "https://api.twelvedata.com",
            wsBase: options.wsBase || "wss://ws.twelvedata.com/v1/quotes/price",
            apiKey: options.apiKey == null ? null : String(options.apiKey),
            websocketEnabled: options.websocketEnabled !== false,
            heartbeatMs: Number(options.heartbeatMs || 10000),
            heartbeatTimeoutMs: Number(options.heartbeatTimeoutMs || 30000),
            reconnectMaxDelayMs: Number(options.reconnectMaxDelayMs || 30000)
        };

        this.symbols = new Set();
        this._lastPriceBySymbol = new Map();
        this._lastPriceAtBySymbol = new Map();

        this.restClient = new TwelveDataRestClient({
            config: this.config,
            getApiKey: () => this.config.apiKey,
            normalize: (data, symbolOverride) => this._normalize(data, symbolOverride)
        });

        this.websocketClient = new TwelveDataWebSocketClient({
            config: this.config,
            getApiKey: () => this.config.apiKey,
            WebSocketImpl: options.WebSocketImpl,
            onTick: (data) => {
                const tick = this._normalize(data);
                this.lastLatency = Math.max(0, Date.now() - tick.time);
                this._lastPriceBySymbol.set(tick.symbol, Number(tick.price));
                this._lastPriceAtBySymbol.set(tick.symbol, Date.now());
                bus.emit(EVENTS.MARKET.TICK, tick);
            },
            onStatus: () => {}
        });
    }

    get httpClient() {
        return this.restClient.httpClient;
    }

    get stream() {
        return this.websocketClient.stream;
    }

    get isConnected() {
        return this.websocketClient.connected;
    }

    get reconnectAttempts() {
        return this.websocketClient.reconnectAttempts;
    }

    get nextReconnectAt() {
        return this.websocketClient.nextReconnectAt;
    }

    get lastDisconnectAt() {
        return this.websocketClient.lastDisconnectAt;
    }

    get lastDisconnectReason() {
        return this.websocketClient.lastDisconnectReason;
    }

    get lastLatency() {
        return this.websocketClient.lastLatency;
    }

    set lastLatency(value) {
        this.websocketClient.lastLatency = Number(value || 0);
    }

    applyRuntimeConfig(next = {}) {
        const keyChanged = next.apiKey != null && String(next.apiKey) !== this.config.apiKey;
        if (next.apiKey != null) this.config.apiKey = String(next.apiKey || "");
        if (next.websocketEnabled != null) this.config.websocketEnabled = !!next.websocketEnabled;

        if (keyChanged || next.websocketEnabled != null) {
            this.websocketClient.cleanup();
            if (this.config.websocketEnabled && this.symbols.size) this.connect();
        }
    }

    _normalize(data, symbolOverride = null) {
        const price = Number(data.price ?? data.close ?? 0);
        let time = Number(data.time ?? data.timestamp);
        if (!Number.isFinite(time)) time = Date.parse(data.datetime);
        if (time < 10000000000) time *= 1000;

        return {
            symbol: data.symbol || symbolOverride,
            time,
            open: Number(data.open ?? price),
            high: Number(data.high ?? price),
            low: Number(data.low ?? price),
            close: price,
            price,
            volume: data.volume == null ? null : Number(data.volume),
            is_live: !!data.event || data.is_live === true
        };
    }

    updateSymbols(symbols = []) {
        this.symbols = new Set((Array.isArray(symbols) ? symbols : []).filter(Boolean));
        this.websocketClient.updateSymbols([...this.symbols]);
    }

    subscribe(symbols = []) {
        const next = new Set([...this.symbols, ...(Array.isArray(symbols) ? symbols : [])].filter(Boolean));
        this.updateSymbols([...next]);
        return this.connect();
    }

    async connect() {
        if (!this.symbols.size) {
            return { connected: false, deferred: true, reason: "SYMBOLS_NOT_REGISTERED" };
        }
        if (!this.config.apiKey) {
            return { connected: false, deferred: true, reason: "PROVIDER_KEY_MISSING" };
        }
        return this.websocketClient.connect([...this.symbols]);
    }

    async fetchHistory(options = {}) {
        return this.restClient.fetchHistory(options);
    }

    async fetchLatestPrice(symbol) {
        const tick = await this.restClient.fetchLatestPrice(symbol);
        if (tick) {
            this._lastPriceBySymbol.set(tick.symbol, Number(tick.price));
            this._lastPriceAtBySymbol.set(tick.symbol, Date.now());
        }
        return tick;
    }

    getLastKnownPrice(symbol, maxAgeMs = 60000) {
        const key = String(symbol || "").trim();
        const price = Number(this._lastPriceBySymbol.get(key));
        const timestamp = Number(this._lastPriceAtBySymbol.get(key) || 0);
        if (!key || !Number.isFinite(price) || price <= 0) return null;
        if (maxAgeMs > 0 && Date.now() - timestamp > maxAgeMs) return null;
        return { symbol: key, price, ts: timestamp };
    }

    getStatus() {
        const websocketStatus = this.websocketClient.getStatus();
        return {
            provider: "Twelve Data",
            source: "runtime-provider-instance",
            ...websocketStatus,
            connected: this.isConnected,
            state: this.websocketClient.connectionState,
            reconnectAttempts: this.reconnectAttempts,
            lastLatency: this.lastLatency,
            symbols: [...this.symbols],
            nextReconnectAt: this.nextReconnectAt,
            lastDisconnectAt: this.lastDisconnectAt,
            lastDisconnectReason: this.lastDisconnectReason,
            websocketEnabled: this.config.websocketEnabled
        };
    }

    async cleanup() {
        this.websocketClient.cleanup();
        this.restClient.cleanup();
        this.symbols.clear();
        this._lastPriceBySymbol.clear();
        this._lastPriceAtBySymbol.clear();
        logger.info("Twelve Data provider transport closed.");
    }
}

module.exports = { TwelveDataTransport };
