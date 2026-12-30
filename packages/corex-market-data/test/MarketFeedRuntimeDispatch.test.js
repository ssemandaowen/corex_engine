"use strict";

const MarketFeed = require("../src/MarketFeed").MarketFeed;
const { bus, EVENTS } = require("@events/bus");
const stateManager = require("@utils/stateController");

function makeEntry(overrides = {}) {
    const instance = {
        onMarketData: jest.fn(() => null),
        onFill: jest.fn(),
        ...overrides.instance
    };
    const broker = {
        onTick: jest.fn(async () => {}),
        getPositionSnapshot: jest.fn(() => ({ positions: {}, openCount: 0, totalUnrealized: 0 })),
        handle: jest.fn(async () => ({
            status: "FILLED",
            filled: 1,
            avgFillPrice: 1.1005,
            timestamp: 1_700_000_000_000,
            executionId: "exec-1",
            orderId: "order-1",
            side: "LONG",
            symbol: "EURUSD"
        })),
        ...overrides.broker
    };

    return {
        runtimeId: "user-a::strategy-a::EURUSD::PAPER",
        strategyName: "strategy-a",
        userId: "user-a",
        symbol: "EURUSD",
        mode: "PAPER",
        actualState: "ACTIVE",
        instance,
        broker,
        ...overrides.entry
    };
}

const TICK = {
    symbol: "EURUSD",
    time: 1_700_000_000_000,
    price: 1.1
};

function makeFeed() {
    const feed = new MarketFeed();
    feed.setDeps({
        registry: { forSymbol: () => [], get: () => null },
        onStrategyCrash: jest.fn()
    });
    return feed;
}

describe("MarketFeed runtime dispatch (R2)", () => {
    test("dispatches onFill exactly once per confirmed fill and passes the payload", async () => {
        const entry = makeEntry();
        const feed = makeFeed();

        const signal = { intent: "ENTER", side: "LONG", quantity: 1, price: 1.1, symbol: "EURUSD" };
        entry.instance.onMarketData.mockReturnValue(signal);

        await feed._feedRuntime(entry, TICK);
        await feed._feedRuntime(entry, TICK);

        expect(entry.broker.handle).toHaveBeenCalledTimes(2);
        expect(entry.instance.onFill).toHaveBeenCalledTimes(1);

        const [fill] = entry.instance.onFill.mock.calls[0];
        expect(fill.symbol).toBe("EURUSD");
        expect(fill.side).toBe("LONG");
        expect(fill.quantity).toBe(1);
        expect(fill.fill_price).toBe(1.1005);
        expect(fill.filled_at).toBe(1_700_000_000_000);
        expect(fill.executionId).toBe("exec-1");
        expect(fill.intent).toBe("ENTER");
    });

    test("dispatches broker-originated fills to the matching runtime exactly once", async () => {
        const syncPositionSnapshot = jest.fn();
        const entry = makeEntry({
            instance: { _syncPositionSnapshot: syncPositionSnapshot }
        });
        const feed = new MarketFeed();
        feed.setDeps({
            registry: { forSymbol: () => [], get: (runtimeId) => runtimeId === entry.runtimeId ? entry : null },
            onStrategyCrash: jest.fn()
        });

        feed.start();
        const fill = {
            runtimeId: entry.runtimeId,
            symbol: "EURUSD",
            side: "SELL",
            quantity: 2,
            price: 1.0985,
            status: "FILLED",
            executionId: "broker-stop-exec-1",
            orderId: "broker-stop-order-1",
            timestamp: 1_700_000_000_123
        };
        bus.emit(EVENTS.ORDER.FILLED, fill);
        bus.emit(EVENTS.ORDER.FILLED, fill);
        await feed._dispatchFill(entry, {
            symbol: "EURUSD", side: "SELL", price: 1.0985, intent: "EXIT"
        }, {
            status: "FILLED", filled: 2, avgFillPrice: 1.0985,
            executionId: "broker-stop-exec-1", orderId: "broker-stop-order-1"
        });
        feed.stop();

        expect(entry.instance.onFill).toHaveBeenCalledTimes(1);
        expect(syncPositionSnapshot).toHaveBeenCalledWith(entry.broker.getPositionSnapshot());
        expect(syncPositionSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
            entry.instance.onFill.mock.invocationCallOrder[0]
        );
        expect(entry.instance.onFill).toHaveBeenCalledWith(expect.objectContaining({
            symbol: "EURUSD",
            side: "SELL",
            quantity: 2,
            fill_price: 1.0985,
            executionId: "broker-stop-exec-1"
        }));
    });

    test("marks a stale runtime degraded, alerts, and recovers on the next tick", async () => {
        jest.useFakeTimers();
        const commit = jest.spyOn(stateManager, "commit").mockReturnValue(true);
        const getStatus = jest.spyOn(stateManager, "getStatus").mockReturnValue("ACTIVE");
        const getMeta = jest.spyOn(stateManager, "getMeta").mockReturnValue({ reason: "stale_market_feed" });
        const lost = jest.fn();
        const errors = jest.fn();
        bus.on(EVENTS.MARKET.CONNECTION_LOST, lost);
        bus.on(EVENTS.SYSTEM.ERROR, errors);
        try {
            const entry = makeEntry({ instance: { tfMs: 60_000 } });
            entry.actualState = "ACTIVE";
            const feed = makeFeed();
            feed.setDeps({
                registry: {
                    forSymbol: () => [],
                    get: (runtimeId) => runtimeId === entry.runtimeId ? entry : null
                },
                onStrategyCrash: jest.fn()
            });
            feed._runtimeStats.set(entry.runtimeId, { lastTickAt: Date.now() });
            expect(feed.scheduleStaleFeedCheck(entry.runtimeId)).toBe(true);

            const timeout = Math.max(
                MarketFeed.STALE_FEED_MIN_TIMEOUT_MS,
                Math.min(MarketFeed.STALE_FEED_MAX_TIMEOUT_MS, entry.instance.tfMs * MarketFeed.STALE_FEED_MULTIPLIER)
            );
            await jest.advanceTimersByTimeAsync(timeout);

            expect(commit).toHaveBeenCalledWith(entry.runtimeId, "DEGRADED", expect.objectContaining({
                reason: "stale_market_feed",
                symbol: "EURUSD"
            }));
            expect(lost).toHaveBeenCalledWith(expect.objectContaining({
                runtimeId: entry.runtimeId,
                reason: "STALE_FEED"
            }), expect.anything());
            expect(errors).toHaveBeenCalledWith(expect.objectContaining({
                code: "STALE_MARKET_FEED",
                runtimeId: entry.runtimeId
            }), expect.anything());

            getStatus.mockReturnValue("DEGRADED");
            feed._markFeedRecovered(entry, { symbol: "EURUSD", time: Date.now() });
            expect(commit).toHaveBeenLastCalledWith(entry.runtimeId, "ACTIVE", expect.objectContaining({
                reason: "market_feed_recovered"
            }));
        } finally {
            bus.off(EVENTS.MARKET.CONNECTION_LOST, lost);
            bus.off(EVENTS.SYSTEM.ERROR, errors);
            commit.mockRestore();
            getStatus.mockRestore();
            getMeta.mockRestore();
            jest.useRealTimers();
        }
    });

    test("closes a quiet active candle after its boundary grace period", async () => {
        jest.useFakeTimers();
        try {
            const now = Date.now();
            const candleTime = Math.floor(now / 60_000) * 60_000;
            const active = {
                time: candleTime,
                open: 1.1,
                high: 1.12,
                low: 1.09,
                close: 1.11,
                volume: 4
            };
            const entry = makeEntry({
                instance: {
                    tfMs: 60_000,
                    getActiveCandle: jest.fn(() => active)
                }
            });
            const feed = makeFeed();
            feed.setDeps({
                registry: {
                    forSymbol: () => [],
                    get: (runtimeId) => runtimeId === entry.runtimeId ? entry : null
                },
                onStrategyCrash: jest.fn()
            });

            expect(feed.scheduleCandleClose(entry.runtimeId)).toBe(true);
            const delay = candleTime + 60_000 + MarketFeed.BAR_CLOSE_GRACE_MS - now;
            await jest.advanceTimersByTimeAsync(delay - 1);
            expect(entry.instance.onMarketData).not.toHaveBeenCalled();

            await jest.advanceTimersByTimeAsync(1);
            expect(entry.instance.onMarketData).toHaveBeenCalledTimes(1);
            expect(entry.instance.onMarketData).toHaveBeenCalledWith(expect.objectContaining({
                symbol: "EURUSD",
                time: candleTime,
                open: 1.1,
                high: 1.12,
                low: 1.09,
                close: 1.11,
                volume: 4
            }), { source: "bar" });
            expect(feed._runtimeCandleTimes.get(entry.runtimeId)).toBe(candleTime + 60_000);
        } finally {
            jest.useRealTimers();
        }
    });

    test("does not dispatch onFill for rejected or unfilled orders", async () => {
        const entry = makeEntry({
            broker: {
                handle: jest.fn(async () => ({ status: "REJECTED", filled: 0, reason: "RISK_FLOOR" }))
            }
        });
        entry.instance.onMarketData.mockReturnValue({
            intent: "ENTER", side: "LONG", quantity: 1, price: 1.1, symbol: "EURUSD"
        });
        const feed = makeFeed();

        await feed._feedRuntime(entry, TICK);

        expect(entry.instance.onFill).not.toHaveBeenCalled();
    });

    test("syncs only the safe account snapshot before invoking strategy code", async () => {
        const syncAccountSnapshot = jest.fn();
        const onMarketData = jest.fn(() => null);
        const safeSnapshot = Object.freeze({ balance: 1000, equity: 1100 });
        const entry = makeEntry({
            instance: { onMarketData, _syncAccountSnapshot: syncAccountSnapshot },
            broker: { getStrategyAccountSnapshot: jest.fn(() => safeSnapshot) }
        });
        const feed = makeFeed();

        await feed._feedRuntime(entry, TICK);

        expect(entry.broker.getStrategyAccountSnapshot).toHaveBeenCalledTimes(1);
        expect(syncAccountSnapshot).toHaveBeenCalledWith(safeSnapshot);
        expect(syncAccountSnapshot.mock.invocationCallOrder[0]).toBeLessThan(onMarketData.mock.invocationCallOrder[0]);
    });

    test("isolates onFill exceptions", async () => {
        const entry = makeEntry();
        entry.instance.onFill.mockImplementation(() => { throw new Error("fill blew up"); });
        entry.instance.onMarketData.mockReturnValue({
            intent: "ENTER", side: "LONG", quantity: 1, price: 1.1, symbol: "EURUSD"
        });
        const feed = makeFeed();

        await expect(feed._feedRuntime(entry, TICK)).resolves.toBe(true);
    });

    test("isolates a synchronous onMarketData throw and sends no order", async () => {
        const entry = makeEntry();
        entry.instance.onMarketData.mockImplementation(() => { throw new Error("sync boom"); });
        const feed = makeFeed();
        const onStrategyCrash = feed._resolveDeps().onStrategyCrash;

        await expect(feed._feedRuntime(entry, TICK)).resolves.toBe(false);

        expect(entry.broker.handle).not.toHaveBeenCalled();
        expect(onStrategyCrash).toHaveBeenCalledWith(entry.runtimeId, expect.objectContaining({
            message: "sync boom"
        }));
    });

    test("unsubscribe clears fill dedupe so a restarted runtime receives the same fill", async () => {
        const entry = makeEntry();
        const feed = makeFeed();
        const signal = { intent: "ENTER", side: "LONG", quantity: 1, price: 1.1, symbol: "EURUSD" };
        const result = {
            status: "FILLED",
            filled: 1,
            avgFillPrice: 1.1005,
            timestamp: 1_700_000_000_000,
            executionId: "exec-restart"
        };

        await feed._dispatchFill(entry, signal, result);
        await feed._dispatchFill(entry, signal, result);
        expect(entry.instance.onFill).toHaveBeenCalledTimes(1);

        await feed.unsubscribe(entry.runtimeId, entry.symbol);

        await feed._dispatchFill(entry, signal, result);
        expect(entry.instance.onFill).toHaveBeenCalledTimes(2);
    });

    test("serializes hook execution per runtime", async () => {
        let releaseFirst;
        const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
        const starts = [];
        let call = 0;

        const entry = makeEntry();
        entry.instance.onMarketData.mockImplementation(() => {
            call += 1;
            starts.push(call);
            if (call === 1) return firstGate.then(() => null);
            return null;
        });
        const feed = makeFeed();

        const first = feed._feedRuntime(entry, TICK);
        const second = feed._feedRuntime(entry, TICK);

        await new Promise((resolve) => setImmediate(resolve));
        expect(starts).toEqual([1]);

        releaseFirst();
        await Promise.all([first, second]);

        expect(starts).toEqual([1, 2]);
    });
});
