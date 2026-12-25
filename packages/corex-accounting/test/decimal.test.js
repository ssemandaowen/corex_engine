"use strict";

const {
    assertDecimalString,
    assertPositiveDecimal,
    isDecimalString,
    add,
    subtract,
    multiply,
    divide,
    compare,
    equals,
    isZero,
    roundTo,
    sum,
    Decimal,
    ERROR_CODES,
} = require("../index");

function expectCode(fn, code) {
    try {
        fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

describe("corex-accounting exact decimal arithmetic", () => {
    test("rejects JavaScript numbers so binary floating point cannot enter the ledger", () => {
        expectCode(() => assertDecimalString(0.1), ERROR_CODES.DECIMAL_INVALID);
        expectCode(() => assertDecimalString(100), ERROR_CODES.DECIMAL_INVALID);
    });

    test("rejects exponent notation, leading plus and malformed strings", () => {
        expectCode(() => assertDecimalString("1e-8"), ERROR_CODES.DECIMAL_INVALID);
        expectCode(() => assertDecimalString("+1.5"), ERROR_CODES.DECIMAL_INVALID);
        expectCode(() => assertDecimalString("01.5"), ERROR_CODES.DECIMAL_INVALID);
        expectCode(() => assertDecimalString("1,5"), ERROR_CODES.DECIMAL_INVALID);
        expectCode(() => assertDecimalString(""), ERROR_CODES.DECIMAL_INVALID);
    });

    test("canonicalizes values without losing exactness", () => {
        expect(assertDecimalString("100.00")).toBe("100");
        expect(assertDecimalString("-0.5000")).toBe("-0.5");
        expect(assertDecimalString("0.000000000000000001")).toBe("0.000000000000000001");
    });

    test("enforces scale and integer digit budgets", () => {
        expectCode(() => assertDecimalString("1.123456", { scale: 2 }), ERROR_CODES.PRECISION_EXCEEDED);
        expectCode(
            () => assertDecimalString("123456789012345678901", { integerDigits: 20 }),
            ERROR_CODES.PRECISION_EXCEEDED
        );
    });

    test("performs exact decimal arithmetic", () => {
        expect(add("0.1", "0.2")).toBe("0.3");
        expect(subtract("0.3", "0.1")).toBe("0.2");
        expect(multiply("0.1", "0.2")).toBe("0.02");
        expect(divide("1", "3")).toBe("0.3333333333333333333333333333333333333333");
        expect(sum(["0.1", "0.2", "0.3"])).toBe("0.6");
    });

    test("compares values without floating-point drift", () => {
        expect(equals("0.1", "0.10")).toBe(true);
        expect(compare("0.1", "0.2")).toBe(-1);
        expect(isZero("0.000")).toBe(true);
        expect(isZero("0.001")).toBe(false);
    });

    test("requires explicit rounding points", () => {
        expect(roundTo("1.005", 2)).toBe("1");
        expect(roundTo("1.015", 2)).toBe("1.02");
        expect(roundTo("2.5", 0, Decimal.ROUND_HALF_UP)).toBe("3");
    });

    test("requires positive amounts for journal lines", () => {
        expect(assertPositiveDecimal("1")).toBe("1");
        expectCode(() => assertPositiveDecimal("0"), ERROR_CODES.AMOUNT_NOT_POSITIVE);
        expectCode(() => assertPositiveDecimal("-1"), ERROR_CODES.AMOUNT_NOT_POSITIVE);
    });

    test("detects decimal strings", () => {
        expect(isDecimalString("1.5")).toBe(true);
        expect(isDecimalString("1e5")).toBe(false);
        expect(isDecimalString(1.5)).toBe(false);
    });
});
