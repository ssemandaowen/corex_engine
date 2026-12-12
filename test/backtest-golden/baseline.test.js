"use strict";

const fs = require("fs");
const path = require("path");
const { captureGolden, sourceFingerprint } = require("./capture");

const GOLDEN_DIR = path.join(__dirname, "golden");
const BAR_GOLDEN = path.join(GOLDEN_DIR, "backtest-bars.json");
const TICK_GOLDEN = path.join(GOLDEN_DIR, "strategy-ticks.json");
const TOLERANCE = 1e-9;

function compare(actual, expected, trail = "$") {
    if (typeof expected === "number") {
        expect(typeof actual).toBe("number");
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(TOLERANCE);
        return;
    }
    if (Array.isArray(expected)) {
        expect(Array.isArray(actual)).toBe(true);
        expect(actual).toHaveLength(expected.length);
        expected.forEach((value, index) => compare(actual[index], value, trail + "[" + index + "]"));
        return;
    }
    if (expected && typeof expected === "object") {
        expect(actual).toBeTruthy();
        expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
        for (const key of Object.keys(expected)) compare(actual[key], expected[key], trail + "." + key);
        return;
    }
    expect(actual).toEqual(expected);
}

describe("BT-0c deterministic backtest golden", () => {
    test("bar-fed package backtest output matches the pinned golden", async () => {
        expect(fs.existsSync(BAR_GOLDEN)).toBe(true);
        const golden = JSON.parse(fs.readFileSync(BAR_GOLDEN, "utf8"));
        expect(sourceFingerprint()).toEqual(golden.strategyEngineSource);
        const actual = await captureGolden();
        compare(actual.barPath, golden.barPath);
    }, 120000);

    test("tick-fed Strategy indicator state matches the pinned golden", async () => {
        expect(fs.existsSync(TICK_GOLDEN)).toBe(true);
        const golden = JSON.parse(fs.readFileSync(TICK_GOLDEN, "utf8"));
        expect(sourceFingerprint()).toEqual(golden.strategyEngineSource);
        const actual = await captureGolden();
        compare(actual.tickPath.observations, golden.observations);
    }, 120000);

    test("bar and tick indicator snapshots agree at the captured closes", async () => {
        const actual = await captureGolden();
        const bars = actual.barPath.observations;
        const ticks = actual.tickPath.observations;
        expect(bars.map(item => item.index)).toEqual(ticks.map(item => item.index));
        compare(ticks.map(item => item.indicators), bars.map(item => item.indicators));
    }, 120000);
});
