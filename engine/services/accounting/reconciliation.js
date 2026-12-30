"use strict";

const { Decimal, assertDecimalString } = require("corex-accounting/src/decimal");

function detectReconciliationBreaks({ corexSnapshot, brokerSnapshot, tolerance = "0" } = {}) {
    if (!corexSnapshot || !brokerSnapshot) throw new TypeError("ACCOUNTING_RECONCILIATION_SNAPSHOT_REQUIRED");
    const tol = new Decimal(assertDecimalString(tolerance, { field: "tolerance", scale: 18, allowNegative: false }));
    const fields = ["balance", "equity", "usedMargin"];
    const breaks = [];
    for (const field of fields) {
        const corexValue = corexSnapshot[field];
        const brokerValue = brokerSnapshot[field];
        if (corexValue == null || brokerValue == null) {
            breaks.push({ field, status: "UNAVAILABLE", corexValue: corexValue == null ? null : String(corexValue), brokerValue: brokerValue == null ? null : String(brokerValue), breakAmount: null });
            continue;
        }
        const corex = new Decimal(assertDecimalString(String(corexValue), { field: `corex.${field}`, scale: 18, allowNegative: true }));
        const broker = new Decimal(assertDecimalString(String(brokerValue), { field: `broker.${field}`, scale: 18, allowNegative: true }));
        const difference = corex.minus(broker);
        if (difference.abs().greaterThan(tol)) {
            breaks.push({ field, status: "BREAK", corexValue: corex.toFixed(), brokerValue: broker.toFixed(), breakAmount: difference.toFixed() });
        }
    }
    return Object.freeze({ reconciled: breaks.length === 0, breaks: Object.freeze(breaks) });
}

function buildAdjustmentJournal({ reconciliationId, corexSnapshot, brokerSnapshot, breakItem, book, clock } = {}) {
    if (!reconciliationId || !breakItem || !book || typeof clock !== "function") throw new TypeError("ACCOUNTING_ADJUSTMENT_INPUT_REQUIRED");
    if (breakItem.status !== "BREAK") throw new TypeError("ACCOUNTING_ADJUSTMENT_REQUIRES_BREAK");
    const amount = new Decimal(breakItem.breakAmount).abs();
    if (amount.isZero()) throw new TypeError("ACCOUNTING_ADJUSTMENT_AMOUNT_INVALID");
    return Object.freeze({
        reconciliationId,
        field: breakItem.field,
        amount: amount.toFixed(),
        direction: new Decimal(breakItem.breakAmount).isNegative() ? "CREDIT" : "DEBIT",
        eventType: "ADJUSTMENT",
        reversalOf: null,
        source: { system: "BROKER_RECONCILIATION", eventId: reconciliationId },
        createdAt: clock().toISOString(),
        corexValue: breakItem.corexValue,
        brokerValue: breakItem.brokerValue,
    });
}

module.exports = { detectReconciliationBreaks, buildAdjustmentJournal };