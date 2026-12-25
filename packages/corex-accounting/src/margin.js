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

function convertMargin(amount, fromCurrency, toCurrency, observations) {
    const rate = fxRate(fromCurrency, toCurrency, observations);
    if (rate === null) return null;
    return new Decimal(amount).times(new Decimal(rate)).toFixed();
}

/**
 * Margin is computed from an explicit instrument/venue schedule. There are no
 * asset-class or global-leverage fallbacks: missing metadata fails closed.
 */
function assetMarginRequirement({
    instrument: rawInstrument,
    quantity,
    markPrice,
    functionalCurrency,
    fxRateObservations = [],
} = {}) {
    const instrument = createInstrument(rawInstrument || {});
    if (!instrument.contractSize || !instrument.initialMarginRate || !instrument.maintenanceMarginRate) {
        fail(ERROR_CODES.MARGIN_UNAVAILABLE, "Instrument margin schedule is incomplete.", {
            instrumentId: instrument.instrumentId,
            venue: instrument.venue,
        });
    }

    const qty = new Decimal(assertDecimalString(quantity, {
        field: "quantity",
        scale: 18,
        allowNegative: true,
    })).abs();
    const price = new Decimal(assertPositiveDecimal(markPrice, { field: "markPrice", scale: 18 }));
    const size = new Decimal(assertPositiveDecimal(instrument.contractSize, { field: "contractSize", scale: 18 }));
    const initialRate = new Decimal(assertPositiveDecimal(instrument.initialMarginRate, {
        field: "initialMarginRate",
        scale: 18,
    }));
    const maintenanceRate = new Decimal(assertPositiveDecimal(instrument.maintenanceMarginRate, {
        field: "maintenanceMarginRate",
        scale: 18,
    }));
    const notional = qty.times(price).times(size);
    const marginCurrency = instrument.quoteCurrency || instrument.settlementCurrency;
    const nativeInitial = notional.times(initialRate);
    const nativeMaintenance = notional.times(maintenanceRate);
    const targetCurrency = functionalCurrency || marginCurrency;
    const initialMargin = convertMargin(nativeInitial.toFixed(), marginCurrency, targetCurrency, fxRateObservations);
    const maintenanceMargin = convertMargin(nativeMaintenance.toFixed(), marginCurrency, targetCurrency, fxRateObservations);
    if (initialMargin === null || maintenanceMargin === null) {
        fail(ERROR_CODES.MARGIN_UNAVAILABLE, "A fresh FX observation is required to convert instrument margin.", {
            instrumentId: instrument.instrumentId,
            marginCurrency,
            functionalCurrency: targetCurrency,
        });
    }

    return deepFreeze({
        instrumentId: instrument.instrumentId,
        venue: instrument.venue,
        marginScheduleId: instrument.marginScheduleId,
        marginCurrency,
        functionalCurrency: targetCurrency,
        quantity: qty.toFixed(),
        markPrice: price.toFixed(),
        contractSize: size.toFixed(),
        notional: notional.toFixed(),
        nativeInitialMargin: nativeInitial.toFixed(),
        nativeMaintenanceMargin: nativeMaintenance.toFixed(),
        initialMargin,
        maintenanceMargin,
    });
}

function aggregateAssetMargin({
    positions = [],
    instruments = {},
    priceObservations = {},
    fxRateObservations = [],
    functionalCurrency,
} = {}) {
    if (!Array.isArray(positions)) {
        fail(ERROR_CODES.VALUATION_INVALID, "Asset margin positions must be an array.");
    }

    let initial = new Decimal(0);
    let maintenance = new Decimal(0);
    const byInstrument = {};
    for (const position of positions) {
        const instrument = instruments[position.instrumentId] || position.instrument;
        const observation = priceObservations[position.instrumentId];
        if (!observation || observation.status !== "FRESH" || !observation.price) {
            return deepFreeze({
                status: "UNAVAILABLE",
                reasonCode: "PRICE_UNAVAILABLE",
                instrumentId: position.instrumentId,
                initialMargin: null,
                maintenanceMargin: null,
                byInstrument: {},
            });
        }
        try {
            const result = assetMarginRequirement({
                instrument,
                quantity: position.signedQuantity || position.quantity,
                markPrice: observation.price,
                functionalCurrency,
                fxRateObservations,
            });
            initial = initial.plus(new Decimal(result.initialMargin));
            maintenance = maintenance.plus(new Decimal(result.maintenanceMargin));
            byInstrument[position.instrumentId] = result;
        } catch (error) {
            return deepFreeze({
                status: "UNAVAILABLE",
                reasonCode: error.code || ERROR_CODES.MARGIN_UNAVAILABLE,
                instrumentId: position.instrumentId,
                initialMargin: null,
                maintenanceMargin: null,
                byInstrument: {},
            });
        }
    }

    return deepFreeze({
        status: "AVAILABLE",
        initialMargin: initial.toFixed(),
        maintenanceMargin: maintenance.toFixed(),
        byInstrument,
    });
}

function evaluateOrderMargin({
    snapshot,
    instrument: rawInstrument,
    side,
    quantity,
    price,
    positionMode = "NETTING",
    reduceOnly = false,
    positionId = null,
    openLots = [],
    fxRateObservations = [],
    functionalCurrency,
} = {}) {
    const instrument = createInstrument(rawInstrument || {});
    const normalizedSide = String(side || "").toUpperCase();
    if (!["BUY", "SELL"].includes(normalizedSide)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "Order side must be BUY or SELL.", { side });
    }
    const mode = String(positionMode || "NETTING").toUpperCase();
    if (!["NETTING", "HEDGING"].includes(mode)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "Position mode must be NETTING or HEDGING.", { positionMode });
    }
    const qty = new Decimal(assertPositiveDecimal(quantity, { field: "order.quantity", scale: 18 }));
    const open = Array.isArray(openLots) ? openLots.filter((lot) =>
        lot.instrumentId === instrument.instrumentId &&
        lot.remainingQuantity &&
        new Decimal(lot.remainingQuantity).greaterThan(0)
    ) : [];
    const oppositeSide = normalizedSide === "BUY" ? "SHORT" : "LONG";
    let opposingQuantity = open
        .filter((lot) => lot.side === oppositeSide)
        .reduce((total, lot) => total.plus(new Decimal(lot.remainingQuantity)), new Decimal(0));

    if (mode === "HEDGING" && reduceOnly) {
        const matching = open.filter((lot) => positionId && lot.positionId === positionId && lot.side === oppositeSide);
        opposingQuantity = matching.reduce((total, lot) => total.plus(new Decimal(lot.remainingQuantity)), new Decimal(0));
    }

    if (reduceOnly && (opposingQuantity.isZero() || opposingQuantity.lessThan(qty))) {
        return deepFreeze({
            allowed: false, approved: false,
            reason: "REDUCE_ONLY_POSITION_NOT_FOUND", reasonCode: "REDUCE_ONLY_POSITION_NOT_FOUND",
            openingQuantity: "0", additionalMargin: null, releasedMargin: "0",
            projectedUsedMargin: snapshot?.usedMargin ?? null, availableAfterOrder: snapshot?.availableMargin ?? null,
            requiredMargin: null, availableMargin: snapshot?.availableMargin ?? null,
        });
    }

    const closingQuantity = mode === "NETTING" || reduceOnly ? Decimal.min(qty, opposingQuantity) : new Decimal(0);
    const openingQuantity = reduceOnly ? new Decimal(0) : qty.minus(closingQuantity);

    const currentUsed = snapshot?.usedMargin == null
        ? null
        : new Decimal(assertDecimalString(snapshot.usedMargin, { field: "snapshot.usedMargin", scale: 18 }));
    const currentEquity = snapshot?.equity == null
        ? null
        : new Decimal(assertDecimalString(snapshot.equity, { field: "snapshot.equity", scale: 18 }));

    if (openingQuantity.isZero()) {
        let released = new Decimal(0);
        if (!closingQuantity.isZero()) {
            try {
                const closeRequirement = assetMarginRequirement({
                    instrument, quantity: closingQuantity.toFixed(), markPrice: price,
                    functionalCurrency: functionalCurrency || snapshot?.functionalCurrency,
                    fxRateObservations,
                });
                released = new Decimal(closeRequirement.initialMargin);
            } catch (_) {
                // Risk-reducing orders remain permitted when a current margin
                // schedule cannot be resolved; the snapshot is refreshed after fill.
            }
        }
        const projectedUsed = currentUsed === null ? null : Decimal.max(new Decimal(0), currentUsed.minus(released));
        const availableAfter = currentEquity === null || projectedUsed === null
            ? null
            : currentEquity.minus(projectedUsed);
        return deepFreeze({
            allowed: true, approved: true,
            reason: "RISK_REDUCING", reasonCode: "RISK_REDUCING",
            openingQuantity: "0", additionalMargin: "0", releasedMargin: released.toFixed(),
            projectedUsedMargin: projectedUsed ? projectedUsed.toFixed() : null,
            availableAfterOrder: availableAfter ? availableAfter.toFixed() : (snapshot?.availableMargin ?? null),
            requiredMargin: "0", availableMargin: snapshot?.availableMargin ?? null,
        });
    }

    if (!snapshot || currentEquity === null || currentUsed === null || snapshot.availableMargin == null) {
        return deepFreeze({
            allowed: false, approved: false,
            reason: "ACCOUNTING_VALUATION_UNAVAILABLE", reasonCode: "ACCOUNTING_VALUATION_UNAVAILABLE",
            openingQuantity: openingQuantity.toFixed(), additionalMargin: null, releasedMargin: null,
            projectedUsedMargin: null, availableAfterOrder: null, requiredMargin: null, availableMargin: null,
        });
    }

    let openingRequirement;
    let closingRequirement = null;
    try {
        openingRequirement = assetMarginRequirement({
            instrument, quantity: openingQuantity.toFixed(), markPrice: price,
            functionalCurrency: functionalCurrency || snapshot.functionalCurrency,
            fxRateObservations,
        });
        if (!closingQuantity.isZero()) {
            closingRequirement = assetMarginRequirement({
                instrument, quantity: closingQuantity.toFixed(), markPrice: price,
                functionalCurrency: functionalCurrency || snapshot.functionalCurrency,
                fxRateObservations,
            });
        }
    } catch (error) {
        const reason = error.code || "MARGIN_UNAVAILABLE";
        return deepFreeze({
            allowed: false, approved: false, reason, reasonCode: reason,
            openingQuantity: openingQuantity.toFixed(), additionalMargin: null, releasedMargin: null,
            projectedUsedMargin: null, availableAfterOrder: null, requiredMargin: null,
            availableMargin: snapshot.availableMargin,
        });
    }

    const additional = new Decimal(openingRequirement.initialMargin);
    const released = closingRequirement ? new Decimal(closingRequirement.initialMargin) : new Decimal(0);
    const projectedUsed = Decimal.max(new Decimal(0), currentUsed.minus(released)).plus(additional);
    const availableAfter = currentEquity.minus(projectedUsed);
    const allowed = availableAfter.greaterThanOrEqualTo(0);
    return deepFreeze({
        allowed, approved: allowed,
        reason: allowed ? null : "INSUFFICIENT_MARGIN",
        reasonCode: allowed ? null : "INSUFFICIENT_MARGIN",
        openingQuantity: openingQuantity.toFixed(),
        additionalMargin: additional.toFixed(),
        releasedMargin: released.toFixed(),
        projectedUsedMargin: projectedUsed.toFixed(),
        availableAfterOrder: availableAfter.toFixed(),
        requiredMargin: additional.toFixed(),
        availableMargin: currentEquity.minus(currentUsed).toFixed(),
        instrumentId: instrument.instrumentId,
        marginCurrency: openingRequirement.marginCurrency,
    });
}

module.exports = {
    assetMarginRequirement,
    aggregateAssetMargin,
    evaluateOrderMargin,
};