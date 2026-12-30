"use strict";

const WebSocket = require("ws");

function sanitizeDiagnosticText(value, maxLength = 240) {
    return String(value || "")
        .replace(/([?&](?:apikey|api_key|token|key)=)[^&\\s]+/gi, "$1[redacted]")
        .slice(0, maxLength);
}

class TwelveDataWebSocketClient {
    constructor({ config, getApiKey, onTick, onStatus, WebSocketImpl = WebSocket }) {
        this.config = config;
        this.WebSocketImpl = WebSocketImpl;
        this.getApiKey = getApiKey;
        this.onTick = onTick;
        this.onStatus = onStatus;
        this.stream = null;
        this.symbols = new Set();
        this.reconnectAttempts = 0;
        this.nextReconnectAt = 0;
        this.lastDisconnectAt = 0;
        this.lastDisconnectReason = null;
        this.lastError = null;
        this.lastClose = null;
        this.lastConnectedAt = 0;
        this.connectionAttempts = 0;
        this.lastLatency = 0;
        this.heartbeatTimer = null;
        this.heartbeatWatchdogTimer = null;
        this.lastMessageAt = null;
        this.reconnectTimer = null;
        this.closedByOwner = false;
    }

    connect(symbols = this.symbols) {
        this.updateSymbols(symbols);
        if (!this.config.websocketEnabled || this.symbols.size === 0 || !this.getApiKey()) {
            return { connected: false, deferred: true, reason: "CONNECTION_NOT_READY" };
        }

        if (this.stream?.readyState === WebSocket.CONNECTING) return;
        if (this.stream?.readyState === WebSocket.OPEN) return;

        this.closedByOwner = false;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        this.connectionAttempts += 1;
        const socket = new this.WebSocketImpl(`${this.config.wsBase}?apikey=${encodeURIComponent(this.getApiKey())}`);
        this.stream = socket;
        this.onStatus?.();

        socket.on("open", () => {
            this.reconnectAttempts = 0;
            this.nextReconnectAt = 0;
            this.lastConnectedAt = Date.now();
            this.lastMessageAt = this.lastConnectedAt;
            this.lastDisconnectReason = null;
            this.lastError = null;
            this._send("subscribe", [...this.symbols]);
            this._startHeartbeat();
            this.onStatus?.();
        });

        socket.on("message", (raw) => {
            try {
                const message = JSON.parse(String(raw));
                this.lastMessageAt = Date.now();
                if (message.event !== "price" || message.price == null) return;
                const tick = this._normalize(message);
                this.lastLatency = Math.max(0, Date.now() - tick.time);
                this.onTick?.(tick);
            } catch (error) {
                this.lastDisconnectReason = `WS_MESSAGE_PARSE_ERROR:${error.message}`;
            }
        });

        socket.on("close", (code, reason) => {
            const closeReason = reason ? sanitizeDiagnosticText(reason) : "";
            this.lastClose = {
                code: Number(code || 0),
                reason: closeReason,
                at: Date.now()
            };
            this._onDisconnect(`WS_CLOSE:${Number(code || 0)}${closeReason ? `:${closeReason}` : ""}`);
        });

        socket.on("error", (error) => {
            this.lastError = {
                code: String(error?.code || ""),
                message: sanitizeDiagnosticText(error?.message || "WebSocket transport error"),
                errno: error?.errno == null ? null : String(error.errno),
                syscall: error?.syscall == null ? null : String(error.syscall),
                hostname: error?.hostname == null ? null : String(error.hostname)
            };
            this._onDisconnect(`WS_ERROR:${this.lastError.code || this.lastError.message}`);
        });
    }

    updateSymbols(symbols = []) {
        const next = new Set((Array.isArray(symbols) ? symbols : []).filter(Boolean));
        const added = [...next].filter((symbol) => !this.symbols.has(symbol));
        const removed = [...this.symbols].filter((symbol) => !next.has(symbol));
        this.symbols = next;

        if (this.stream?.readyState === WebSocket.OPEN) {
            if (added.length) this._send("subscribe", added);
            if (removed.length) this._send("unsubscribe", removed);
        }
    }

    _send(action, symbols) {
        if (!this.stream || this.stream.readyState !== WebSocket.OPEN || !symbols.length) return;
        this.stream.send(JSON.stringify({ action, params: { symbols: symbols.join(",") } }));
    }

    _normalize(message) {
        const price = Number(message.price ?? message.close);
        let time = Number(message.timestamp);
        if (!Number.isFinite(time)) time = Date.parse(message.datetime);
        if (time < 10000000000) time *= 1000;
        return {
            symbol: message.symbol,
            time,
            open: Number(message.open ?? price),
            high: Number(message.high ?? price),
            low: Number(message.low ?? price),
            close: price,
            price,
            volume: Number(message.volume ?? 0),
            is_live: true
        };
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        this.heartbeatTimer = setInterval(() => {
            if (this.stream?.readyState === WebSocket.OPEN) {
                this.stream.send(JSON.stringify({ action: "heartbeat" }));
            }
        }, Math.max(1000, Number(this.config.heartbeatMs || 10000)));
        const timeoutMs = Math.max(1000, Number(this.config.heartbeatTimeoutMs || 30000));
        const watchdogIntervalMs = Math.max(250, Math.min(5000, Math.floor(timeoutMs / 3)));
        this.heartbeatWatchdogTimer = setInterval(() => {
            const socket = this.stream;
            if (!socket || socket.readyState !== WebSocket.OPEN || this.lastMessageAt == null) return;
            if (Date.now() - this.lastMessageAt <= timeoutMs) return;
            this._onDisconnect("WS_STALE_TIMEOUT");
            socket.terminate?.();
        }, watchdogIntervalMs);
        this.heartbeatTimer.unref?.();
        this.heartbeatWatchdogTimer.unref?.();
    }

    _stopHeartbeat() {
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        if (this.heartbeatWatchdogTimer) clearInterval(this.heartbeatWatchdogTimer);
        this.heartbeatTimer = null;
        this.heartbeatWatchdogTimer = null;
    }

    _onDisconnect(reason) {
        this._stopHeartbeat();
        this.lastDisconnectAt = Date.now();
        this.lastDisconnectReason = reason;
        this.onStatus?.();
        if (this.closedByOwner || !this.config.websocketEnabled || !this.symbols.size || !this.getApiKey() || this.reconnectTimer) return;

        this.reconnectAttempts += 1;
        const exponent = Math.min(this.reconnectAttempts, 6);
        const baseDelay = Math.pow(2, exponent) * 1000;
        const cap = Math.max(3000, Number(this.config.reconnectMaxDelayMs || 30000));
        const delay = Math.min(cap, baseDelay + Math.floor(Math.random() * 1000));
        this.nextReconnectAt = Date.now() + delay;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
        }, delay);
    }

    get connected() {
        return this.stream?.readyState === WebSocket.OPEN;
    }

    getStatus() {
        return {
            connected: this.connected,
            state: this.connectionState,
            reconnectAttempts: this.reconnectAttempts,
            nextReconnectAt: this.nextReconnectAt,
            lastDisconnectAt: this.lastDisconnectAt,
            lastDisconnectReason: this.lastDisconnectReason,
            lastError: this.lastError,
            lastClose: this.lastClose,
            lastConnectedAt: this.lastConnectedAt,
            lastMessageAt: this.lastMessageAt,
            heartbeatTimeoutMs: Math.max(1000, Number(this.config.heartbeatTimeoutMs || 30000)),
            connectionAttempts: this.connectionAttempts,
            symbols: [...this.symbols]
        };
    }

    get connectionState() {
        if (!this.config.websocketEnabled) return "DISABLED";
        if (!this.getApiKey() || this.symbols.size === 0) return "NOT_CONFIGURED";

        const readyState = this.stream?.readyState;
        if (readyState === WebSocket.CONNECTING) return "CONNECTING";
        if (readyState === WebSocket.OPEN && !this.reconnectTimer) return "CONNECTED";
        if (readyState === WebSocket.CLOSING) {
            return this.reconnectTimer ? "RECONNECTING" : "CLOSING";
        }
        if (this.reconnectTimer || this.nextReconnectAt > Date.now()) return "RECONNECTING";
        if (this.lastDisconnectReason) return "DISCONNECTED";
        return "IDLE";
    }

    cleanup() {
        this.closedByOwner = true;
        this._stopHeartbeat();
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
        this.nextReconnectAt = 0;
        if (this.stream) {
            const socket = this.stream;
            this.stream = null;
            socket.removeAllListeners();
            if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
                socket.terminate();
            }
        }
    }
}

module.exports = { TwelveDataWebSocketClient };
