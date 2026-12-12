"use strict";

const { EVENTS, WS_EVENT_TYPES, BUS_EVENT_TO_WS } = require("@config/constants");
const { bus } = require("@events/bus");
const { Strategy } = require("corex-strategy-engine");
const MarketFeed = require("../../packages/corex-market-data/src/MarketFeed").MarketFeed;
const broadcaster = require("../services/broadcaster");

describe("WebSocket event propagation contract", () => {
    test("all emitted backtest upload events have defined bus names and WS mappings", () => {
        const uploadEvents = [
            [EVENTS.BACKTEST.UPLOAD_CREATED, WS_EVENT_TYPES.BACKTEST_UPLOAD_CREATED],
            [EVENTS.BACKTEST.UPLOAD_DELETED, WS_EVENT_TYPES.BACKTEST_UPLOAD_DELETED],
            [EVENTS.BACKTEST.UPLOAD_ARCHIVED, WS_EVENT_TYPES.BACKTEST_UPLOAD_ARCHIVED],
        ];

        for (const [event, type] of uploadEvents) {
            expect(typeof event).toBe("string");
            expect(BUS_EVENT_TO_WS).toContainEqual(expect.objectContaining({ event, type, category: "execution" }));
        }
    });

    test("strategy lifecycle events are routed to the strategy channel", () => {
        for (const [event, type] of [
            [EVENTS.SYSTEM.STRATEGY_START, WS_EVENT_TYPES.STRATEGY_START],
            [EVENTS.SYSTEM.STRATEGY_STOP, WS_EVENT_TYPES.STRATEGY_STOP],
            [EVENTS.SYSTEM.STATE_CHANGED, WS_EVENT_TYPES.STRATEGY_STATE],
        ]) {
            expect(BUS_EVENT_TO_WS).toContainEqual(expect.objectContaining({ event, type, category: "strategy" }));
        }
    });

    test("runtime failures and order rejections are mapped to user-scoped operational channels", () => {
        expect(BUS_EVENT_TO_WS).toContainEqual(expect.objectContaining({
            event: EVENTS.RUNTIME.FAILED,
            type: WS_EVENT_TYPES.RUNTIME_FAILED,
            category: "runtime",
        }));
        expect(BUS_EVENT_TO_WS).toContainEqual(expect.objectContaining({
            event: EVENTS.ORDER.REJECTED,
            type: WS_EVENT_TYPES.ORDER_REJECTED,
            category: "execution",
        }));

        const sent = [];
        const foreignSent = [];
        const owner = {
            readyState: 1,
            bufferedAmount: 0,
            userId: "user-a",
            subscriptions: { channels: new Set(["runtime", "execution"]), symbols: new Set() },
            send: (message) => sent.push(JSON.parse(message)),
        };
        const foreign = {
            readyState: 1,
            bufferedAmount: 0,
            userId: "user-b",
            subscriptions: { channels: new Set(["runtime", "execution"]), symbols: new Set() },
            send: (message) => foreignSent.push(JSON.parse(message)),
        };
        const previousServer = broadcaster.wss;
        broadcaster.wss = { clients: new Set([owner, foreign]) };

        try {
            broadcaster.transmit(WS_EVENT_TYPES.RUNTIME_FAILED, {
                runtimeId: "user-a::strategy::EURUSD::PAPER",
                errorCode: "BROKER_INIT_FAILED",
            }, { userId: "user-a", accountId: "account-a", runtimeId: "user-a::strategy::EURUSD::PAPER", category: "runtime" });

            broadcaster.transmit(WS_EVENT_TYPES.ORDER_REJECTED, {
                runtimeId: "user-a::strategy::EURUSD::PAPER",
                orderId: "reject-1",
                status: "REJECTED",
                reason: "INSUFFICIENT_MARGIN",
            }, { userId: "user-a", accountId: "account-a", runtimeId: "user-a::strategy::EURUSD::PAPER", category: "execution" });

            expect(sent).toHaveLength(2);
            expect(sent.map((event) => event.type)).toEqual([WS_EVENT_TYPES.RUNTIME_FAILED, WS_EVENT_TYPES.ORDER_REJECTED]);
            expect(sent.every((event) => event.meta.userId === "user-a")).toBe(true);
            expect(foreignSent).toHaveLength(0);
        } finally {
            broadcaster.wss = previousServer;
        }
    });

    test("a real strategy tick reaches the subscribed browser as DATA_CANDLE", async () => {
        const received = [];
        const foreign = [];
        const runtimeId = "user-live::strategy-live::EURUSD::PAPER";
        const previousServer = broadcaster.wss;
        const owner = {
            readyState: 1, bufferedAmount: 0, userId: "user-live",
            subscriptions: { channels: new Set(["market"]), symbols: new Set(["EURUSD"]) },
            send: (message) => received.push(JSON.parse(message)),
        };
        const otherUser = {
            readyState: 1, bufferedAmount: 0, userId: "user-other",
            subscriptions: { channels: new Set(["market"]), symbols: new Set(["EURUSD"]) },
            send: (message) => foreign.push(JSON.parse(message)),
        };
        const feed = new MarketFeed();
        class BrowserDeliveryStrategy extends Strategy {
            static timeframe = "1m";
            onBar() { return null; }
        }
        const instance = new BrowserDeliveryStrategy({ runtimeId, symbols: ["EURUSD"], timeframe: "1m" });
        const entry = {
            runtimeId, userId: "user-live", accountId: "account-live",
            symbol: "EURUSD", mode: "PAPER", actualState: "ACTIVE",
            instance, broker: { onTick: async () => {} }
        };
        const mapping = BUS_EVENT_TO_WS.find((item) => item.event === EVENTS.MARKET.CANDLE);
        const relay = (payload, meta) => broadcaster.transmit(mapping.type, payload, {
            ...meta, category: mapping.category
        });
        broadcaster.wss = { clients: new Set([owner, otherUser]) };
        bus.on(EVENTS.MARKET.CANDLE, relay);

        try {
            await feed._feedRuntime(entry, { symbol: "EURUSD", time: 1_000, price: 1.1, volume: 2 });
            expect(received).toHaveLength(1);
            expect(received[0]).toMatchObject({
                type: WS_EVENT_TYPES.DATA_CANDLE,
                payload: {
                    runtimeId, symbol: "EURUSD", timeframe: "1m",
                    time: 0, open: 1.1, high: 1.1, low: 1.1, close: 1.1,
                    volume: 2, isClosed: false
                },
                meta: { userId: "user-live", runtimeId, category: "market" }
            });
            expect(foreign).toHaveLength(0);
        } finally {
            bus.off(EVENTS.MARKET.CANDLE, relay);
            broadcaster.wss = previousServer;
            instance.destroy();
        }
    });

    test("runtime candles are delivered only to the owning user and subscribed symbol", () => {
        const ownerMessages = [];
        const foreignMessages = [];
        const wrongSymbolMessages = [];
        const previousServer = broadcaster.wss;
        const runtimeId = "user-a::strategy-a::EURUSD::PAPER";
        broadcaster.wss = {
            clients: new Set([
                {
                    readyState: 1, bufferedAmount: 0, userId: "user-a",
                    subscriptions: { channels: new Set(["market"]), symbols: new Set(["EURUSD"]) },
                    send: (message) => ownerMessages.push(JSON.parse(message)),
                },
                {
                    readyState: 1, bufferedAmount: 0, userId: "user-b",
                    subscriptions: { channels: new Set(["market"]), symbols: new Set(["EURUSD"]) },
                    send: (message) => foreignMessages.push(JSON.parse(message)),
                },
                {
                    readyState: 1, bufferedAmount: 0, userId: "user-a",
                    subscriptions: { channels: new Set(["market"]), symbols: new Set(["GBPUSD"]) },
                    send: (message) => wrongSymbolMessages.push(JSON.parse(message)),
                },
            ])
        };

        try {
            broadcaster.transmit(WS_EVENT_TYPES.DATA_CANDLE, {
                runtimeId, symbol: "EURUSD", timeframe: "1m", time: 60_000,
                open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 5, isClosed: false
            }, {
                userId: "user-a", accountId: "account-a", runtimeId, category: "market"
            });

            expect(ownerMessages).toHaveLength(1);
            expect(ownerMessages[0].type).toBe(WS_EVENT_TYPES.DATA_CANDLE);
            expect(ownerMessages[0].meta.runtimeId).toBe(runtimeId);
            expect(foreignMessages).toHaveLength(0);
            expect(wrongSymbolMessages).toHaveLength(0);
        } finally {
            broadcaster.wss = previousServer;
        }
    });

    test("executed strategy signals are mapped to the strategy channel", () => {
        expect(BUS_EVENT_TO_WS).toContainEqual(expect.objectContaining({
            event: EVENTS.STRATEGY.SIGNAL_EXECUTED,
            type: WS_EVENT_TYPES.STRATEGY_SIGNAL_EXECUTED,
            category: "strategy",
        }));
    });

    test("every bus-to-websocket mapping has a defined event and type", () => {
        for (const mapping of BUS_EVENT_TO_WS) {
            expect(typeof mapping.event).toBe("string");
            expect(mapping.event.length).toBeGreaterThan(0);
            expect(typeof mapping.type).toBe("string");
            expect(mapping.type.length).toBeGreaterThan(0);
            expect(typeof mapping.category).toBe("string");
            expect(mapping.category.length).toBeGreaterThan(0);
        }
    });

    test("WebSocket envelopes retain account and runtime ownership metadata", () => {
        const message = JSON.parse(broadcaster._stringifyWsMessage(
            WS_EVENT_TYPES.STRATEGY_START,
            { runtimeId: "user-17::strategy-1::EURUSD::PAPER", accountId: "cx_pap_123" },
            { userId: "user-17", accountId: "cx_pap_123", runtimeId: "user-17::strategy-1::EURUSD::PAPER", category: "strategy" },
        ));
        expect(message.meta.userId).toBe("user-17");
        expect(message.meta.accountId).toBe("cx_pap_123");
        expect(message.meta.runtimeId).toBe("user-17::strategy-1::EURUSD::PAPER");
    });

    test("payload userId is used when event metadata omits userId", () => {
        expect(broadcaster._resolveScopedUserId({}, { userId: "user-17" })).toBe("user-17");
    });

    test("scoped runtime identifiers resolve the owning user", () => {
        expect(broadcaster._resolveScopedUserId({}, { runtimeId: "user-17::runtime-4" })).toBe("user-17");
    });

    test("user-scoped execution events reach only the matching subscribed client", () => {
        const sent = [];
        const foreignSent = [];
        const client = {
            readyState: 1,
            bufferedAmount: 0,
            userId: "user-17",
            subscriptions: { channels: new Set(["execution"]), symbols: new Set() },
            send: (message) => sent.push(JSON.parse(message)),
        };
        const foreignClient = {
            readyState: 1,
            bufferedAmount: 0,
            userId: "user-99",
            subscriptions: { channels: new Set(["execution"]), symbols: new Set() },
            send: (message) => foreignSent.push(JSON.parse(message)),
        };
        const previousServer = broadcaster.wss;
        broadcaster.wss = { clients: new Set([client, foreignClient]) };

        try {
            broadcaster.transmit(WS_EVENT_TYPES.ORDER_FILLED, {
                userId: "user-17",
                orderId: "order-1",
                status: "FILLED",
            }, { category: "execution" });

            expect(sent).toHaveLength(1);
            expect(sent[0].type).toBe(WS_EVENT_TYPES.ORDER_FILLED);
            expect(sent[0].meta.userId).toBe("user-17");
            expect(foreignSent).toHaveLength(0);
        } finally {
            broadcaster.wss = previousServer;
        }
    });
});
