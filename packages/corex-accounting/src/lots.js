"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { Decimal, assertDecimalString } = require("./decimal");
const { resolveCurrency } = require("./currency");
const { assertIdentity } = require("./identity");
const {
    assertPlainObject,
    assertNonEmptyString,
    assertEnum,
    normalizeTimestamp,
    deepFreeze,
} = require("./validate");

const LOT_METHODS = Object.freeze(["FIFO", "LIFO", "SPECIFIC"]);

function normalizeLotMethod(value) {
    const method = assertNonEmptyString(value, "lot.method", { maxLength: 16 }).toUpperCase();
    return assertEnum(method, LOT_METHODS, "lot.method", ERROR_CODES.LOT_INVALID);
}

function quantityString(value, field, options = {}) {
    return assertDecimalString(value, {
        field,
        scale: 18,
        allowNegative: options.allowNegative === true,
    });
}

/**
 * Create an open position lot contract.
 *
 * A2 defines the lot invariants and ordering contract. Lot consumption,
 * cost-basis allocation, fees and realized PnL are implemented in A5; until
 * then callers must not treat this contract as a completed cost-basis engine.
 */
function createLot(input) {
    assertPlainObject(input, "lot");
    const lotId = assertNonEmptyString(input.lotId, "lot.lotId", { maxLength: 128 });
    if (/\s/.test(lotId)) {
        fail(ERROR_CODES.LOT_INVALID, "lot.lotId must not contain whitespace.", { lotId });
    }
    const ledgerAccountId = assertIdentity(input.ledgerAccountId, "ledgerAccountId");
    const instrumentId = assertNonEmptyString(input.instrumentId, "lot.instrumentId", { maxLength: 128 });
    const quantity = quantityString(input.quantity, "lot.quantity");
    if (new Decimal(quantity).lessThanOrEqualTo(0)) {
        fail(ERROR_CODES.AMOUNT_NOT_POSITIVE, "lot.quantity must be greater than zero.", { lotId });
    }
    const remainingQuantity = input.remainingQuantity === undefined || input.remainingQuantity === null
        ? quantity
        : quantityString(input.remainingQuantity, "lot.remainingQuantity", { allowNegative: true });
    if (new Decimal(remainingQuantity).isNegative()) {
        fail(ERROR_CODES.LOT_INVALID, "lot.remainingQuantity must not be negative.", { lotId, remainingQuantity });
    }
    if (new Decimal(remainingQuantity).greaterThan(new Decimal(quantity))) {
        fail(ERROR_CODES.LOT_INVALID, "lot.remainingQuantity cannot exceed the original quantity.", {
            lotId,
            quantity,
            remainingQuantity,
        });
    }

    const unitCost = quantityString(input.unitCost, "lot.unitCost");
    if (new Decimal(unitCost).isNegative()) {
        fail(ERROR_CODES.LOT_INVALID, "lot.unitCost must not be negative.", { lotId });
    }
    const currency = resolveCurrency(input.currency, "lot.currency").code;
    const acquiredAt = normalizeTimestamp(input.acquiredAt, "lot.acquiredAt");
    const feeAmount = input.feeAmount === undefined || input.feeAmount === null
        ? null
        : quantityString(input.feeAmount, "lot.feeAmount");
    if (feeAmount !== null && new Decimal(feeAmount).isNegative()) {
        fail(ERROR_CODES.LOT_INVALID, "lot.feeAmount must not be negative.", { lotId });
    }

    const status = new Decimal(remainingQuantity).isZero() ? "CLOSED" : "OPEN";

    return deepFreeze({
        lotId,
        ledgerAccountId,
        instrumentId,
        quantity,
        remainingQuantity,
        unitCost,
        currency,
        feeAmount,
        acquiredAt,
        status,
    });
}

function assertLot(lot) {
    return createLot(lot || {});
}

/**
 * Return open lots in the deterministic order a consumption algorithm must use.
 *
 * This does not consume quantity or calculate PnL. It only fixes ordering so
 * FIFO, LIFO and specific-identification adapters cannot disagree about which
 * lot is next.
 */
function selectOpenLots({ lots, method, lotId } = {}) {
    if (!Array.isArray(lots)) {
        fail(ERROR_CODES.LOT_INVALID, "lots must be an array.");
    }
    const normalizedMethod = normalizeLotMethod(method);
    const open = lots
        .map((entry) => assertLot(entry))
        .filter((lot) => lot.status === "OPEN");

    if (normalizedMethod === "SPECIFIC") {
        if (!lotId) {
            fail(ERROR_CODES.LOT_INVALID, "SPECIFIC lot selection requires a lotId.");
        }
        const match = open.find((lot) => lot.lotId === lotId);
        return deepFreeze(match ? [match] : []);
    }

    const sorted = open.slice().sort((left, right) => {
        const byTime = left.acquiredAt.localeCompare(right.acquiredAt);
        if (byTime !== 0) return normalizedMethod === "FIFO" ? byTime : -byTime;
        const byId = left.lotId.localeCompare(right.lotId);
        return normalizedMethod === "FIFO" ? byId : -byId;
    });
    return deepFreeze(sorted);
}

function sumRemainingQuantity(lots) {
    if (!Array.isArray(lots)) {
        fail(ERROR_CODES.LOT_INVALID, "lots must be an array.");
    }
    return lots
        .map((entry) => assertLot(entry))
        .reduce((total, lot) => total.plus(new Decimal(lot.remainingQuantity)), new Decimal(0))
        .toFixed();
}

module.exports = {
    LOT_METHODS,
    normalizeLotMethod,
    createLot,
    assertLot,
    selectOpenLots,
    sumRemainingQuantity,
};
