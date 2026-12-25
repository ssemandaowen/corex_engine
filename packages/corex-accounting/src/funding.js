"use strict";

const { Decimal } = require("./decimal");

/**
 * Resolve the cash-funded PAPER allocation independently from mark-to-market
 * equity. A positive funded balance may start a runtime while valuation is
 * stale; order-margin gates remain responsible for rejecting new exposure
 * until price and FX observations are fresh.
 */
function resolveFundedCapital(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return null;
    const raw = snapshot.fundedCapital ?? snapshot.balance;
    if (raw === undefined || raw === null || raw === "") return null;
    try {
        const value = new Decimal(String(raw));
        if (!value.isFinite() || !value.greaterThan(0)) return null;
        return value.toFixed();
    } catch (_) {
        return null;
    }
}

module.exports = { resolveFundedCapital };
