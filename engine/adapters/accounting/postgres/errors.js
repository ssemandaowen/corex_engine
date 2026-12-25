"use strict";

const { ERROR_CODES, accountingError } = require("../../../../packages/corex-accounting");

const PERSISTENCE_ERROR_CODES = Object.freeze({
    BOOK_NOT_FOUND: "ACCOUNTING_BOOK_NOT_FOUND",
    BOOK_SCOPE_MISMATCH: "ACCOUNTING_BOOK_SCOPE_MISMATCH",
    ACCOUNT_NOT_FOUND: "ACCOUNTING_ACCOUNT_NOT_FOUND",
    ACCOUNT_BOOK_MISMATCH: "ACCOUNTING_ACCOUNT_BOOK_MISMATCH",
    DENOMINATION_MISMATCH: "ACCOUNTING_ACCOUNT_DENOMINATION_MISMATCH",
    DUPLICATE_IDEMPOTENCY_KEY: "ACCOUNTING_DUPLICATE_IDEMPOTENCY_KEY",
    DUPLICATE_SOURCE_EVENT: "ACCOUNTING_DUPLICATE_SOURCE_EVENT",
    FOREIGN_KEY: "ACCOUNTING_PERSISTENCE_FOREIGN_KEY_VIOLATION",
    CHECK: "ACCOUNTING_PERSISTENCE_CHECK_VIOLATION",
    CONFLICT: "ACCOUNTING_PERSISTENCE_CONFLICT",
    CONNECTION: "ACCOUNTING_PERSISTENCE_CONNECTION_FAILURE",
    SERIALIZATION: "ACCOUNTING_PERSISTENCE_SERIALIZATION_FAILURE",
    DEADLOCK: "ACCOUNTING_PERSISTENCE_DEADLOCK",
    IMMUTABLE: "ACCOUNTING_PERSISTENCE_IMMUTABLE",
    TRANSACTION: "ACCOUNTING_PERSISTENCE_TRANSACTION_FAILURE",
    DATA_INVALID: "ACCOUNTING_PERSISTENCE_DATA_INVALID",
});

const DUPLICATE_CONSTRAINTS = Object.freeze({
    accounting_journals_book_key_uq: "IDEMPOTENCY_KEY",
    accounting_journals_book_identity_uq: "JOURNAL_ID",
    accounting_idempotency_book_key_pk: "IDEMPOTENCY_KEY",
    accounting_idempotency_journal_uq: "JOURNAL_ID",
});

const SOURCE_EVENT_CONSTRAINTS = Object.freeze([
    "accounting_journals_source_event_uq",
    "accounting_journals_idempotency_identity_uq",
    "accounting_idempotency_source_uq",
]);

const BOOK_FOREIGN_KEYS = Object.freeze([
    "accounting_journals_ledger_book_id_fkey",
    "accounting_journals_book_mode_fk",
    "accounting_journals_book_account_mode_fk",
    "ledger_accounts_ledger_book_id_fkey",
    "accounting_outbox_journal_fk",
    "accounting_idempotency_journal_identity_fk",
]);

const ACCOUNT_FOREIGN_KEYS = Object.freeze([
    "accounting_journal_lines_book_account_fk",
    "ledger_books_trading_account_fk",
]);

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

function isRetryableTransactionError(error) {
    return Boolean(error && (error.code === "40001" || error.code === "40P01"));
}

function duplicateClassification(constraint) {
    if (!constraint) return PERSISTENCE_ERROR_CODES.CONFLICT;
    if (SOURCE_EVENT_CONSTRAINTS.includes(constraint)) {
        return PERSISTENCE_ERROR_CODES.DUPLICATE_SOURCE_EVENT;
    }
    if (DUPLICATE_CONSTRAINTS[constraint] === "IDEMPOTENCY_KEY") {
        return PERSISTENCE_ERROR_CODES.DUPLICATE_IDEMPOTENCY_KEY;
    }
    if (DUPLICATE_CONSTRAINTS[constraint] === "JOURNAL_ID") {
        return PERSISTENCE_ERROR_CODES.CONFLICT;
    }
    return PERSISTENCE_ERROR_CODES.CONFLICT;
}

function foreignKeyClassification(constraint) {
    if (constraint && ACCOUNT_FOREIGN_KEYS.includes(constraint)) {
        return PERSISTENCE_ERROR_CODES.ACCOUNT_NOT_FOUND;
    }
    if (constraint && BOOK_FOREIGN_KEYS.includes(constraint)) {
        return PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND;
    }
    return PERSISTENCE_ERROR_CODES.FOREIGN_KEY;
}

function translatePersistenceError(error) {
    if (error instanceof AccountingPersistenceError) return error;
    if (!error || typeof error !== "object") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.TRANSACTION, "Accounting persistence failed.");
    }
    if (error.code === ERROR_CODES.IDEMPOTENCY_CONFLICT) return error;

    if (error.code === "23505") {
        return new AccountingPersistenceError(duplicateClassification(error.constraint), "Accounting record already exists.", {
            constraint: error.constraint || null,
            databaseCode: error.code,
        }, error);
    }
    if (error.code === "23503") {
        return new AccountingPersistenceError(foreignKeyClassification(error.constraint),
            "Accounting record references a missing or differently scoped record.", {
                constraint: error.constraint || null,
                databaseCode: error.code,
            }, error);
    }
    if (error.code === "23514" || error.code === "22003" || error.code === "22001") {
        const code = error.constraint === "ledger_books_account_scope_check"
            ? PERSISTENCE_ERROR_CODES.BOOK_SCOPE_MISMATCH
            : (error.constraint === "accounting_journal_lines_denomination_check"
                ? PERSISTENCE_ERROR_CODES.DENOMINATION_MISMATCH
                : PERSISTENCE_ERROR_CODES.CHECK);
        return new AccountingPersistenceError(code, "Accounting record violates a persistence constraint.", {
            constraint: error.constraint || null,
            databaseCode: error.code,
        }, error);
    }
    if (error.code === "40001") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.SERIALIZATION,
            "Accounting transaction could not be serialized.", { databaseCode: error.code }, error);
    }
    if (error.code === "40P01") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DEADLOCK,
            "Accounting transaction deadlocked.", { databaseCode: error.code }, error);
    }
    if (error.code === "55000") {
        return new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.IMMUTABLE,
            "Posted accounting history is immutable.", {
                constraint: error.constraint || null,
                databaseCode: error.code,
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
    isRetryableTransactionError,
    translatePersistenceError,
    idempotencyConflict,
};
