"use strict";

const { ERROR_CODES, accountingError } = require("../../../../packages/corex-accounting");

const PERSISTENCE_ERROR_CODES = Object.freeze({
    BOOK_NOT_FOUND: "ACCOUNTING_BOOK_NOT_FOUND",
    ACCOUNT_NOT_FOUND: "ACCOUNTING_ACCOUNT_NOT_FOUND",
    DENOMINATION_MISMATCH: "ACCOUNTING_ACCOUNT_DENOMINATION_MISMATCH",
    FOREIGN_KEY: "ACCOUNTING_PERSISTENCE_FOREIGN_KEY_VIOLATION",
    CHECK: "ACCOUNTING_PERSISTENCE_CHECK_VIOLATION",
    CONNECTION: "ACCOUNTING_PERSISTENCE_CONNECTION_FAILURE",
    TRANSACTION: "ACCOUNTING_PERSISTENCE_TRANSACTION_FAILURE",
    DATA_INVALID: "ACCOUNTING_PERSISTENCE_DATA_INVALID",
});

class AccountingPersistenceError extends Error {
    constructor(code, message, details, cause) {
        super(message);
        this.name = "AccountingPersistenceError";
        this.code = code;
        this.details = details || null;
        if (cause) this.cause = cause;
    }
}

function isRetryableConnectionError(error) {
    const code = error && error.code;
    return (typeof code === "string" && (code.startsWith("08") || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "57P01", "57P02", "57P03"].includes(code)));
}

function translatePersistenceError(error) {
    if (!error || typeof error !== "object") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.TRANSACTION, "Accounting persistence failed.");
    }
    if (error.code === ERROR_CODES.IDEMPOTENCY_CONFLICT) return error;
    if (error.code === "23503") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.FOREIGN_KEY, "Accounting record references a missing or differently scoped record.", {
            constraint: error.constraint || null,
        }, error);
    }
    if (error.code === "23514" || error.code === "22003" || error.code === "22001") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.CHECK, "Accounting record violates a persistence constraint.", {
            constraint: error.constraint || null,
        }, error);
    }
    if (isRetryableConnectionError(error)) {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.CONNECTION, "Accounting database connection failed.", {
            databaseCode: error.code,
        }, error);
    }
    return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.TRANSACTION, "Accounting transaction failed.", {
        databaseCode: error.code || null,
        constraint: error.constraint || null,
    }, error);
}

function idempotencyConflict(message, details) {
    return accountingError(ERROR_CODES.IDEMPOTENCY_CONFLICT, message, details);
}

module.exports = {
    PERSISTENCE_ERROR_CODES,
    AccountingPersistenceError,
    translatePersistenceError,
    idempotencyConflict,
};
