"use strict";

const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { createInstrument } = require("./instrument");
const { deepFreeze } = require("./validate");
const { ERROR_CODES, fail } = require("./errors");

function fxRate(fromCurrency, toCurrency, observations = []) {
    if (fromCurrency === toCurrency) return "1";
    const direct = observations.find((item) =>
        item && item.status === "FRESH" &&
        item.baseCurrency === fromCurrency && item.quoteCurrency === toCurrency
    );
    if (direct) return assertPositiveDecimal(direct.rate, { field: "fxRate.rate", scale: 18 });
    const inverse = observations.find((item) =>
        item && item.status === "FRESH" &&
        item.baseCurrency === toCurrency && item.quoteCurrency === fromCurrency
    );
    if (inverse) {
        return new Decimal(1).dividedBy(new Decimal(assertPositiveDecimal(inverse.rate, {
            field: "fxRate.inverseRate",
            scale: 18,
        }))).toFixed();
    }
    return null;
}

function positionExposure({
    instrument: rawInstrument,
    instrumentId,
    signedQuantity,
    markPrice,
    functionalCurrency,
    fxRateObservations = [],
} = {}) {
    const instrument = createInstrument(rawInstrument || { instrumentId });
    const qty = new Decimal(assertDecimalString(signedQuantity, { field: "signedQuantity", scale: 18, allowNegative: true }));
    const price = new Decimal(assertPositiveDecimal(markPrice, { field: "markPrice", scale: 18 }));
    if (!instrument.contractSize) {
        fail(ERROR_CODES.VALUATION_INVALID, "Exposure requires an explicit instrument contractSize.", {
            instrumentId: instrument.instrumentId,
        });
    }
    const size = new Decimal(assertPositiveDecimal(instrument.contractSize, { field: "contractSize", scale: 18 }));
    const marketValue = qty.times(price).times(size);
    const currency = instrument.quoteCurrency || instrument.settlementCurrency;
    const targetCurrency = functionalCurrency || currency;
    const rate = fxRate(currency, targetCurrency, fxRateObservations);
    const functionalMarketValue = rate === null ? null : marketValue.times(new Decimal(rate)).toFixed();
    return deepFreeze({
        instrumentId: instrument.instrumentId,
        symbol: instrument.symbol,
        currency,
        signedQuantity: qty.toFixed(),
        longQuantity: qty.isNegative() ? "0" : qty.toFixed(),
        shortQuantity: qty.isNegative() ? qty.abs().toFixed() : "0",
        grossExposure: marketValue.abs().toFixed(),
        netExposure: marketValue.toFixed(),
        functionalCurrency: targetCurrency,
        functionalGrossExposure: functionalMarketValue === null ? null : new Decimal(functionalMarketValue).abs().toFixed(),
        functionalNetExposure: functionalMarketValue,
        conversionStatus: rate === null ? "UNAVAILABLE" : "AVAILABLE",
    });
}

function aggregateExposure({
    positions = [],
    instruments = {},
    priceObservations = {},
    fxRateObservations = [],
    functionalCurrency,
} = {}) {
    if (!Array.isArray(positions) || !functionalCurrency) {
        fail(ERROR_CODES.VALUATION_INVALID, "Exposure aggregation requires positions and functionalCurrency.");
    }
    const byCurrency = {};
    const byInstrument = {};
    let gross = new Decimal(0);
    let net = new Decimal(0);
    let complete = true;

    for (const position of positions) {
        const instrument = instruments[position.instrumentId] || position.instrument;
        const observation = priceObservations[position.instrumentId];
        if (!observation || observation.status !== "FRESH" || !observation.price) {
            complete = false;
            continue;
        }
        const row = positionExposure({
            instrument,
            signedQuantity: position.signedQuantity,
            markPrice: observation.price,
            functionalCurrency,
            fxRateObservations,
        });
        byInstrument[position.instrumentId] = row;
        const current = byCurrency[row.currency] || { gross: new Decimal(0), net: new Decimal(0) };
        current.gross = current.gross.plus(new Decimal(row.grossExposure));
        current.net = current.net.plus(new Decimal(row.netExposure));
        byCurrency[row.currency] = current;
        if (row.functionalNetExposure === null) {
            complete = false;
        } else {
            net = net.plus(new Decimal(row.functionalNetExposure));
            gross = gross.plus(new Decimal(row.functionalGrossExposure));
        }
    }

    const currencyTotals = {};
    for (const [currency, row] of Object.entries(byCurrency)) {
        currencyTotals[currency] = deepFreeze({ gross: row.gross.toFixed(), net: row.net.toFixed() });
    }
    return deepFreeze({
        status: complete ? "AVAILABLE" : "UNAVAILABLE",
        functionalCurrency,
        grossExposure: complete ? gross.toFixed() : null,
        netExposure: complete ? net.toFixed() : null,
        byCurrency: currencyTotals,
        byInstrument,
    });
}

module.exports = { positionExposure, aggregateExposure };