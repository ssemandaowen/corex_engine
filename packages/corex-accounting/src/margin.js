"use strict";

const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { deepFreeze } = require("./validate");
const { ERROR_CODES, fail } = require("./errors");

const ASSET_MARGIN_RATES = Object.freeze({
    FX: Object.freeze({ initial: "0.05", maintenance: "0.025" }),
    CRYPTO: Object.freeze({ initial: "0.50", maintenance: "0.30" }),
    EQUITY: Object.freeze({ initial: "0.50", maintenance: "0.25" }),
});

function assetMarginRequirement({ assetClass, quantity, markPrice, contractSize = "1", initialRate, maintenanceRate } = {}) {
    const normalizedClass = String(assetClass || "").toUpperCase();
    if (!ASSET_MARGIN_RATES[normalizedClass]) {
        fail(ERROR_CODES.VALUATION_INVALID, "Asset-specific margin requires a supported asset class.", { assetClass });
    }
    const qty = new Decimal(assertDecimalString(quantity, { field: "quantity", scale: 18, allowNegative: true })).abs();
    const price = new Decimal(assertPositiveDecimal(markPrice, { field: "markPrice", scale: 18 }));
    const size = new Decimal(assertPositiveDecimal(contractSize, { field: "contractSize", scale: 18 }));
    const initial = new Decimal(assertPositiveDecimal(initialRate || ASSET_MARGIN_RATES[normalizedClass].initial, { field: "initialMarginRate", scale: 18 }));
    const maintenance = new Decimal(assertPositiveDecimal(maintenanceRate || ASSET_MARGIN_RATES[normalizedClass].maintenance, { field: "maintenanceMarginRate", scale: 18 }));
    const notional = qty.times(price).times(size);
    const initialMargin = notional.times(initial);
    const maintenanceMargin = notional.times(maintenance);
    return deepFreeze({
        assetClass: normalizedClass,
        quantity: qty.toFixed(),
        markPrice: price.toFixed(),
        contractSize: size.toFixed(),
        notional: notional.toFixed(),
        initialMargin: initialMargin.toFixed(),
        maintenanceMargin: maintenanceMargin.toFixed(),
    });
}

function aggregateAssetMargin({ positions = [], instrumentDefaults = {} } = {}) {
    if (!Array.isArray(positions)) {
        fail(ERROR_CODES.VALUATION_INVALID, "Asset margin positions must be an array.");
    }
    let initial = new Decimal(0);
    let maintenance = new Decimal(0);
    const byAssetClass = {};
    for (const position of positions) {
        const instrument = instrumentDefaults[position.instrumentId] || {};
        const result = assetMarginRequirement({
            assetClass: instrument.assetClass,
            quantity: position.quantity || position.signedQuantity,
            markPrice: position.markPrice,
            contractSize: instrument.contractSize,
            initialRate: instrument.initialMarginRate,
            maintenanceRate: instrument.maintenanceMarginRate,
        });
        initial = initial.plus(new Decimal(result.initialMargin));
        maintenance = maintenance.plus(new Decimal(result.maintenanceMargin));
        const current = byAssetClass[result.assetClass] || { assetClass: result.assetClass, initialMargin: new Decimal(0), maintenanceMargin: new Decimal(0) };
        current.initialMargin = current.initialMargin.plus(new Decimal(result.initialMargin));
        current.maintenanceMargin = current.maintenanceMargin.plus(new Decimal(result.maintenanceMargin));
        byAssetClass[result.assetClass] = current;
    }
    const classes = {};
    for (const [assetClass, row] of Object.entries(byAssetClass)) {
        classes[assetClass] = deepFreeze({ assetClass, initialMargin: row.initialMargin.toFixed(), maintenanceMargin: row.maintenanceMargin.toFixed() });
    }
    return deepFreeze({ initialMargin: initial.toFixed(), maintenanceMargin: maintenance.toFixed(), byAssetClass: classes });
}

module.exports = { ASSET_MARGIN_RATES, assetMarginRequirement, aggregateAssetMargin };