"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { resolveCurrency } = require("./currency");
const { assertIdentity } = require("./identity");
const {
    assertPlainObject,
    assertNonEmptyString,
    assertOptionalString,
    deepFreeze,
} = require("./validate");

const LEDGER_ACCOUNT_TYPES = Object.freeze(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]);

/**
 * Categories describe what an account represents economically. They are not a
 * second ledger: they classify accounts inside the one chart of accounts and
 * let projections group cash, inventory, fees, settlement and equity views.
 */
const LEDGER_ACCOUNT_CATEGORIES = Object.freeze([
    "CASH",
    "INVENTORY",
    "CLEARING",
    "RECEIVABLE",
    "PAYABLE",
    "FEES",
    "TAX",
    "FUNDING",
    "DIVIDEND",
    "REALIZED_PNL",
    "UNREALIZED_PNL",
    "EQUITY",
    "SUSPENSE",
]);

const NORMAL_SIDE_BY_TYPE = Object.freeze({
    ASSET: "DEBIT",
    EXPENSE: "DEBIT",
    LIABILITY: "CREDIT",
    EQUITY: "CREDIT",
    INCOME: "CREDIT",
});

function normalizeType(value) {
    const type = assertNonEmptyString(value, "ledgerAccount.type", { maxLength: 16 }).toUpperCase();
    if (!LEDGER_ACCOUNT_TYPES.includes(type)) {
        fail(ERROR_CODES.LEDGER_ACCOUNT_INVALID, `Unsupported ledger account type: ${type}.`, {
            field: "ledgerAccount.type",
            value,
            allowed: LEDGER_ACCOUNT_TYPES,
        });
    }
    return type;
}

function normalizeCategory(value) {
    const category = assertNonEmptyString(value, "ledgerAccount.category", { maxLength: 32 }).toUpperCase();
    if (!LEDGER_ACCOUNT_CATEGORIES.includes(category)) {
        fail(ERROR_CODES.LEDGER_ACCOUNT_INVALID, `Unsupported ledger account category: ${category}.`, {
            field: "ledgerAccount.category",
            value,
            allowed: LEDGER_ACCOUNT_CATEGORIES,
        });
    }
    return category;
}

/**
 * A ledger account is denominated by exactly one currency or asset id. Mixing
 * denominations is never allowed, because balances and journals are always
 * balanced per denomination.
 */
function normalizeDenomination(input) {
    const hasCurrency = input.currency !== undefined && input.currency !== null;
    const hasAsset = input.assetId !== undefined && input.assetId !== null;
    if (hasCurrency && hasAsset) {
        fail(ERROR_CODES.DENOMINATION_AMBIGUOUS, "ledgerAccount declares both currency and assetId.", {
            ledgerAccountId: input.ledgerAccountId,
        });
    }
    if (!hasCurrency && !hasAsset) {
        fail(ERROR_CODES.DENOMINATION_REQUIRED, "ledgerAccount must declare currency or assetId.", {
            ledgerAccountId: input.ledgerAccountId,
        });
    }
    if (hasCurrency) {
        const currency = resolveCurrency(input.currency, "ledgerAccount.currency").code;
        return {
            currency,
            assetId: null,
            denominationKey: `CURRENCY:${currency}`,
        };
    }
    const assetId = assertNonEmptyString(input.assetId, "ledgerAccount.assetId", { maxLength: 128 });
    return { currency: null, assetId, denominationKey: `ASSET:${assetId}` };
}

/**
 * Create an immutable ledger-account contract.
 *
 * `instrumentId` is required for inventory accounts because a position is
 * always a position in one explicit instrument, never in a bare symbol.
 */
function createLedgerAccount(input) {
    assertPlainObject(input, "ledgerAccount");
    const ledgerAccountId = assertIdentity(input.ledgerAccountId, "ledgerAccountId");
    const bookId = assertIdentity(input.bookId, "ledgerBookId");
    const type = normalizeType(input.type);
    const category = normalizeCategory(input.category);
    const denomination = normalizeDenomination(input);

    const instrumentId = assertOptionalString(input.instrumentId, "ledgerAccount.instrumentId", { maxLength: 128 });
    if (category === "INVENTORY" && !instrumentId) {
        fail(ERROR_CODES.LEDGER_ACCOUNT_INVALID, "An INVENTORY ledger account must declare instrumentId.", {
            ledgerAccountId,
        });
    }
    if (category !== "INVENTORY" && instrumentId) {
        fail(ERROR_CODES.LEDGER_ACCOUNT_INVALID, "Only an INVENTORY ledger account may declare instrumentId.", {
            ledgerAccountId,
            category,
        });
    }

    const name = input.name === undefined || input.name === null
        ? ledgerAccountId
        : assertNonEmptyString(input.name, "ledgerAccount.name", { maxLength: 120 });

    return deepFreeze({
        ledgerAccountId,
        bookId,
        type,
        category,
        name,
        currency: denomination.currency,
        assetId: denomination.assetId,
        denominationKey: denomination.denominationKey,
        instrumentId,
        normalSide: NORMAL_SIDE_BY_TYPE[type],
    });
}

function assertLedgerAccount(account) {
    return createLedgerAccount(account || {});
}

/**
 * Validate a chart of accounts. Every account must belong to the same book and
 * ids must be unique; a chart never spans books.
 */
function createChartOfAccounts(accounts) {
    if (!Array.isArray(accounts) || accounts.length === 0) {
        fail(ERROR_CODES.CHART_INVALID, "A chart of accounts must contain at least one account.");
    }
    const byId = new Map();
    let bookId = null;
    const normalized = accounts.map((entry) => {
        const account = createLedgerAccount(entry);
        if (byId.has(account.ledgerAccountId)) {
            fail(ERROR_CODES.CHART_INVALID, `Duplicate ledger account id: ${account.ledgerAccountId}.`, {
                ledgerAccountId: account.ledgerAccountId,
            });
        }
        if (bookId === null) bookId = account.bookId;
        else if (bookId !== account.bookId) {
            fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "A chart of accounts must belong to one ledger book.", {
                expectedBookId: bookId,
                actualBookId: account.bookId,
                ledgerAccountId: account.ledgerAccountId,
            });
        }
        byId.set(account.ledgerAccountId, account);
        return account;
    });
    return deepFreeze(normalized);
}

function indexChartOfAccounts(chart) {
    const normalized = createChartOfAccounts(chart);
    const byId = new Map();
    for (const account of normalized) byId.set(account.ledgerAccountId, account);
    return byId;
}

function assertChartForBook(chart, bookId) {
    const normalized = createChartOfAccounts(chart);
    const expected = assertIdentity(bookId, "ledgerBookId");
    if (normalized[0].bookId !== expected) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Chart of accounts belongs to a different ledger book.", {
            expectedBookId: expected,
            actualBookId: normalized[0].bookId,
        });
    }
    return normalized;
}

/**
 * A journal line may only target the account it names, with the exact
 * denomination that account declares.
 */
function assertLineMatchesLedgerAccount(line, account) {
    if (!line || line.ledgerAccountId !== account.ledgerAccountId) {
        fail(ERROR_CODES.ACCOUNT_UNKNOWN, "Journal line targets an unknown ledger account.", {
            ledgerAccountId: line && line.ledgerAccountId,
        });
    }
    if (line.currency !== account.currency || line.assetId !== account.assetId) {
        fail(ERROR_CODES.ACCOUNT_DENOMINATION_MISMATCH, "Journal line denomination does not match its ledger account.", {
            ledgerAccountId: account.ledgerAccountId,
            accountCurrency: account.currency,
            accountAssetId: account.assetId,
            lineCurrency: line.currency,
            lineAssetId: line.assetId,
        });
    }
    return true;
}

module.exports = {
    LEDGER_ACCOUNT_TYPES,
    LEDGER_ACCOUNT_CATEGORIES,
    NORMAL_SIDE_BY_TYPE,
    createLedgerAccount,
    assertLedgerAccount,
    createChartOfAccounts,
    indexChartOfAccounts,
    assertChartForBook,
    assertLineMatchesLedgerAccount,
};
