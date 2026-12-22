"use strict";

const isValidStrategyClassName = require("../engine/routes/strategyName");

describe("strategy class identifier validation", () => {
    test.each([
        "EMA_CROSS",
        "TrendFollowing2",
        "_PrivateStrategy",
        "$CustomStrategy"
    ])("accepts valid identifier %s", (name) => {
        expect(isValidStrategyClassName(name)).toBe(true);
    });

    test.each([
        "",
        "2EMA",
        "EMA-CROSS",
        "EMA CROSS",
        "class",
        "return",
        "await",
        "Trend; module.exports = process",
        "Strategy\\nclass Injected {}"
    ])("rejects invalid or reserved identifier %s", (name) => {
        expect(isValidStrategyClassName(name)).toBe(false);
    });

    test("rejects non-string input", () => {
        expect(isValidStrategyClassName(null)).toBe(false);
        expect(isValidStrategyClassName({ name: "Strategy" })).toBe(false);
    });
});
