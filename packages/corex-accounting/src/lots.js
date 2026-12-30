"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { resolveCurrency } = require("./currency");
const { assertIdentity } = require("./identity");
const { assertPostedJournal } = require("./lifecycle");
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
    // A negative net fee amount represents a rebate allocated to this lot.
    const feeAmount = input.feeAmount === undefined || input.feeAmount === null
        ? null
        : quantityString(input.feeAmount, "lot.feeAmount", { allowNegative: true });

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

/**
 * Reduce a lot's remaining quantity by `consumeQuantity`, immutably.
 *
 * Returns a new lot contract. When the remaining quantity reaches zero the
 * lot's status becomes `CLOSED`. The original lot is never mutated.
 *
 * Cost basis (`unitCost`) and `feeAmount` are preserved on partial closes:
 * only `remainingQuantity` changes.
 */
function reduceLot(lot, consumeQuantity) {
    const existing = assertLot(lot);
    const quantity = assertPositiveDecimal(consumeQuantity, { field: "consumeQuantity", scale: 18 });
    if (new Decimal(quantity).greaterThan(new Decimal(existing.remainingQuantity))) {
        fail(ERROR_CODES.LOT_INVALID, "consumeQuantity exceeds the lot's remaining quantity.", {
            lotId: existing.lotId,
            remainingQuantity: existing.remainingQuantity,
            consumeQuantity: quantity,
        });
    }

    const remaining = new Decimal(existing.remainingQuantity).minus(new Decimal(quantity)).toFixed();
    const status = new Decimal(remaining).isZero() ? "CLOSED" : existing.status;

    return deepFreeze({
        ...existing,
        remainingQuantity: remaining,
        status,
    });
}

/**
 * Select open lots to consume for a reducing fill, in the deterministic order
 * fixed by `selectOpenLots` (FIFO / LIFO / SPECIFIC).
 *
 * Walks the ordered open lots, consuming from each until the requested
 * quantity is fully covered. Throws `LOT_INVALID` when the open lots cannot
 * cover the quantity (no short-position support in A5).
 *
 * Returns a frozen result:
 *   { consumed: [{ lot, consumeQuantity, remainingAfter, lotCostBasis }], totalConsumed }
 */
function matchLots({ lots, method, lotId, quantity } = {}) {
    if (!Array.isArray(lots)) {
        fail(ERROR_CODES.LOT_INVALID, "lots must be an array.");
    }
    const consumeQuantity = quantityString(quantity, "quantity");
    if (new Decimal(consumeQuantity).isZero()) {
        fail(ERROR_CODES.AMOUNT_NOT_POSITIVE, "quantity must be greater than zero.");
    }

    const normalizedMethod = normalizeLotMethod(method);
    const ordered = selectOpenLots({ lots, method: normalizedMethod, lotId });

    let remaining = new Decimal(consumeQuantity);
    const consumed = [];
    for (const lot of ordered) {
        if (remaining.isZero()) break;
        const available = new Decimal(lot.remainingQuantity);
        const take = remaining.lessThan(available) ? remaining : available;
        const takeStr = take.toFixed();
        consumed.push({
            lot,
            consumeQuantity: takeStr,
            remainingAfter: available.minus(take).toFixed(),
            lotCostBasis: lot.unitCost,
        });
        remaining = remaining.minus(take);
    }

    if (!remaining.isZero()) {
        fail(ERROR_CODES.LOT_INVALID, "Insufficient open lots to cover the requested quantity.", {
            requested: consumeQuantity,
            available: sumRemainingQuantity(lots),
        });
    }

    return deepFreeze({
        consumed,
        totalConsumed: consumeQuantity,
    });
}

/**
 * Derive lot state from posted journals.
 *
 * Lot state is a projection over immutable journal lines: every inventory
 * line that carries a `lotId` contributes to that lot's position. DEBIT lines
 * increase the lot (opening / scaling in); CREDIT lines decrease it (reduction
 * / closure). A lot's cost basis is the weighted average of its acquisition
 * (DEBIT) prices. Partial closes preserve the lot's unit cost.
 *
 * This is rebuildable after restart: replaying the same journals produces the
 * same lots. It is not a separate mutable ledger.
 *
 * Returns a frozen array of lot contracts (open and closed).
 */
function deriveLotsFromJournals({ journals, inventoryAccountId } = {}) {
    if (!Array.isArray(journals)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "journals must be an array.");
    }
    const accountId = assertIdentity(inventoryAccountId, "ledgerAccountId");

    const lotData = new Map();
    for (const journal of journals) {
        assertPostedJournal(journal);
        for (const line of journal.lines) {
            if (line.ledgerAccountId !== accountId) continue;
            const lotId = line.lotId;
            if (!lotId) continue;

            const qty = line.quantity === null || line.quantity === undefined
                ? new Decimal(0)
                : new Decimal(line.quantity);

            let entry = lotData.get(lotId);
            if (!entry) {
                entry = {
                    lotId,
                    ledgerAccountId: line.ledgerAccountId,
                    instrumentId: line.instrumentId || "crypto:BTCUSD",
                    currency: line.currency || "USD",
                    debitedQty: new Decimal(0),
                    creditedQty: new Decimal(0),
                    totalCost: new Decimal(0),
                    feeAmount: new Decimal(0),
                    acquiredAt: journal.eventTime,
                };
                lotData.set(lotId, entry);
            }

            if (line.direction === "DEBIT") {
                entry.debitedQty = entry.debitedQty.plus(qty);
                if (line.unitPrice !== null && line.unitPrice !== undefined) {
                    const price = assertPositiveDecimal(line.unitPrice, { field: "journalLine.unitPrice", scale: 18 });
                    if (qty.greaterThan(0)) {
                        entry.totalCost = entry.totalCost.plus(qty.times(new Decimal(price)));
                    }
                }
                if (journal.eventTime < entry.acquiredAt) {
                    entry.acquiredAt = journal.eventTime;
                }
            } else {
                entry.creditedQty = entry.creditedQty.plus(qty);
            }
        }
    }

    const lots = [];
    for (const entry of lotData.values()) {
        if (entry.debitedQty.isZero()) continue;
        const remaining = entry.debitedQty.minus(entry.creditedQty);
        if (remaining.isNegative()) {
            fail(ERROR_CODES.LOT_INVALID, `Lot ${entry.lotId} is overdrawn from journals.`, {
                lotId: entry.lotId,
                debited: entry.debitedQty.toFixed(),
                credited: entry.creditedQty.toFixed(),
            });
        }
        const unitCost = entry.debitedQty.isZero()
            ? new Decimal(0)
            : entry.totalCost.dividedBy(entry.debitedQty);

        lots.push(createLot({
            lotId: entry.lotId,
            ledgerAccountId: entry.ledgerAccountId,
            instrumentId: entry.instrumentId,
            quantity: entry.debitedQty.toFixed(),
            remainingQuantity: remaining.toFixed(),
            unitCost: unitCost.toFixed(),
            currency: entry.currency,
            acquiredAt: entry.acquiredAt,
        }));
    }

    return deepFreeze(lots);
}

module.exports = {
    LOT_METHODS,
    normalizeLotMethod,
    createLot,
    assertLot,
    selectOpenLots,
    sumRemainingQuantity,
    reduceLot,
    matchLots,
    deriveLotsFromJournals,
};
