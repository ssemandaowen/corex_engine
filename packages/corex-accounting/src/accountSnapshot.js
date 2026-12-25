"use strict";

const { Decimal, assertDecimalString } = require("./decimal");
const { createPriceObservation, createFxRateObservation } = require("./valuation");
const { deepFreeze } = require("./validate");
const { aggregateAssetMargin } = require("./margin");
const { aggregateExposure } = require("./exposure");

function decimal(value, field) {
    return new Decimal(assertDecimalString(String(value), { field, scale: 18, allowNegative: true }));
}

function normalizePrice(input) {
    return createPriceObservation(input);
}

function normalizeRate(input) {
    return createFxRateObservation(input);
}

function applyAgePolicy(observation, maxAgeMs, nowMs) {
    if (maxAgeMs === null || observation.status !== "FRESH") return observation;
    const observedAtMs = Date.parse(observation.observedAt);
    const ageMs = nowMs - observedAtMs;
    if (!Number.isFinite(observedAtMs) || ageMs > maxAgeMs || ageMs < -300000) {
        return { ...observation, status: "STALE" };
    }
    return observation;
}

function hasStaleRateForPair(fromCurrency, toCurrency, ratesByPair) {
    const direct = ratesByPair.get(fromCurrency + "/" + toCurrency);
    const inverse = ratesByPair.get(toCurrency + "/" + fromCurrency);
    return direct?.status === "STALE" || inverse?.status === "STALE";
}

function convert(amount, fromCurrency, toCurrency, ratesByPair) {
    if (fromCurrency === toCurrency) return amount;
    const direct = ratesByPair.get(fromCurrency + "/" + toCurrency);
    if (direct && direct.status === "FRESH") {
        return amount.times(new Decimal(direct.rate));
    }
    const inverse = ratesByPair.get(toCurrency + "/" + fromCurrency);
    if (inverse && inverse.status === "FRESH") {
        return amount.div(new Decimal(inverse.rate));
    }
    return null;
}

/**
 * Build an account read model from the journal-derived balance projection.
 * This function never writes financial state. All arithmetic is decimal-safe;
 * missing prices or FX conversions make equity unavailable rather than zero.
 *
 * Cost basis / realized P&L are deliberately not inferred here. Those require
 * persisted lot movements (A5). This read model reports inventory and marked
 * value only until the lot engine supplies cost basis.
 */
function buildAccountSnapshot({
    book,
    projection,
    priceObservations = [],
    fxRateObservations = [],
    leverage = "1",
    lots = [],
    instruments = {},
    maxObservationAgeMs = null,
    now = Date.now(),
} = {}) {
    if (!book || !book.bookId || !book.functionalCurrency) {
        throw new TypeError("ACCOUNTING_BOOK_REQUIRED");
    }
    if (!projection || projection.bookId !== book.bookId || !Array.isArray(projection.accounts)) {
        throw new TypeError("ACCOUNTING_PROJECTION_REQUIRED");
    }
    if (!Array.isArray(priceObservations) || !Array.isArray(fxRateObservations)) {
        throw new TypeError("ACCOUNTING_VALUATION_OBSERVATIONS_INVALID");
    }

    const functionalCurrency = String(book.functionalCurrency).toUpperCase();
    const maxAge = maxObservationAgeMs == null ? null : Number(maxObservationAgeMs);
    if (maxAge !== null && (!Number.isFinite(maxAge) || maxAge <= 0)) {
        throw new TypeError("ACCOUNTING_VALUATION_MAX_AGE_INVALID");
    }
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    if (!Number.isFinite(nowMs)) throw new TypeError("ACCOUNTING_VALUATION_CLOCK_INVALID");
    const pricesByInstrument = new Map(priceObservations.map((entry) => {
        const observation = applyAgePolicy(normalizePrice(entry), maxAge, nowMs);
        return [observation.instrumentId, observation];
    }));
    const ratesByPair = new Map(fxRateObservations.map((entry) => {
        const observation = applyAgePolicy(normalizeRate(entry), maxAge, nowMs);
        return [observation.baseCurrency + "/" + observation.quoteCurrency, observation];
    }));

    const cashTotals = new Map();
    const positions = {};
    let valuationComplete = true;
    let hasStale = false;
    let hasMissing = false;
    let totalEquity = new Decimal(0);
    let totalUsedMargin = new Decimal(0);
    let totalUnrealized = new Decimal(0);
    let unrealizedComplete = true;
    let hasOpenLots = false;

    for (const account of projection.accounts) {
        if (account.category === "CASH" && account.currency) {
            const amount = decimal(account.naturalBalance || "0", "account.cash");
            const current = cashTotals.get(account.currency) || new Decimal(0);
            cashTotals.set(account.currency, current.plus(amount));
        }
    }

    const cashByCurrency = {};
    for (const [currency, amount] of cashTotals.entries()) {
        cashByCurrency[currency] = amount.toFixed();
        const converted = convert(amount, currency, functionalCurrency, ratesByPair);
        if (!converted) {
            valuationComplete = false;
            if (hasStaleRateForPair(currency, functionalCurrency, ratesByPair)) hasStale = true;
            else hasMissing = true;
        } else {
            totalEquity = totalEquity.plus(converted);
        }
    }

    const marginLeverage = decimal(leverage, "account.leverage");
    if (marginLeverage.lessThanOrEqualTo(0)) {
        throw new TypeError("ACCOUNTING_LEVERAGE_INVALID");
    }

    for (const account of projection.accounts) {
        if (account.category !== "INVENTORY" || !account.instrumentId) continue;
        const signedQuantity = decimal(account.naturalBalance || "0", "position.quantity");
        if (signedQuantity.isZero()) continue;

        const instrumentId = String(account.instrumentId);
        const symbol = instrumentId.includes(":") ? instrumentId.slice(instrumentId.indexOf(":") + 1) : instrumentId;
        const observation = pricesByInstrument.get(instrumentId);
        let marketValue = null;
        let convertedMarketValue = null;
        let markPrice = null;
        let markCurrency = null;

        if (!observation || observation.status === "MISSING") {
            valuationComplete = false;
            hasMissing = true;
        } else if (observation.status !== "FRESH") {
            valuationComplete = false;
            hasStale = true;
        } else {
            markPrice = observation.price;
            markCurrency = observation.currency;
            const instrument = instruments[instrumentId] || null;
            const contractSize = instrument?.contractSize ? new Decimal(instrument.contractSize) : new Decimal(1);
            marketValue = signedQuantity.times(new Decimal(observation.price)).times(contractSize);
            convertedMarketValue = convert(marketValue, observation.currency, functionalCurrency, ratesByPair);
            if (!convertedMarketValue) {
                valuationComplete = false;
                if (hasStaleRateForPair(observation.currency, functionalCurrency, ratesByPair)) hasStale = true;
                else hasMissing = true;
            } else if (!Object.keys(instruments).length) {
                // Legacy spot-only callers have no lot metadata. The production
                // PAPER adapter always supplies instruments and lots.
                totalEquity = totalEquity.plus(convertedMarketValue);
                totalUsedMargin = totalUsedMargin.plus(convertedMarketValue.abs().div(marginLeverage));
            }
        }

        const openLots = lots.filter((lot) => lot.instrumentId === instrumentId && lot.status === "OPEN" && !new Decimal(lot.remainingQuantity).isZero());
        let entryPrice = null;
        let unrealizedPnl = null;
        if (openLots.length > 0) hasOpenLots = true;
        if (openLots.length > 0 && markPrice !== null) {
            const weightedRemaining = openLots.reduce((sum, lot) => sum.plus(new Decimal(lot.remainingQuantity)), new Decimal(0));
            const weightedCost = openLots.reduce((sum, lot) => sum.plus(new Decimal(lot.remainingQuantity).times(new Decimal(lot.unitCost))), new Decimal(0));
            if (!weightedRemaining.isZero()) {
                entryPrice = weightedCost.div(weightedRemaining).toFixed();
                const positionSide = String(openLots[0].side || (signedQuantity.isNegative() ? "SHORT" : "LONG")).toUpperCase();
                const direction = positionSide === "SHORT" ? new Decimal(-1) : new Decimal(1);
                const contractSize = instruments[instrumentId]?.contractSize
                    ? new Decimal(instruments[instrumentId].contractSize)
                    : new Decimal(1);
                const nativeUnrealized = new Decimal(markPrice).minus(new Decimal(entryPrice))
                    .times(weightedRemaining).times(contractSize).times(direction);
                const unrealizedInFunctional = convert(nativeUnrealized, markCurrency, functionalCurrency, ratesByPair);
                if (unrealizedInFunctional) {
                    unrealizedPnl = unrealizedInFunctional.toFixed();
                    totalUnrealized = totalUnrealized.plus(new Decimal(unrealizedPnl));
                    if (Object.keys(instruments).length) totalEquity = totalEquity.plus(new Decimal(unrealizedPnl));
                } else {
                    unrealizedComplete = false;
                    unrealizedPnl = null;
                }
            }
        } else if (Object.keys(instruments).length) {
            valuationComplete = false;
            unrealizedComplete = false;
            hasMissing = true;
        }

        positions[symbol] = {
            symbol,
            instrumentId,
            side: signedQuantity.isNegative() ? "short" : "long",
            quantity: signedQuantity.abs().toFixed(),
            signedQuantity: signedQuantity.toFixed(),
            entryPrice,
            markPrice,
            markCurrency,
            marketValue: marketValue ? marketValue.toFixed() : null,
            functionalMarketValue: convertedMarketValue ? convertedMarketValue.toFixed() : null,
            unrealizedPnl,
            valuationStatus: !observation || observation.status === "MISSING"
                ? "MISSING"
                : observation.status,
        };
    }

    const functionalCash = cashByCurrency[functionalCurrency] === undefined
        ? null
        : cashByCurrency[functionalCurrency];
    const positionRows = Object.values(positions).map((position) => ({
        instrumentId: position.instrumentId,
        signedQuantity: position.signedQuantity,
        quantity: position.quantity,
        symbol: position.symbol,
    }));
    const priceMap = Object.fromEntries(Array.from(pricesByInstrument.entries()));
    const hasInstrumentMetadata = Object.keys(instruments).length > 0;
    const margin = hasInstrumentMetadata
        ? aggregateAssetMargin({
            positions: positionRows,
            instruments,
            priceObservations: priceMap,
            fxRateObservations,
            functionalCurrency,
        })
        : null;
    const exposure = hasInstrumentMetadata
        ? aggregateExposure({
            positions: positionRows,
            instruments,
            priceObservations: priceMap,
            fxRateObservations,
            functionalCurrency,
        })
        : null;
    const equity = valuationComplete && unrealizedComplete ? totalEquity.toFixed() : null;
    const usedMargin = margin
        ? (margin.status === "AVAILABLE" ? new Decimal(margin.initialMargin).toFixed() : null)
        : (valuationComplete ? totalUsedMargin.toFixed() : null);
    const maintenanceMargin = margin
        ? (margin.status === "AVAILABLE" ? new Decimal(margin.maintenanceMargin).toFixed() : null)
        : usedMargin;
    const availableMargin = equity !== null && usedMargin !== null
        ? new Decimal(equity).minus(usedMargin).toFixed()
        : null;

    const valuationStatus = hasStale
        ? "STALE"
        : hasMissing
            ? "MISSING"
            : "FRESH";

    return deepFreeze({
        accountId: book.tradingAccountId || null,
        bookId: book.bookId,
        mode: book.mode,
        currency: functionalCurrency,
        functionalCurrency,
        balance: functionalCash,
        fundedCapital: functionalCash,
        cashByCurrency,
        equity,
        usedMargin,
        maintenanceMargin,
        availableMargin,
        marginStatus: margin ? margin.status : (usedMargin === null ? "UNAVAILABLE" : "AVAILABLE"),
        marginReasonCode: margin?.reasonCode || null,
        marginLevel: maintenanceMargin && !new Decimal(maintenanceMargin).isZero() && equity !== null
            ? new Decimal(equity).div(new Decimal(maintenanceMargin)).times(100).toFixed()
            : null,
        exposure,
        positions,
        openCount: Object.keys(positions).length,
        totalUnrealized: hasOpenLots && unrealizedComplete ? totalUnrealized.toFixed() : null,
        valuationStatus,
        projectionVersion: projection.projectionVersion || null,
        journalCount: projection.journalCount,
        lineCount: projection.lineCount,
    });
}

function evaluateOrderMargin({
    snapshot,
    quantity,
    price,
    quoteCurrency,
    symbol,
    side,
    leverage = "1",
    fxRateObservations = [],
} = {}) {
    if (!snapshot || snapshot.equity == null || snapshot.usedMargin == null) {
        return deepFreeze({
            allowed: false,
            reason: "ACCOUNTING_VALUATION_UNAVAILABLE",
            additionalMargin: null,
            projectedUsedMargin: null,
            availableAfterOrder: null,
        });
    }
    const normalizedSide = String(side || "").toUpperCase();
    if (!quoteCurrency || !symbol || !["BUY", "SELL"].includes(normalizedSide) || !Array.isArray(fxRateObservations)) {
        throw new TypeError("ACCOUNTING_MARGIN_INPUT_INVALID");
    }

    const orderQuantity = decimal(quantity, "order.quantity").abs();
    const unitPrice = decimal(price, "order.price");
    const marginLeverage = decimal(leverage, "account.leverage");
    if (orderQuantity.isZero() || unitPrice.lessThanOrEqualTo(0) || marginLeverage.lessThanOrEqualTo(0)) {
        throw new TypeError("ACCOUNTING_MARGIN_INPUT_INVALID");
    }

    const existingPosition = snapshot.positions?.[String(symbol).toUpperCase()];
    const currentSignedQuantity = decimal(existingPosition?.signedQuantity || "0", "position.quantity");
    const currentQuantity = currentSignedQuantity.abs();
    const signedOrderQuantity = normalizedSide === "BUY" ? orderQuantity : orderQuantity.negated();
    const projectedSignedQuantity = currentSignedQuantity.plus(signedOrderQuantity);
    const projectedQuantity = projectedSignedQuantity.abs();
    const isOpposingOrder = !currentSignedQuantity.isZero()
        && currentSignedQuantity.isNegative() !== signedOrderQuantity.isNegative();
    const closingQuantity = isOpposingOrder
        ? Decimal.min(currentQuantity, orderQuantity)
        : new Decimal(0);
    const isPositionFlip = isOpposingOrder
        && !projectedSignedQuantity.isZero()
        && projectedSignedQuantity.isNegative() !== currentSignedQuantity.isNegative();
    const openingQuantity = isOpposingOrder
        ? (isPositionFlip ? projectedQuantity : new Decimal(0))
        : orderQuantity;

    // A pure reduction is always permitted, including below maintenance margin.
    // A position flip is different: its closing leg reduces old exposure, but
    // its excess quantity opens a new position and must pass the margin check.
    if (openingQuantity.isZero()) {
        const available = new Decimal(snapshot.equity).minus(new Decimal(snapshot.usedMargin));
        return deepFreeze({
            allowed: true,
            reason: null,
            additionalMargin: "0",
            projectedUsedMargin: new Decimal(snapshot.usedMargin).toFixed(),
            availableAfterOrder: available.toFixed(),
        });
    }

    const normalizedRates = new Map(fxRateObservations.map((entry) => {
        const observation = normalizeRate(entry);
        return [observation.baseCurrency + "/" + observation.quoteCurrency, observation];
    }));
    const currency = String(quoteCurrency).toUpperCase();
    const additionalNotional = openingQuantity.times(unitPrice);
    const convertedAdditional = convert(additionalNotional, currency, snapshot.currency, normalizedRates);
    if (!convertedAdditional) {
        return deepFreeze({
            allowed: false,
            reason: "ACCOUNTING_FX_CONVERSION_UNAVAILABLE",
            additionalMargin: null,
            projectedUsedMargin: null,
            availableAfterOrder: null,
        });
    }

    let releasedMargin = new Decimal(0);
    if (!closingQuantity.isZero()) {
        if (existingPosition?.markPrice == null || existingPosition?.markPrice === "") {
            return deepFreeze({
                allowed: false,
                reason: "ACCOUNTING_POSITION_MARK_UNAVAILABLE",
                additionalMargin: null,
                projectedUsedMargin: null,
                availableAfterOrder: null,
            });
        }
        const closingNotional = closingQuantity.times(decimal(existingPosition.markPrice, "position.markPrice"));
        const convertedClosing = convert(closingNotional, currency, snapshot.currency, normalizedRates);
        if (!convertedClosing) {
            return deepFreeze({
                allowed: false,
                reason: "ACCOUNTING_FX_CONVERSION_UNAVAILABLE",
                additionalMargin: null,
                projectedUsedMargin: null,
                availableAfterOrder: null,
            });
        }
        releasedMargin = convertedClosing.div(marginLeverage);
    }

    const additionalMargin = convertedAdditional.div(marginLeverage);
    const projectedUsedMargin = Decimal.max(
        new Decimal(0),
        new Decimal(snapshot.usedMargin).minus(releasedMargin)
    ).plus(additionalMargin);
    const availableAfterOrder = new Decimal(snapshot.equity).minus(projectedUsedMargin);
    const allowed = availableAfterOrder.greaterThanOrEqualTo(0);
    return deepFreeze({
        allowed,
        reason: allowed ? null : "INSUFFICIENT_MARGIN",
        additionalMargin: additionalMargin.toFixed(),
        releasedMargin: releasedMargin.toFixed(),
        projectedUsedMargin: projectedUsedMargin.toFixed(),
        availableAfterOrder: availableAfterOrder.toFixed(),
    });
}

module.exports = { buildAccountSnapshot, evaluateOrderMargin };
