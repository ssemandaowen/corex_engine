"use strict";

const { resolveFundedCapital } = require("../src/funding");

describe("PAPER funded-capital eligibility", () => {
    test("allows a positive funded balance even when mark-to-market equity is unavailable", () => {
        expect(resolveFundedCapital({
            fundedCapital: "10000.00",
            balance: "10000.00",
            equity: null,
            valuationStatus: "STALE",
        })).toBe("10000");
    });

    test("falls back to balance for older account snapshot contracts", () => {
        expect(resolveFundedCapital({ balance: "1250.50", equity: null })).toBe("1250.5");
    });

    test("does not substitute positive equity for an unfunded cash balance", () => {
        expect(resolveFundedCapital({ fundedCapital: "0", balance: "0", equity: "5000" })).toBeNull();
    });

    test.each([null, undefined, "", "NaN", "Infinity", "-1", "0"])(
        "rejects non-positive or invalid funded capital: %s",
        (value) => expect(resolveFundedCapital({ fundedCapital: value })).toBeNull()
    );
});
