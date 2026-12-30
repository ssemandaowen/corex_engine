"use strict";

const MarketFeed = require("../src/MarketFeed").MarketFeed;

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
