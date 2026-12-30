"use strict";

/**
 * Typed accounting-domain errors.
 *
 * The code is part of the public contract: callers and API adapters may map a
 * code to an HTTP status without parsing the human-readable message.
 */
const ERROR_CODES = Object.freeze({
    VALIDATION_FAILED: "ACCOUNTING_VALIDATION_FAILED",
    DECIMAL_INVALID: "ACCOUNTING_DECIMAL_INVALID",
    PRECISION_EXCEEDED: "ACCOUNTING_PRECISION_EXCEEDED",
    CURRENCY_UNKNOWN: "ACCOUNTING_CURRENCY_UNKNOWN",
    DENOMINATION_REQUIRED: "ACCOUNTING_DENOMINATION_REQUIRED",
    DENOMINATION_AMBIGUOUS: "ACCOUNTING_DENOMINATION_AMBIGUOUS",
    INSTRUMENT_INVALID: "ACCOUNTING_INSTRUMENT_INVALID",
    BOOK_SCOPE_INVALID: "ACCOUNTING_BOOK_SCOPE_INVALID",
    MODE_INVALID: "ACCOUNTING_MODE_INVALID",
    JOURNAL_TOO_FEW_LINES: "ACCOUNTING_JOURNAL_TOO_FEW_LINES",
    JOURNAL_UNBALANCED: "ACCOUNTING_JOURNAL_UNBALANCED",
    AMOUNT_NOT_POSITIVE: "ACCOUNTING_AMOUNT_NOT_POSITIVE",
    DIRECTION_INVALID: "ACCOUNTING_DIRECTION_INVALID",
    EVENT_TYPE_INVALID: "ACCOUNTING_EVENT_TYPE_INVALID",
    IDENTITY_INVALID: "ACCOUNTING_IDENTITY_INVALID",
    IDEMPOTENCY_REQUIRED: "ACCOUNTING_IDEMPOTENCY_REQUIRED",
    LIFECYCLE_INVALID: "ACCOUNTING_LIFECYCLE_INVALID",
    REVERSAL_REFERENCE_REQUIRED: "ACCOUNTING_REVERSAL_REFERENCE_REQUIRED",
    TIMESTAMP_INVALID: "ACCOUNTING_TIMESTAMP_INVALID",
    LEDGER_ACCOUNT_INVALID: "ACCOUNTING_LEDGER_ACCOUNT_INVALID",
    CHART_INVALID: "ACCOUNTING_CHART_INVALID",
    ACCOUNT_UNKNOWN: "ACCOUNTING_ACCOUNT_UNKNOWN",
    ACCOUNT_BOOK_MISMATCH: "ACCOUNTING_ACCOUNT_BOOK_MISMATCH",
    ACCOUNT_DENOMINATION_MISMATCH: "ACCOUNTING_ACCOUNT_DENOMINATION_MISMATCH",
    POSTING_REPOSITORY_INVALID: "ACCOUNTING_POSTING_REPOSITORY_INVALID",
    IDEMPOTENCY_CONFLICT: "ACCOUNTING_IDEMPOTENCY_CONFLICT",
    POSTING_INTEGRITY_VIOLATION: "ACCOUNTING_POSTING_INTEGRITY_VIOLATION",
    LOT_INVALID: "ACCOUNTING_LOT_INVALID",
    VALUATION_INVALID: "ACCOUNTING_VALUATION_INVALID",
    SETTLEMENT_INVALID: "ACCOUNTING_SETTLEMENT_INVALID",
});

class AccountingError extends Error {
    constructor(code, message, details) {
        super(message);
        this.name = "AccountingError";
        this.code = code;
        this.details = details || null;
        if (Error.captureStackTrace) Error.captureStackTrace(this, AccountingError);
    }

    toJSON() {
        return { name: this.name, code: this.code, message: this.message, details: this.details };
    }
}

function accountingError(code, message, details) {
    if (!Object.values(ERROR_CODES).includes(code)) {
        throw new Error(`Unknown accounting error code: ${code}`);
    }
    return new AccountingError(code, message, details);
}

function fail(code, message, details) {
    throw accountingError(code, message, details);
}

module.exports = {
    ERROR_CODES,
    AccountingError,
    accountingError,
    fail,
};
