"use strict";

const StrategyStateStore = require("../src/StrategyStateStore");

describe("StrategyStateStore persistence retry", () => {
    afterEach(() => jest.useRealTimers());

    test("retains dirty state and retries a failed persistence callback with backoff", async () => {
        jest.useFakeTimers();
        const flush = jest.fn()
            .mockRejectedValueOnce(new Error("database unavailable"))
            .mockResolvedValueOnce(undefined);
        const store = new StrategyStateStore("runtime-1", flush);

        store.set("counter", 7);
        await jest.advanceTimersByTimeAsync(5_000);

        expect(flush).toHaveBeenCalledTimes(1);
        expect(store._dirty).toBe(true);

        await jest.advanceTimersByTimeAsync(1_000);
        expect(flush).toHaveBeenCalledTimes(2);
        expect(flush).toHaveBeenLastCalledWith("runtime-1", { counter: 7 });
        expect(store._dirty).toBe(false);
    });

    test("manual flush reports a failed write while scheduling a retry", async () => {
        jest.useFakeTimers();
        const flush = jest.fn().mockRejectedValueOnce(new Error("database unavailable"));
        const store = new StrategyStateStore("runtime-2", flush);
        store.set("counter", 9);

        await expect(store.flush()).rejects.toThrow("database unavailable");
        expect(store._dirty).toBe(true);
        expect(jest.getTimerCount()).toBe(1);
    });
});
