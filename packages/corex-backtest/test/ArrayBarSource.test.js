"use strict";

const { ArrayBarSource, BarSource } = require("corex-backtest");

function bar(time, close = 1.1) {
    return { time, open: close, high: close + 0.1, low: close - 0.1, close, volume: 10 };
}

describe("ArrayBarSource", () => {
    test("stably orders and returns the last N bars without mutating source objects", async () => {
        const source = [bar(3000, 3), bar(1000, 1), bar(2000, 2)];
        const original = source.map((item) => ({ ...item }));
        const bars = await new ArrayBarSource(source).loadBars({
            range: { mode: "points", points: 2 },
        });
        expect(bars.map((item) => item.time)).toEqual([2000, 3000]);
        expect(source).toEqual(original);
        expect(bars[0]).not.toBe(source[2]);
    });

    test("uses inclusive date bounds and normalizes reversed endpoints", async () => {
        const source = [bar(3000), bar(1000), bar(2000)];
        const bars = await new ArrayBarSource(source).loadBars({
            range: { mode: "dates", startTime: 2500, endTime: 1500 },
        });
        expect(bars.map((item) => item.time)).toEqual([2000]);
    });

    test("preserves stable order for duplicate timestamps", async () => {
        const source = [bar(1000, 1), bar(1000, 2), bar(2000, 3)];
        const bars = await new ArrayBarSource(source).loadBars({
            range: { mode: "points", points: 3 },
        });
        expect(bars.map((item) => item.close)).toEqual([1, 2, 3]);
    });

    test("rejects cancellation before returning data", async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(new ArrayBarSource([bar(1000)]).loadBars({
            range: { mode: "points", points: 1 },
            signal: controller.signal,
        })).rejects.toMatchObject({ code: "JOB_CANCELLED" });
    });

    test("rejects non-array input", () => {
        expect(() => new ArrayBarSource(null)).toThrow(expect.objectContaining({ code: "INVALID_BARS" }));
    });

    test("keeps the BarSource base class abstract", async () => {
        await expect(new BarSource().loadBars()).rejects.toMatchObject({
            code: "BAR_SOURCE_NOT_IMPLEMENTED",
        });
    });
});
