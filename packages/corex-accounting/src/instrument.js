"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { resolveCurrency, assertCurrencyCode } = require("./currency");
const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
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

function optionalPositiveDecimal(value, field) {
    if (value === undefined || value === null || value === "") return null;
    return assertPositiveDecimal(value, { field });
}

/**
 * Canonical instrument contract. Margin is deliberately not inferred from
 * asset class or a global leverage value: a trusted instrument/venue margin
 * schedule must supply both rates before margin can be evaluated.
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
        quoteCurrency = null;
    }
    resolveCurrency(settlementCurrency, "instrument.settlementCurrency");

    const baseAssetId = assetClass === "FX"
        ? null
        : assertNonEmptyString(input.baseAssetId, "instrument.baseAssetId", { maxLength: 64 }).toUpperCase();
    const contractSize = optionalPositiveDecimal(input.contractSize, "instrument.contractSize");
    const tickSize = optionalPositiveDecimal(input.tickSize, "instrument.tickSize");
    const initialMarginRate = optionalPositiveDecimal(input.initialMarginRate, "instrument.initialMarginRate");
    const maintenanceMarginRate = optionalPositiveDecimal(input.maintenanceMarginRate, "instrument.maintenanceMarginRate");
    const venue = input.venue
        ? assertNonEmptyString(input.venue, "instrument.venue", { maxLength: 64 })
        : null;
    const marginScheduleId = input.marginScheduleId
        ? assertNonEmptyString(input.marginScheduleId, "instrument.marginScheduleId", { maxLength: 128 })
        : null;

    if ((initialMarginRate === null) !== (maintenanceMarginRate === null)) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "Initial and maintenance margin rates must be supplied together.", {
            instrumentId,
        });
    }
    if (initialMarginRate !== null && new Decimal(maintenanceMarginRate).greaterThan(new Decimal(initialMarginRate))) {
        fail(ERROR_CODES.INSTRUMENT_INVALID, "Maintenance margin rate cannot exceed initial margin rate.", {
            instrumentId,
            initialMarginRate,
            maintenanceMarginRate,
        });
    }

    return deepFreeze({
        instrumentId,
        symbol,
        assetClass,
        baseCurrency,
        baseAssetId,
        quoteCurrency,
        settlementCurrency,
        quantityPrecision,
        pricePrecision,
        contractSize,
        tickSize,
        initialMarginRate,
        maintenanceMarginRate,
        venue,
        marginScheduleId,
    });
}

function assertInstrument(instrument) {
    return createInstrument(instrument || {});
}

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
