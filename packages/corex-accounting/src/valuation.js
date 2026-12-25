"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { resolveCurrency } = require("./currency");
const {
    assertPlainObject,
    assertNonEmptyString,
    assertEnum,
    normalizeTimestamp,
    deepFreeze,
} = require("./validate");

const VALUATION_STATUSES = Object.freeze(["FRESH", "STALE", "MISSING"]);

function normalizeStatus(value) {
    const status = value === undefined || value === null
        ? "FRESH"
        : assertNonEmptyString(value, "valuation.status", { maxLength: 16 }).toUpperCase();
    return assertEnum(status, VALUATION_STATUSES, "valuation.status", ERROR_CODES.VALUATION_INVALID);
}

function normalizeInstrumentId(value) {
    const instrumentId = assertNonEmptyString(value, "valuation.instrumentId", { maxLength: 128 });
    if (/\s/.test(instrumentId)) {
        fail(ERROR_CODES.VALUATION_INVALID, "valuation.instrumentId must not contain whitespace.", { instrumentId });
    }
    return instrumentId;
}

/**
 * A market-price observation with explicit provenance.
 *
 * A missing price is represented by MISSING with `price: null`, never by zero.
 * A stale price keeps its last observed value but is marked STALE so consumers
 * can apply policy instead of silently treating it as fresh.
 */
function createPriceObservation(input) {
    assertPlainObject(input, "priceObservation");
    const instrumentId = normalizeInstrumentId(input.instrumentId);
    const currency = resolveCurrency(input.currency, "priceObservation.currency").code;
    const status = normalizeStatus(input.status);
    const observedAt = normalizeTimestamp(input.observedAt, "priceObservation.observedAt");
    const source = assertNonEmptyString(input.source, "priceObservation.source", { maxLength: 128 });

    let price = null;
    if (status === "MISSING") {
        if (input.price !== undefined && input.price !== null) {
            fail(ERROR_CODES.VALUATION_INVALID, "A MISSING price observation must not carry a price value.", {
                instrumentId,
                price: input.price,
            });
        }
    } else {
        if (input.price === undefined || input.price === null) {
            fail(ERROR_CODES.VALUATION_INVALID, "A priced observation requires a price.", {
                instrumentId,
                status,
            });
        }
        price = assertPositiveDecimal(input.price, { field: "priceObservation.price", scale: 18 });
    }

    return deepFreeze({ instrumentId, price, currency, observedAt, source, status });
}

/**
 * An explicit FX conversion observation. The rate is quoted as one unit of
 * `baseCurrency` in `quoteCurrency`, for example EUR/USD = 1.08.
 */
function createFxRateObservation(input) {
    assertPlainObject(input, "fxRateObservation");
    const baseCurrency = resolveCurrency(input.baseCurrency, "fxRateObservation.baseCurrency").code;
    const quoteCurrency = resolveCurrency(input.quoteCurrency, "fxRateObservation.quoteCurrency").code;
    if (baseCurrency === quoteCurrency) {
        fail(ERROR_CODES.VALUATION_INVALID, "An FX rate must convert between two distinct currencies.", {
            baseCurrency,
            quoteCurrency,
        });
    }
    const status = normalizeStatus(input.status);
    const observedAt = normalizeTimestamp(input.observedAt, "fxRateObservation.observedAt");
    const source = assertNonEmptyString(input.source, "fxRateObservation.source", { maxLength: 128 });

    let rate = null;
    if (status === "MISSING") {
        if (input.rate !== undefined && input.rate !== null) {
            fail(ERROR_CODES.VALUATION_INVALID, "A MISSING FX observation must not carry a rate value.", {
                baseCurrency,
                quoteCurrency,
                rate: input.rate,
            });
        }
    } else {
        if (input.rate === undefined || input.rate === null) {
            fail(ERROR_CODES.VALUATION_INVALID, "A quoted FX observation requires a rate.", {
                baseCurrency,
                quoteCurrency,
                status,
            });
        }
        rate = assertPositiveDecimal(input.rate, { field: "fxRateObservation.rate", scale: 18 });
    }

    return deepFreeze({ baseCurrency, quoteCurrency, rate, observedAt, source, status });
}

/**
 * Enforce that a valuation may be used. No caller may substitute zero for a
 * missing or stale observation; it must handle the status explicitly.
 */
function assertValuationUsable(observation, options = {}) {
    if (!observation || typeof observation !== "object") {
        fail(ERROR_CODES.VALUATION_INVALID, "A valuation observation is required.");
    }
    if (observation.status !== "FRESH" && options.allowStale !== true) {
        fail(ERROR_CODES.VALUATION_INVALID, `Valuation is ${observation.status}; a fresh observation is required.`, {
            status: observation.status,
        });
    }
    if (observation.status === "MISSING") {
        fail(ERROR_CODES.VALUATION_INVALID, "A missing valuation cannot be used.");
    }
    return true;
}

/**
 * Convert an amount through an explicit rate. Conversion is exact decimal
 * multiplication; the caller supplies the rate observation and therefore its
 * provenance. Cross-currency aggregation is never implicit.
 */
function convertAmount({ amount, rateObservation } = {}) {
    assertValuationUsable(rateObservation);
    const value = assertDecimalString(amount, { field: "convert.amount", scale: 18 });
    return new Decimal(value).times(new Decimal(rateObservation.rate)).toFixed();
}

module.exports = {
    VALUATION_STATUSES,
    createPriceObservation,
    createFxRateObservation,
    assertValuationUsable,
    convertAmount,
};
