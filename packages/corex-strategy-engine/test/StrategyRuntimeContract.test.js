"use strict";

const { Strategy } = require("../src/Strategy");

const BAR = {
    symbol: "EURUSD",
    time: 60_000,
    open: 1.1,
    high: 1.12,
    low: 1.09,
    close: 1.11,
    volume: 10
};

function makeConfig(extra = {}) {
    return {
        id: "runtime-contract",
        symbols: ["EURUSD"],
        timeframe: "1m",
        candleBased: true,
        lookback: 10,
        max_data_history: 20,
        ...extra
    };
}

describe("Strategy runtime contract (R2)", () => {
    test("Promise-returning onBar is rejected with STRATEGY_ASYNC_HOOK", () => {
        class AsyncBar extends Strategy {
            onBar() { return Promise.resolve(null); }
        }
        const strategy = new AsyncBar(makeConfig());

        let error = null;
        try {
            strategy.onBar(BAR);
        } catch (e) {
            error = e;
        }

        expect(error).toBeTruthy();
        expect(error.code).toBe("STRATEGY_ASYNC_HOOK");
        expect(error.message).toMatch(/onBar/);
    });

    test("onFill shadow builds ctx from the fill and passes the original fill", () => {
        class FillCapture extends Strategy {
            onFill(ctx, fill) {
                this.seen = { price: ctx.price, time: ctx.time, fill };
            }
        }
        const strategy = new FillCapture(makeConfig());
        const fill = {
            symbol: "EURUSD",
            executionId: "exec-1",
            fill_price: 1.2345,
            filled_at: 1_700_000_000_000
        };

        strategy.onFill(fill);

        expect(strategy.seen.price).toBe(1.2345);
        expect(strategy.seen.time).toBe(1_700_000_000_000);
        expect(strategy.seen.fill).toBe(fill);
    });

    test("Promise-returning onFill is rejected with STRATEGY_ASYNC_HOOK", () => {
        class AsyncFill extends Strategy {
            onFill() { return Promise.resolve(null); }
        }
        const strategy = new AsyncFill(makeConfig());

        expect(() => strategy.onFill({ symbol: "EURUSD", fill_price: 1.2 }))
            .toThrow(/STRATEGY_ASYNC_HOOK/);
    });

    test("a bar packet advances indicators exactly once for a tick-only strategy", () => {
        class TickOnly extends Strategy {
            static indicators = { ema: { type: "EMA", period: 3 } };
            onTick() { return null; }
        }
        const strategy = new TickOnly(makeConfig());
        strategy._ensureInitialized();
        const spy = jest.spyOn(strategy._indicatorManager, "updateIndicators");

        strategy.onBar(BAR);

        expect(spy).toHaveBeenCalledTimes(1);
    });

    test("signals that are not objects are discarded", () => {
        class BadSignal extends Strategy {
            onBar() { return 42; }
        }
        const strategy = new BadSignal(makeConfig());

        expect(strategy.onBar(BAR)).toBeNull();
    });

    test("strategy account snapshot is immutable and contains no broker capability or secrets", () => {
        const strategy = new Strategy(makeConfig());
        strategy._attachRuntime({
            accountSnapshot: {
                balance: "1000",
                equity: "1100",
                currency: "USD",
                accountId: "private-account",
                apiKey: "must-not-cross",
                config: { token: "must-not-cross" }
            },
            positionSnapshot: { positions: {}, openCount: 0, totalUnrealized: 0 },
            mode: "PAPER",
            runtimeId: "runtime-contract",
            symbol: "EURUSD"
        });

        const snapshot = strategy.getAccountSnapshot();
        expect(snapshot).toEqual({ balance: 1000, equity: 1100 });
        expect(Object.isFrozen(snapshot)).toBe(true);
        expect(strategy).not.toHaveProperty("_brokerRef");
        expect(snapshot).not.toHaveProperty("apiKey");
        expect(snapshot).not.toHaveProperty("config");
    });

    test("reuses a trusted frozen account snapshot without hot-path cloning", () => {
        const strategy = new Strategy(makeConfig());
        const snapshot = Object.freeze({ balance: 1000, equity: 1100 });

        strategy._syncAccountSnapshot(snapshot);

        expect(strategy.getAccountSnapshot()).toBe(snapshot);
    });

    test("destroy is idempotent, runs onStop without onStart, and returns one promise", () => {
        const calls = [];
        class StopOnce extends Strategy {
            onStop() { calls.push("stop"); }
        }
        const strategy = new StopOnce(makeConfig());

        const first = strategy.destroy();
        const second = strategy.destroy();

        expect(calls).toEqual(["stop"]);
        expect(second).toBe(first);
        return first;
    });

    test("destroy bounds an unending state flush and still resets state", async () => {
        jest.useFakeTimers();
        try {
            const strategy = new Strategy(makeConfig());
            strategy.state.flush = jest.fn(() => new Promise(() => {}));
            const reset = jest.spyOn(strategy, "resetState");

            const pending = strategy.destroy();
            expect(reset).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(2000);

            await expect(pending).resolves.toBeUndefined();
        } finally {
            jest.useRealTimers();
        }
    });

    test("a destroyed strategy ignores later packets", () => {
        class Silent extends Strategy {
            onBar() { return { intent: "ENTER", side: "LONG" }; }
        }
        const strategy = new Silent(makeConfig());

        strategy.destroy();

        expect(strategy.onBar(BAR)).toBeNull();
    });
});
