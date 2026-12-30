"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { Decimal, assertDecimalString, assertPositiveDecimal } = require("./decimal");
const { resolveCurrency } = require("./currency");
const { createFxRateObservation, assertValuationUsable } = require("./valuation");
const { createLot } = require("./lots");
const { matchLots, reduceLot, normalizeLotMethod } = require("./lots");
const { assertIdentity } = require("./identity");
const { convertAmount } = require("./valuation");
const {
    assertPlainObject,
    assertNonEmptyString,
    assertEnum,
    assertOptionalString,
    normalizeTimestamp,
    deepFreeze,
} = require("./validate");

const FEE_ALLOCATIONS = Object.freeze(["expense", "lots"]);
const FILL_SIDES = Object.freeze(["BUY", "SELL"]);

function assertFillSide(value) {
    const side = assertNonEmptyString(value, "fillSide", { maxLength: 8 }).toUpperCase();
    return assertEnum(side, FILL_SIDES, "fillSide", ERROR_CODES.SETTLEMENT_INVALID);
}

function assertFeeAllocation(value) {
    return assertEnum(value === undefined ? "expense" : value, FEE_ALLOCATIONS, "feeAllocation", ERROR_CODES.SETTLEMENT_INVALID);
}

/**
 * Compute realized PnL for a lot closure or partial close.
 *
 * realizedPnL = (exitPrice - lotCostBasis) x closedQuantity - allocatedFees
 *
 * All amounts are exact decimal strings. `allocatedFees` may be negative for
 * rebates. Returns the PnL in the trade's currency/denomination.
 */
function computeRealizedPnL({ exitPrice, lotCostBasis, closedQuantity, allocatedFees } = {}) {
    const exit = assertDecimalString(exitPrice, { field: "exitPrice", scale: 18, allowNegative: false });
    const basis = assertDecimalString(lotCostBasis, { field: "lotCostBasis", scale: 18, allowNegative: false });
    const qty = assertPositiveDecimal(closedQuantity, { field: "closedQuantity", scale: 18 });
    const fees = allocatedFees === undefined || allocatedFees === null
        ? new Decimal(0)
        : new Decimal(assertDecimalString(allocatedFees, { field: "allocatedFees", scale: 18, allowNegative: true }));

    const exitDecimal = new Decimal(exit);
    const basisDecimal = new Decimal(basis);
    const qtyDecimal = new Decimal(qty);

    const realizedPnL = exitDecimal.minus(basisDecimal).times(qtyDecimal).minus(fees);

    return deepFreeze({
        realizedPnL: realizedPnL.toFixed(),
        exitPrice: exitDecimal.toFixed(),
        lotCostBasis: basisDecimal.toFixed(),
        closedQuantity: qtyDecimal.toFixed(),
        allocatedFees: fees.toFixed(),
    });
}

/**
 * Convert an amount from a source currency to the functional/reporting
 * currency using an explicit FX rate observation.
 *
 * The rate observation must connect sourceCurrency to functionalCurrency,
 * either directly (base=source, quote=functional) or inversely.
 * The applied fxRate is always expressed as 1 sourceCurrency = x functionalCurrency.
 */
function convertToFunctionalCurrency({ amount, sourceCurrency, functionalCurrency, fxRateObservation } = {}) {
    const value = assertDecimalString(amount, { field: "amount", scale: 18, allowNegative: true });
    const source = resolveCurrency(sourceCurrency, "sourceCurrency").code;
    const functional = resolveCurrency(functionalCurrency, "functionalCurrency").code;

    if (source === functional) {
        return deepFreeze({
            convertedAmount: value,
            sourceCurrency: source,
            functionalCurrency: functional,
            fxRate: "1",
        });
    }

    if (!fxRateObservation || typeof fxRateObservation !== "object") {
        fail(ERROR_CODES.SETTLEMENT_INVALID, `FX rate observation is required to convert ${source} to ${functional}.`);
    }

    const observation = createFxRateObservation(fxRateObservation);
    assertValuationUsable(observation);
    const base = observation.baseCurrency;
    const quote = observation.quoteCurrency;
    const observedRate = assertPositiveDecimal(observation.rate, { field: "fxRateObservation.rate", scale: 18 });

    let converted;
    let fxRate;
    if (base === source && quote === functional) {
        // Direct: 1 source = rate functional
        fxRate = observedRate;
        converted = new Decimal(value).times(new Decimal(fxRate)).toFixed();
    } else if (base === functional && quote === source) {
        // Inverse: 1 functional = rate source  =>  1 source = 1/rate functional
        fxRate = new Decimal(1).dividedBy(new Decimal(observedRate)).toFixed();
        converted = new Decimal(value).dividedBy(new Decimal(observedRate)).toFixed();
    } else {
        fail(ERROR_CODES.SETTLEMENT_INVALID, `FX rate observation does not connect ${source} to ${functional}.`, {
            source,
            functional,
            baseCurrency: base,
            quoteCurrency: quote,
        });
    }

    return deepFreeze({
        convertedAmount: converted,
        sourceCurrency: source,
        functionalCurrency: functional,
        fxRate,
    });
}

/**
 * Allocate a fee across lots or to a fees expense account.
 *
 * - "expense": the entire fee is charged to a fees expense account; no amount
 *   is allocated to lots.
 * - "lots": the fee is allocated pro-rata across the supplied lots by their
 *   remaining quantity, for inclusion in lot cost basis or PnL.
 *
 * Returns { allocations: [{ lotId, allocatedFee }], feeToExpense }.
 */
function allocateFees({ totalFee, lots, feeAllocation } = {}) {
    const allocation = assertFeeAllocation(feeAllocation);
    const fee = totalFee === undefined || totalFee === null
        ? new Decimal(0)
        : new Decimal(assertDecimalString(totalFee, { field: "totalFee", scale: 18, allowNegative: true }));

    if (!Array.isArray(lots)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "lots must be an array for fee allocation.");
    }
    const normalizedLots = lots.map((lot) => createLot(lot));

    const totalQty = normalizedLots.reduce(
        (total, lot) => total.plus(new Decimal(lot.remainingQuantity)),
        new Decimal(0)
    );

    const allocations = [];
    let feeToExpense = fee;

    if (allocation === "lots" && !fee.isZero() && !totalQty.isZero()) {
        feeToExpense = new Decimal(0);
        let remainingFee = fee;
        for (let i = 0; i < normalizedLots.length; i++) {
            const lot = normalizedLots[i];
            const lotQty = new Decimal(lot.remainingQuantity);
            const isLast = i === normalizedLots.length - 1;
            let share;
            if (isLast) {
                share = remainingFee; // absorb rounding on the last lot
            } else {
                share = totalQty.isZero() ? new Decimal(0) : fee.times(lotQty).dividedBy(totalQty);
            }
            remainingFee = remainingFee.minus(share);
            allocations.push({
                lotId: lot.lotId,
                allocatedFee: share.toFixed(),
                remainingQuantity: lot.remainingQuantity,
            });
        }
    }

    return deepFreeze({
        allocations,
        feeToExpense: feeToExpense.toFixed(),
    });
}

/**
 * Build the journal lines, lot movements and realized PnL for a single fill.
 *
 * This is the pure settlement core for a trade fill. It does not post to a
 * journal; it returns line inputs (suitable for `createJournalCommand`), lot
 * movements (new lots created, existing lots reduced/closed) and the realized
 * PnL. The caller posts the journal and derives the resulting lot state from
 * posted journals (`deriveLotsFromJournals`).
 *
 * BUY (opening / adding to a long):
 *   - Creates a new lot at the fill price.
 *   - Debits inventory, credits cash; optional fee line to a fees account.
 *   - No realized PnL.
 *
 * SELL (reducing a long):
 *   - Matches open lots by `lotMethod` (FIFO / LIFO / SPECIFIC).
 *   - Credits inventory at each lot's cost basis (with lot_id), debits cash
 *     at the fill price.
 *   - Realized PnL = (exitPrice - costBasis) x closedQty - allocatedFees,
 *     optionally converted to the functional currency with a recorded FX rate.
 *   - Fees are either charged to a fees expense account ("expense") or
 *     absorbed into realized PnL ("lots").
 *
 * Journal lines carry `lot_id`, `quantity`, `unit_price`, `fee_category` and
 * `tax_category` so lot state is fully rebuildable from posted journals.
 */
function buildTradeSettlement({
    openLots,
    fillSide,
    fillQuantity,
    fillPrice,
    fillFee,
    feeCategory,
    taxCategory,
    feeAllocation = "expense",
    instrumentId,
    inventoryAccountId,
    cashAccountId,
    feesAccountId,
    realizedPnlAccountId,
    tradeCurrency,
    functionalCurrency,
    fxRateObservation,
    acquiredAt,
    lotMethod = "FIFO",
    specificLotId,
    newLotId,
} = {}) {
    if (!Array.isArray(openLots)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "openLots must be an array.");
    }
    const side = assertFillSide(fillSide);
    const quantity = new Decimal(assertDecimalString(fillQuantity, { field: "fillQuantity", scale: 18, allowNegative: false }));
    const price = new Decimal(assertDecimalString(fillPrice, { field: "fillPrice", scale: 18, allowNegative: false }));
    const fee = fillFee === undefined || fillFee === null
        ? null
        : new Decimal(assertDecimalString(fillFee, { field: "fillFee", scale: 18, allowNegative: true }));
    const allocation = assertFeeAllocation(feeAllocation);
    const currency = resolveCurrency(tradeCurrency, "tradeCurrency").code;
    const functional = resolveCurrency(functionalCurrency, "functionalCurrency").code;
    const normalizedInstrumentId = assertNonEmptyString(instrumentId, "instrumentId", { maxLength: 128 });
    const normalizedInventoryAccount = assertIdentity(inventoryAccountId, "ledgerAccountId");
    const normalizedCashAccount = assertIdentity(cashAccountId, "ledgerAccountId");
    const normalizedAcquiredAt = normalizeTimestamp(acquiredAt, "acquiredAt");
    const normalizedMethod = normalizeLotMethod(lotMethod);
    const normalizedTaxCategory = assertOptionalString(taxCategory, "taxCategory", { maxLength: 64 });
    const normalizedFeeCategory = assertOptionalString(feeCategory, "feeCategory", { maxLength: 64 });

    const journalLines = [];
    const lotMovements = { created: [], reduced: [], closed: [] };

    const addLine = ({ ledgerAccountId, direction, amount, qty, unitPrice, lotId, description }) => {
        journalLines.push({
            ledgerAccountId,
            direction,
            amount,
            currency,
            quantity: qty === null || qty === undefined ? null : qty,
            unitPrice: unitPrice === null || unitPrice === undefined ? null : unitPrice,
            lotId: lotId === null || lotId === undefined ? null : lotId,
            feeCategory: normalizedFeeCategory,
            taxCategory: normalizedTaxCategory,
            description: assertOptionalString(description, "description", { maxLength: 200 }),
        });
    };

    let realizedPnL = null;
    let functionalConversion = null;

    if (side === "BUY") {
        if (!newLotId) {
            fail(ERROR_CODES.SETTLEMENT_INVALID, "A BUY fill requires a newLotId for the opened lot.", { fillSide: "BUY" });
        }

        const notional = quantity.times(price).toFixed();

        // Fee allocated to lots increases the opened lot's cost basis.
        let unitCost = price;
        let lotFeeAmount = null;
        if (allocation === "lots" && fee !== null && !fee.isZero()) {
            lotFeeAmount = fee;
            unitCost = price.plus(fee.dividedBy(quantity).toDecimalPlaces(18, Decimal.ROUND_HALF_EVEN));
        }

        const newLot = createLot({
            lotId: newLotId,
            ledgerAccountId: normalizedInventoryAccount,
            instrumentId: normalizedInstrumentId,
            quantity: quantity.toFixed(),
            remainingQuantity: quantity.toFixed(),
            unitCost: unitCost.toFixed(),
            currency,
            feeAmount: lotFeeAmount === null ? null : lotFeeAmount.toFixed(),
            acquiredAt: normalizedAcquiredAt,
        });
        lotMovements.created.push(newLot);

        addLine({
            ledgerAccountId: normalizedInventoryAccount,
            direction: "DEBIT",
            amount: notional,
            qty: quantity.toFixed(),
            unitPrice: price.toFixed(),
            lotId: newLotId,
            description: `Open ${normalizedInstrumentId} ${quantity.toFixed()} @ ${price.toFixed()} (lot ${newLotId})`,
        });
        addLine({
            ledgerAccountId: normalizedCashAccount,
            direction: "CREDIT",
            amount: notional,
            qty: quantity.toFixed(),
            unitPrice: price.toFixed(),
            lotId: newLotId,
            description: `Cash for ${normalizedInstrumentId} purchase (lot ${newLotId})`,
        });

        // Fee charged to a fees expense account.
        if (allocation === "expense" && fee !== null && !fee.isZero() && feesAccountId) {
            const normalizedFeesAccount = assertIdentity(feesAccountId, "ledgerAccountId");
            addLine({
                ledgerAccountId: normalizedFeesAccount,
                direction: "DEBIT",
                amount: fee.toFixed(),
                qty: null,
                unitPrice: null,
                lotId: newLotId,
                description: `Fee ${fee.toFixed()} ${currency} (lot ${newLotId})`,
            });
            addLine({
                ledgerAccountId: normalizedCashAccount,
                direction: "CREDIT",
                amount: fee.toFixed(),
                qty: null,
                unitPrice: null,
                lotId: null,
                description: `Cash for fee ${fee.toFixed()} ${currency}`,
            });
        }
    } else {
        // SELL: reduce open lots by policy.
        const matching = matchLots({
            lots: openLots,
            method: normalizedMethod,
            lotId: specificLotId,
            quantity: quantity.toFixed(),
        });

        let totalProceeds = new Decimal(0);
        let totalCost = new Decimal(0);
        let allocatedFees = new Decimal(0);

        for (const { lot, consumeQuantity, remainingAfter, lotCostBasis } of matching.consumed) {
            const consume = new Decimal(consumeQuantity);
            const lotPrice = new Decimal(lotCostBasis);

            const proceeds = consume.times(price);
            const cost = consume.times(lotPrice);

            totalProceeds = totalProceeds.plus(proceeds);
            totalCost = totalCost.plus(cost);

            const reducedLot = reduceLot(lot, consumeQuantity);
            lotMovements.reduced.push({
                lot,
                consumeQuantity,
                remainingAfter,
                lotCostBasis,
            });
            if (reducedLot.status === "CLOSED") {
                lotMovements.closed.push(reducedLot);
            }

            addLine({
                ledgerAccountId: normalizedInventoryAccount,
                direction: "CREDIT",
                amount: cost.toFixed(),
                qty: consumeQuantity,
                unitPrice: lotCostBasis,
                lotId: lot.lotId,
                description: `Close ${normalizedInstrumentId} ${consumeQuantity} from lot ${lot.lotId} @ cost ${lotCostBasis}`,
            });
        }

        if (allocation === "lots" && fee !== null && !fee.isZero()) {
            allocatedFees = fee;
        }

        const pnl = totalProceeds.minus(totalCost).minus(allocatedFees);

        // Cash proceeds.
        addLine({
            ledgerAccountId: normalizedCashAccount,
            direction: "DEBIT",
            amount: totalProceeds.toFixed(),
            qty: quantity.toFixed(),
            unitPrice: price.toFixed(),
            lotId: null,
            description: `Cash proceeds from ${normalizedInstrumentId} sale ${quantity.toFixed()} @ ${price.toFixed()}`,
        });

        // Fee charged to a fees expense account (not absorbed into PnL).
        if (allocation === "expense" && fee !== null && !fee.isZero() && feesAccountId) {
            const normalizedFeesAccount = assertIdentity(feesAccountId, "ledgerAccountId");
            addLine({
                ledgerAccountId: normalizedFeesAccount,
                direction: "DEBIT",
                amount: fee.toFixed(),
                qty: null,
                unitPrice: null,
                lotId: null,
                description: `Fee ${fee.toFixed()} ${currency}`,
            });
            addLine({
                ledgerAccountId: normalizedCashAccount,
                direction: "CREDIT",
                amount: fee.toFixed(),
                qty: null,
                unitPrice: null,
                lotId: null,
                description: `Cash for fee ${fee.toFixed()} ${currency}`,
            });
        }

        // Realized PnL line.
        const realizedPnlAccount = realizedPnlAccountId ? assertIdentity(realizedPnlAccountId, "ledgerAccountId") : null;
        if (!pnl.isZero() && realizedPnlAccount) {
            const direction = pnl.isNegative() ? "DEBIT" : "CREDIT";
            addLine({
                ledgerAccountId: realizedPnlAccount,
                direction,
                amount: pnl.abs().toFixed(),
                qty: null,
                unitPrice: null,
                lotId: null,
                description: `Realized PnL ${normalizedInstrumentId}`,
            });
        }

        // Convert realized PnL to functional currency when denominations differ.
        if (currency !== functional) {
            if (!fxRateObservation) {
                fail(ERROR_CODES.SETTLEMENT_INVALID, `FX rate observation is required to convert realized PnL from ${currency} to ${functional}.`);
            }
            functionalConversion = convertToFunctionalCurrency({
                amount: pnl.toFixed(),
                sourceCurrency: currency,
                functionalCurrency: functional,
                fxRateObservation,
            });
        }

        realizedPnL = deepFreeze({
            realizedPnL: pnl.toFixed(),
            currency,
            proceeds: totalProceeds.toFixed(),
            costBasis: totalCost.toFixed(),
            allocatedFees: allocatedFees.toFixed(),
            functionalAmount: functionalConversion ? functionalConversion.convertedAmount : null,
            functionalCurrency: currency === functional ? currency : (functionalConversion ? functional : null),
            fxRate: functionalConversion ? functionalConversion.fxRate : null,
        });
    }

    return deepFreeze({
        journalLines,
        lotMovements,
        realizedPnL,
    });
}

module.exports = {
    FEE_ALLOCATIONS,
    FILL_SIDES,
    assertFillSide,
    assertFeeAllocation,
    computeRealizedPnL,
    convertToFunctionalCurrency,
    allocateFees,
    buildTradeSettlement,
};
