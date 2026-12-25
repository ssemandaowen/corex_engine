"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { assertNonEmptyString } = require("./validate");

const IDENTITY_FIELDS = Object.freeze({
    userId: { label: "userId", maxLength: 128 },
    tradingAccountId: { label: "tradingAccountId", maxLength: 128 },
    ledgerBookId: { label: "ledgerBookId", maxLength: 128 },
    ledgerAccountId: { label: "ledgerAccountId", maxLength: 128 },
    journalId: { label: "journalId", maxLength: 128 },
    journalLineId: { label: "journalLineId", maxLength: 128 },
    sourceSystem: { label: "sourceSystem", maxLength: 64 },
    sourceEventId: { label: "sourceEventId", maxLength: 200 },
    executionId: { label: "executionId", maxLength: 200 },
    orderId: { label: "orderId", maxLength: 200 },
    settlementId: { label: "settlementId", maxLength: 200 },
    backtestRunId: { label: "backtestRunId", maxLength: 128 },
    idempotencyKey: { label: "idempotencyKey", maxLength: 400 },
});

function assertIdentity(value, field) {
    const definition = IDENTITY_FIELDS[field];
    if (!definition) {
        fail(ERROR_CODES.VALIDATION_FAILED, `Unknown identity field: ${field}.`, { field });
    }
    try {
        const normalized = assertNonEmptyString(value, definition.label, { maxLength: definition.maxLength });
        if (/\s/.test(normalized)) {
            fail(ERROR_CODES.IDENTITY_INVALID, `${definition.label} must not contain whitespace.`, {
                field,
                value: normalized,
            });
        }
        return normalized;
    } catch (error) {
        if (error.code === ERROR_CODES.IDENTITY_INVALID) throw error;
        if (error.code === ERROR_CODES.VALIDATION_FAILED) {
            fail(ERROR_CODES.IDENTITY_INVALID, error.message, { field, value });
        }
        throw error;
    }
}

/**
 * A LIVE/PAPER trading account id is a CoreX identity. We validate only shape
 * here: ownership is established by the accounts layer, never inferred from a
 * symbol or from whichever connection happens to be globally active.
 */
function assertTradingAccountId(value) {
    const accountId = assertIdentity(value, "tradingAccountId");
    if (!/^(cx_(pap|liv)_|acct_)/i.test(accountId)) {
        fail(ERROR_CODES.IDENTITY_INVALID, "tradingAccountId must use a CoreX account identity prefix.", {
            field: "tradingAccountId",
            value: accountId,
        });
    }
    return accountId;
}

/**
 * Enforce that a book, account and owner all describe the same scope. This is
 * the guard against mixing LIVE balances with a PAPER account or another user.
 */
function assertAccountScope({ userId, tradingAccountId, book } = {}) {
    const owner = assertIdentity(userId, "userId");
    const account = assertTradingAccountId(tradingAccountId);
    if (!book || typeof book !== "object") {
        fail(ERROR_CODES.BOOK_SCOPE_INVALID, "A ledger book is required to establish account scope.");
    }
    if (book.userId !== owner) {
        fail(ERROR_CODES.BOOK_SCOPE_INVALID, "Ledger book owner does not match the requested user.", {
            expected: owner,
            actual: book.userId,
        });
    }
    if (book.tradingAccountId !== account) {
        fail(ERROR_CODES.BOOK_SCOPE_INVALID, "Ledger book account does not match the requested trading account.", {
            expected: account,
            actual: book.tradingAccountId,
        });
    }
    return true;
}

module.exports = {
    IDENTITY_FIELDS,
    assertIdentity,
    assertTradingAccountId,
    assertAccountScope,
};
