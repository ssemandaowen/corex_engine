"use strict";

const { EventEmitter } = require("events");
const { TwelveDataWebSocketClient } = require("../src/providers/twelvedata/TwelveDataWebSocketClient");

class FakeWebSocket extends EventEmitter {
    static instances = [];
    constructor(url) {
        super();
        this.url = url;
        this.readyState = 0;
        this.sent = [];
        FakeWebSocket.instances.push(this);
    }
    send(payload) { this.sent.push(JSON.parse(payload)); }
    terminate() { this.readyState = 3; }
    open() {
        this.readyState = 1;
        this.emit("open");
    }
    message(value) {
        this.emit("message", Buffer.from(JSON.stringify(value)));
    }
}

describe("TwelveDataWebSocketClient", () => {
    let client;
    let ticks;

    beforeEach(() => {
        FakeWebSocket.instances = [];
        ticks = [];
        client = new TwelveDataWebSocketClient({
            config: {
                wsBase: "wss://example.invalid/quotes",
                websocketEnabled: true,
                heartbeatMs: 60000,
                reconnectMaxDelayMs: 30000
            },
            getApiKey: () => "account-key",
            onTick: (tick) => ticks.push(tick),
            WebSocketImpl: FakeWebSocket
        });
    });

    afterEach(() => client.cleanup());

    test("does not open a socket before a symbol is registered", () => {
        const result = client.connect([]);
        expect(result).toMatchObject({ deferred: true });
        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    test("opens an account-keyed socket, subscribes symbols and normalizes price events", () => {
        client.connect(["EUR/USD"]);
        const socket = FakeWebSocket.instances[0];
        expect(socket.url).toBe("wss://example.invalid/quotes?apikey=account-key");

        socket.open();
        expect(socket.sent[0]).toEqual({
            action: "subscribe",
            params: { symbols: "EUR/USD" }
        });

        socket.message({
            event: "price",
            symbol: "EUR/USD",
            price: "1.085",
            timestamp: "1700000000"
        });

        expect(ticks).toHaveLength(1);
        expect(ticks[0]).toMatchObject({
            symbol: "EUR/USD",
            price: 1.085,
            close: 1.085,
            time: 1700000000000,
            is_live: true
        });
    });

    test("reports connecting, connected and reconnecting states explicitly", () => {
        client.connect(["EUR/USD"]);
        const socket = FakeWebSocket.instances[0];
        expect(client.connectionState).toBe("CONNECTING");

        socket.open();
        expect(client.connectionState).toBe("CONNECTED");

        socket.readyState = 3;
        socket.emit("close", 1006, Buffer.from("abnormal closure"));
        expect(client.connectionState).toBe("RECONNECTING");
        expect(client.nextReconnectAt).toBeGreaterThan(Date.now());
    });

    test("retains structured transport and close diagnostics without exposing credentials", () => {
        client.connect(["EUR/USD"]);
        const socket = FakeWebSocket.instances[0];
        const error = Object.assign(new Error("getaddrinfo ENOTFOUND ws.twelvedata.com"), {
            code: "ENOTFOUND",
            errno: -3008,
            syscall: "getaddrinfo",
            hostname: "ws.twelvedata.com"
        });
        socket.emit("error", error);
        socket.readyState = 3;
        socket.emit("close", 1006, Buffer.from("abnormal closure"));

        const status = client.getStatus();
        expect(status.lastError).toMatchObject({
            code: "ENOTFOUND",
            syscall: "getaddrinfo",
            hostname: "ws.twelvedata.com"
        });
        expect(status.lastClose).toMatchObject({ code: 1006, reason: "abnormal closure" });
        expect(JSON.stringify(status)).not.toContain("account-key");
    });

    test("detects a silent half-open socket and schedules reconnect", () => {
        jest.useFakeTimers();
        try {
            client.config.heartbeatTimeoutMs = 1200;
            client.connect(["EUR/USD"]);
            const socket = FakeWebSocket.instances[0];
            socket.open();

            jest.advanceTimersByTime(2000);

            expect(client.lastDisconnectReason).toBe("WS_STALE_TIMEOUT");
            expect(client.connectionState).toBe("RECONNECTING");
            expect(client.getStatus().lastMessageAt).not.toBeNull();
        } finally {
            client.cleanup();
            jest.useRealTimers();
        }
    });

    test("does not resend the complete subscription set on repeated connect calls", () => {
        client.connect(["EUR/USD"]);
        const socket = FakeWebSocket.instances[0];
        socket.open();
        const sentCount = socket.sent.length;
        client.connect(["EUR/USD"]);
        expect(socket.sent).toHaveLength(sentCount);
    });

    test("sends only subscription deltas when the tracked symbol set changes", () => {
        client.connect(["EUR/USD"]);
        const socket = FakeWebSocket.instances[0];
        socket.open();

        client.updateSymbols(["EUR/USD", "GBP/USD"]);
        client.updateSymbols(["GBP/USD"]);

        expect(socket.sent.slice(1)).toEqual([
            { action: "subscribe", params: { symbols: "GBP/USD" } },
            { action: "unsubscribe", params: { symbols: "EUR/USD" } }
        ]);
    });
});
