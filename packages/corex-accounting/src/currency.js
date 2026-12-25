"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { assertNonEmptyString, assertNonNegativeInteger, deepFreeze } = require("./validate");

/**
 * ISO-4217 metadata used by the accounting core.
 *
 * `minorUnits` is the number of decimal places defined for the currency. It is
 * metadata, not permission to round: accounting amounts retain exact decimal
 * values and rounding happens only at an explicit, caller-selected point.
 */
const ISO_CURRENCIES = deepFreeze({
    AED: { code: "AED", name: "UAE Dirham", minorUnits: 2 },
    AUD: { code: "AUD", name: "Australian Dollar", minorUnits: 2 },
    BIF: { code: "BIF", name: "Burundian Franc", minorUnits: 0 },
    CAD: { code: "CAD", name: "Canadian Dollar", minorUnits: 2 },
    CHF: { code: "CHF", name: "Swiss Franc", minorUnits: 2 },
    CNY: { code: "CNY", name: "Chinese Yuan", minorUnits: 2 },
    EUR: { code: "EUR", name: "Euro", minorUnits: 2 },
    GBP: { code: "GBP", name: "Pound Sterling", minorUnits: 2 },
    GHS: { code: "GHS", name: "Ghanaian Cedi", minorUnits: 2 },
    HKD: { code: "HKD", name: "Hong Kong Dollar", minorUnits: 2 },
    INR: { code: "INR", name: "Indian Rupee", minorUnits: 2 },
    JPY: { code: "JPY", name: "Japanese Yen", minorUnits: 0 },
    KES: { code: "KES", name: "Kenyan Shilling", minorUnits: 2 },
    NGN: { code: "NGN", name: "Nigerian Naira", minorUnits: 2 },
    NZD: { code: "NZD", name: "New Zealand Dollar", minorUnits: 2 },
    RWF: { code: "RWF", name: "Rwandan Franc", minorUnits: 0 },
    SAR: { code: "SAR", name: "Saudi Riyal", minorUnits: 2 },
    SGD: { code: "SGD", name: "Singapore Dollar", minorUnits: 2 },
    TZS: { code: "TZS", name: "Tanzanian Shilling", minorUnits: 2 },
    UGX: { code: "UGX", name: "Ugandan Shilling", minorUnits: 0 },
    USD: { code: "USD", name: "US Dollar", minorUnits: 2 },
    ZAR: { code: "ZAR", name: "South African Rand", minorUnits: 2 },
});

const DEFAULT_REPORTING_CURRENCY = "USD";

function assertCurrencyCode(value, field) {
    const label = field || "currency";
    const code = assertNonEmptyString(value, label, { maxLength: 3 }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
        fail(ERROR_CODES.CURRENCY_UNKNOWN, `${label} must be a three-letter ISO-4217 code.`, { field: label, value });
    }
    return code;
}

/**
 * Resolve a currency from the ISO registry. Unknown currencies are rejected:
 * the accounting core must never invent a denomination.
 */
function resolveCurrency(value, field) {
    const code = assertCurrencyCode(value, field);
    const metadata = ISO_CURRENCIES[code];
    if (!metadata) {
        fail(ERROR_CODES.CURRENCY_UNKNOWN, `Unsupported ISO currency: ${code}.`, { field: field || "currency", code });
    }
    return metadata;
}

function isSupportedCurrency(value) {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(ISO_CURRENCIES, value.toUpperCase());
}

/**
 * Create explicit currency metadata for a domain contract. `minorUnits` is
 * required and must be a non-negative integer; currency metadata is immutable.
 */
function createCurrency(input) {
    const code = assertCurrencyCode(input.code, "currency.code");
    const name = assertNonEmptyString(input.name, "currency.name", { maxLength: 80 });
    const minorUnits = assertNonNegativeInteger(input.minorUnits, "currency.minorUnits", { max: 18 });
    return deepFreeze({ code, name, minorUnits });
}

module.exports = {
    ISO_CURRENCIES,
    DEFAULT_REPORTING_CURRENCY,
    assertCurrencyCode,
    resolveCurrency,
    isSupportedCurrency,
    createCurrency,
};
