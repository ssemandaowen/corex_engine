"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { resolveCurrency, DEFAULT_REPORTING_CURRENCY } = require("./currency");
const { assertIdentity, assertTradingAccountId } = require("./identity");
const { assertNonEmptyString, assertEnum, deepFreeze } = require("./validate");

const ACCOUNTING_MODES = Object.freeze(["LIVE", "PAPER", "BACKTEST"]);

function normalizeMode(value) {
    const mode = assertNonEmptyString(value, "book.mode", { maxLength: 16 }).toUpperCase();
    if (!ACCOUNTING_MODES.includes(mode)) {
        fail(ERROR_CODES.MODE_INVALID, `Unsupported accounting mode: ${mode}.`, {
            field: "book.mode",
            value,
            allowed: ACCOUNTING_MODES,
        });
    }
    return mode;
}

/**
 * Create an isolated ledger-book identity.
 *
 * Every book belongs to exactly one mode. LIVE and PAPER books are scoped to a
 * trading account; a BACKTEST book is scoped to one run and has no trading
 * account, so a simulation can never post into a live or paper book.
 */
function createLedgerBook(input) {
    if (!input || typeof input !== "object") {
        fail(ERROR_CODES.BOOK_SCOPE_INVALID, "A ledger book definition is required.");
    }
    const bookId = assertIdentity(input.bookId, "ledgerBookId");
    const userId = assertIdentity(input.userId, "userId");
    const mode = normalizeMode(input.mode);

    const reportingCurrency = resolveCurrency(
        input.reportingCurrency === undefined || input.reportingCurrency === null
            ? DEFAULT_REPORTING_CURRENCY
            : input.reportingCurrency,
        "book.reportingCurrency"
    ).code;
    const functionalCurrency = resolveCurrency(
        input.functionalCurrency === undefined || input.functionalCurrency === null
            ? reportingCurrency
            : input.functionalCurrency,
        "book.functionalCurrency"
    ).code;

    let tradingAccountId = null;
    let backtestRunId = null;

    if (mode === "BACKTEST") {
        if (input.tradingAccountId !== undefined && input.tradingAccountId !== null) {
            fail(ERROR_CODES.BOOK_SCOPE_INVALID, "A BACKTEST book must not be attached to a trading account.", {
                tradingAccountId: input.tradingAccountId,
            });
        }
        backtestRunId = assertIdentity(input.backtestRunId, "backtestRunId");
    } else {
        tradingAccountId = assertTradingAccountId(input.tradingAccountId);
        if (input.backtestRunId !== undefined && input.backtestRunId !== null) {
            fail(ERROR_CODES.BOOK_SCOPE_INVALID, "Only a BACKTEST book may declare a backtest run id.", {
                backtestRunId: input.backtestRunId,
            });
        }
    }

    const book = {
        bookId,
        userId,
        tradingAccountId,
        mode,
        reportingCurrency,
        functionalCurrency,
        backtestRunId,
    };
    return deepFreeze(book);
}

function assertBook(book) {
    return createLedgerBook(book || {});
}

function isBacktestBook(book) {
    return Boolean(book) && book.mode === "BACKTEST";
}

module.exports = {
    ACCOUNTING_MODES,
    createLedgerBook,
    assertBook,
    isBacktestBook,
};
