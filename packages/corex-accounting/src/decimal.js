"use strict";

const DecimalJs = require("decimal.js");
const { ERROR_CODES, fail } = require("./errors");

/**
 * A private Decimal constructor.
 *
 * We clone rather than mutate the process-wide decimal.js configuration so this
 * package can never change precision/rounding for another consumer.
 */
const Decimal = DecimalJs.clone({
    precision: 40,
    rounding: DecimalJs.ROUND_HALF_EVEN,
    toExpNeg: -100,
    toExpPos: 100,
});

const DECIMAL_STRING_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const DEFAULT_SCALE = 18;
const DEFAULT_INTEGER_DIGITS = 20;

function isDecimalString(value) {
    return typeof value === "string" && DECIMAL_STRING_PATTERN.test(value);
}

/**
 * Validate a decimal and return its canonical string form.
 *
 * Rules:
 * - only strings are accepted; JavaScript numbers are rejected so binary
 *   floating point can never enter the accounting core;
 * - exponent notation and a leading "+" are rejected;
 * - the value must fit the configured scale and integer-digit budget.
 */
function assertDecimalString(value, options = {}) {
    const field = options.field || "value";
    const scale = options.scale === undefined ? DEFAULT_SCALE : options.scale;
    const integerDigits = options.integerDigits === undefined ? DEFAULT_INTEGER_DIGITS : options.integerDigits;
    const allowNegative = options.allowNegative !== false;

    if (typeof value !== "string") {
        fail(ERROR_CODES.DECIMAL_INVALID, `${field} must be a decimal string, not ${typeof value}.`, { field, value });
    }
    if (!DECIMAL_STRING_PATTERN.test(value)) {
        fail(ERROR_CODES.DECIMAL_INVALID, `${field} is not a plain decimal string: ${JSON.stringify(value)}.`, { field, value });
    }

    const decimal = new Decimal(value);
    if (!decimal.isFinite()) {
        fail(ERROR_CODES.DECIMAL_INVALID, `${field} must be a finite decimal.`, { field, value });
    }
    if (!allowNegative && decimal.isNegative()) {
        fail(ERROR_CODES.AMOUNT_NOT_POSITIVE, `${field} must not be negative.`, { field, value });
    }

    const fraction = value.includes(".") ? value.slice(value.indexOf(".") + 1) : "";
    if (fraction.length > scale) {
        fail(ERROR_CODES.PRECISION_EXCEEDED, `${field} exceeds the supported scale of ${scale}.`, {
            field,
            value,
            scale,
            actualScale: fraction.length,
        });
    }

    const integerPart = value.replace(/^-/, "").split(".")[0];
    if (integerPart.replace(/^0+/, "").length > integerDigits) {
        fail(ERROR_CODES.PRECISION_EXCEEDED, `${field} exceeds the supported ${integerDigits} integer digits.`, {
            field,
            value,
            integerDigits,
        });
    }

    return decimal.toFixed();
}

function assertPositiveDecimal(value, options = {}) {
    const canonical = assertDecimalString(value, options);
    if (new Decimal(canonical).lessThanOrEqualTo(0)) {
        fail(ERROR_CODES.AMOUNT_NOT_POSITIVE, `${options.field || "value"} must be greater than zero.`, {
            field: options.field || "value",
            value,
        });
    }
    return canonical;
}

function decimal(value, field) {
    const canonical = assertDecimalString(value, { field, allowNegative: true });
    return new Decimal(canonical);
}

function add(left, right) {
    return decimal(left, "left").plus(decimal(right, "right")).toFixed();
}

function subtract(left, right) {
    return decimal(left, "left").minus(decimal(right, "right")).toFixed();
}

function multiply(left, right) {
    return decimal(left, "left").times(decimal(right, "right")).toFixed();
}

function divide(left, right) {
    const divisor = decimal(right, "right");
    if (divisor.isZero()) {
        fail(ERROR_CODES.VALIDATION_FAILED, "Division by zero is not permitted in accounting arithmetic.");
    }
    return decimal(left, "left").dividedBy(divisor).toFixed();
}

function compare(left, right) {
    return decimal(left, "left").comparedTo(decimal(right, "right"));
}

function equals(left, right) {
    return compare(left, right) === 0;
}

function isZero(value) {
    return decimal(value, "value").isZero();
}

/**
 * Round a decimal to an explicit scale. Callers must supply the scale because
 * the rounding point is asset/operation specific, never a display concern.
 */
function roundTo(value, scale, roundingMode) {
    const mode = roundingMode === undefined ? Decimal.ROUND_HALF_EVEN : roundingMode;
    return decimal(value, "value").toDecimalPlaces(scale, mode).toFixed();
}

/**
 * Sum decimal strings exactly and return the canonical total.
 */
function sum(values) {
    return values
        .reduce((total, value) => total.plus(decimal(value, "value")), new Decimal(0))
        .toFixed();
}

module.exports = {
    Decimal,
    DEFAULT_SCALE,
    DEFAULT_INTEGER_DIGITS,
    isDecimalString,
    assertDecimalString,
    assertPositiveDecimal,
    decimal,
    add,
    subtract,
    multiply,
    divide,
    compare,
    equals,
    isZero,
    roundTo,
    sum,
};
