"use strict";

const { Decimal, assertDecimalString } = require("./decimal");
const { deepFreeze } = require("./validate");
const { ERROR_CODES, fail } = require("./errors");

function positionExposure({ instrumentId, symbol, signedQuantity, markPrice, currency } = {}) {
    if (!instrumentId || !symbol || !currency) {
        fail(ERROR_CODES.VALUATION_INVALID, "Exposure requires instrumentId, symbol and currency.");
    }
    const qty = new Decimal(assertDecimalString(signedQuantity, { field: "signedQuantity", scale: 18, allowNegative: true }));
    const price = new Decimal(assertDecimalString(markPrice, { field: "markPrice", scale: 18, allowNegative: false }));
    const marketValue = qty.times(price);
    return deepFreeze({
        instrumentId,
        symbol,
        currency,
        signedQuantity: qty.toFixed(),
        longQuantity: qty.isNegative() ? "0" : qty.toFixed(),
        shortQuantity: qty.isNegative() ? qty.abs().toFixed() : "0",
        grossExposure: marketValue.abs().toFixed(),
        netExposure: marketValue.toFixed(),
    });
}

function aggregateExposure({ positions = [], functionalCurrency } = {}) {
    if (!Array.isArray(positions) || !functionalCurrency) {
        fail(ERROR_CODES.VALUATION_INVALID, "Exposure aggregation requires positions and functionalCurrency.");
    }
    const bySymbol = new Map();
    let gross = new Decimal(0);
    let net = new Decimal(0);
    for (const position of positions) {
        const row = positionExposure(position);
        gross = gross.plus(new Decimal(row.grossExposure));
        net = net.plus(new Decimal(row.netExposure));
        const current = bySymbol.get(row.symbol) || { symbol: row.symbol, currency: row.currency, gross: new Decimal(0), net: new Decimal(0), long: new Decimal(0), short: new Decimal(0) };
        current.gross = current.gross.plus(new Decimal(row.grossExposure));
        current.net = current.net.plus(new Decimal(row.netExposure));
        current.long = current.long.plus(new Decimal(row.longQuantity));
        current.short = current.short.plus(new Decimal(row.shortQuantity));
        bySymbol.set(row.symbol, current);
    }
    const symbols = {};
    for (const [symbol, row] of bySymbol.entries()) {
        symbols[symbol] = deepFreeze({
            symbol,
            currency: row.currency,
            grossExposure: row.gross.toFixed(),
            netExposure: row.net.toFixed(),
            longQuantity: row.long.toFixed(),
            shortQuantity: row.short.toFixed(),
        });
    }
    return deepFreeze({
        functionalCurrency,
        grossExposure: gross.toFixed(),
        netExposure: net.toFixed(),
        symbols,
    });
}

module.exports = { positionExposure, aggregateExposure };