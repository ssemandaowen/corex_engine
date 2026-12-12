"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { resolveCurrency, assertCurrencyCode } = require("./currency");
const { assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { assertNonEmptyString, assertNonNegativeInteger, deepFreeze } = require("./validate");

const ASSET_CLASSES = Object.freeze(["FX", "CRYPTO", "EQUITY"]);

function normalizeAssetClass(value) {
    const normalized = assertNonEmptyString(value, "instrument.assetClass", { maxLength: 32 }).toUpperCase();
    if (!ASSET_CLASSES.includes(normalized)) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, `Unsupported asset class: ${normalized}.`, {
            field: "instrument.assetClass",
            value,
            allowed: ASSET_CLASSES,
        });
    }
    return normalized;
}

function assertPrecision(value, field) {
    return assertNonNegativeInteger(value, field, { max: 18 });
}

function normalizeSymbol(value) {
    const symbol = assertNonEmptyString(value, "instrument.symbol", { maxLength: 64 }).toUpperCase();
    if (/\s/.test(symbol)) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "instrument.symbol must not contain whitespace.", {
            field: "instrument.symbol",
            value,
        });
    }
    return symbol;
}

/**
 * Create a canonical instrument contract.
 *
 * FX instruments declare base and quote currencies. Crypto and equity
 * instruments declare an explicit settlement currency. Precision is per
 * instrument and per field; a symbol string alone is never a denomination.
 */
function createInstrument(input) {
    if (!input || typeof input !== "object") {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "An instrument definition is required.");
    }
    const instrumentId = assertNonEmptyString(input.instrumentId, "instrument.instrumentId", { maxLength: 128 });
    if (!/^[A-Za-z0-9._:-]+$/.test(instrumentId)) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "instrument.instrumentId contains unsupported characters.", {
            field: "instrument.instrumentId",
            value: input.instrumentId,
        });
    }

    const assetClass = normalizeAssetClass(input.assetClass);
    const symbol = normalizeSymbol(input.symbol);
    const quantityPrecision = assertPrecision(input.quantityPrecision, "instrument.quantityPrecision");
    const pricePrecision = assertPrecision(input.pricePrecision, "instrument.pricePrecision");

    let baseCurrency = null;
    let quoteCurrency = null;
    let settlementCurrency;

    if (assetClass === "FX") {
        baseCurrency = assertCurrencyCode(input.baseCurrency, "instrument.baseCurrency");
        quoteCurrency = assertCurrencyCode(input.quoteCurrency, "instrument.quoteCurrency");
        resolveCurrency(baseCurrency, "instrument.baseCurrency");
        resolveCurrency(quoteCurrency, "instrument.quoteCurrency");
        if (baseCurrency === quoteCurrency) {
            fail(ERROR_CODES.INSTRUMENT_INVALID, "An FX instrument must have distinct base and quote currencies.", {
                baseCurrency,
                quoteCurrency,
            });
        }
        settlementCurrency = assertCurrencyCode(input.settlementCurrency || quoteCurrency, "instrument.settlementCurrency");
        if (settlementCurrency !== quoteCurrency) {
            fail(ERROR_CODES.INSTRUMENT_INVALID, "FX settlement currency must equal the quote currency.", {
                settlementCurrency,
                quoteCurrency,
            });
        }
    } else {
        settlementCurrency = assertCurrencyCode(input.settlementCurrency, "instrument.settlementCurrency");
    }
    resolveCurrency(settlementCurrency, "instrument.settlementCurrency");

    const contractSize = input.contractSize === undefined || input.contractSize === null
        ? null
        : assertPositiveDecimal(input.contractSize, { field: "instrument.contractSize" });
    const tickSize = input.tickSize === undefined || input.tickSize === null
        ? null
        : assertPositiveDecimal(input.tickSize, { field: "instrument.tickSize" });

    return deepFreeze({
        instrumentId,
        symbol,
        assetClass,
        baseCurrency,
        quoteCurrency,
        settlementCurrency,
        quantityPrecision,
        pricePrecision,
        contractSize,
        tickSize,
    });
}

function assertInstrument(instrument) {
    return createInstrument(instrument || {});
}

/**
 * Validate a quantity against an instrument's declared precision.
 */
function assertInstrumentQuantity(quantity, instrument) {
    if (!instrument || !instrument.instrumentId) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "A validated instrument is required for quantity checks.");
    }
    return assertDecimalString(quantity, {
        field: `quantity[${instrument.instrumentId}]`,
        scale: instrument.quantityPrecision,
        allowNegative: false,
    });
}

function assertInstrumentPrice(price, instrument) {
    if (!instrument || !instrument.instrumentId) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "A validated instrument is required for price checks.");
    }
    return assertDecimalString(price, {
        field: `price[${instrument.instrumentId}]`,
        scale: instrument.pricePrecision,
        allowNegative: false,
    });
}

module.exports = {
    ASSET_CLASSES,
    createInstrument,
    assertInstrument,
    assertInstrumentQuantity,
    assertInstrumentPrice,
};
