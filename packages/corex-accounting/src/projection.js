"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { Decimal } = require("./decimal");
const { assertIdentity } = require("./identity");
const { assertBalancedJournal } = require("./journal");
const { assertPostedJournal } = require("./lifecycle");
const { createChartOfAccounts, assertLineMatchesLedgerAccount } = require("./ledgerAccount");
const { deepFreeze } = require("./validate");

const PROJECTION_SCHEMA_VERSION = 1;

function zero() {
    return new Decimal(0);
}

function canonical(value) {
    return value.toFixed();
}

/**
 * Build a balance projection from immutable posted journals.
 *
 * The projection is derived state: it never mutates journals and can be
 * rebuilt at any time. Every posted journal is re-balanced per denomination and
 * every line is checked against the account it names, so a corrupt or partial
 * write cannot silently become a balance.
 *
 * Unlike denominations are never summed together. Each ledger account reports
 * its own debit/credit totals and natural balance, and book-level denomination
 * totals are reported separately.
 */
function projectBalances({ bookId, chart, journals } = {}) {
    const expectedBookId = assertIdentity(bookId, "ledgerBookId");
    const accounts = createChartOfAccounts(chart);
    if (accounts[0].bookId !== expectedBookId) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Chart of accounts belongs to a different ledger book.", {
            expectedBookId,
            actualBookId: accounts[0].bookId,
        });
    }
    if (!Array.isArray(journals)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "journals must be an array.");
    }

    const accountsById = new Map();
    const totals = new Map();
    for (const account of accounts) {
        accountsById.set(account.ledgerAccountId, account);
        totals.set(account.ledgerAccountId, { debit: zero(), credit: zero(), lineCount: 0 });
    }
    const denominations = new Map();
    let journalCount = 0;
    let lineCount = 0;

    for (const journal of journals) {
        if (journal && (journal.status === "DRAFT" || journal.status === "REJECTED")) continue;
        assertPostedJournal(journal);
        if (!journal.book || journal.book.bookId !== expectedBookId) {
            fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Journal belongs to a different ledger book than the projection.", {
                expectedBookId,
                actualBookId: journal.book && journal.book.bookId,
                journalId: journal.journalId,
            });
        }
        assertBalancedJournal(journal.lines);

        for (const line of journal.lines) {
            const account = accountsById.get(line.ledgerAccountId);
            if (!account) {
                fail(ERROR_CODES.ACCOUNT_UNKNOWN, `Projection cannot resolve ledger account: ${line.ledgerAccountId}.`, {
                    ledgerAccountId: line.ledgerAccountId,
                    journalId: journal.journalId,
                });
            }
            assertLineMatchesLedgerAccount(line, account);

            const entry = totals.get(line.ledgerAccountId);
            const amount = new Decimal(line.amount);
            if (line.direction === "DEBIT") entry.debit = entry.debit.plus(amount);
            else entry.credit = entry.credit.plus(amount);
            entry.lineCount += 1;

            const key = line.denominationKey || account.denominationKey;
            const denomination = denominations.get(key) || {
                denominationKey: key,
                currency: account.currency,
                assetId: account.assetId,
                debit: zero(),
                credit: zero(),
            };
            if (line.direction === "DEBIT") denomination.debit = denomination.debit.plus(amount);
            else denomination.credit = denomination.credit.plus(amount);
            denominations.set(key, denomination);
            lineCount += 1;
        }
        journalCount += 1;
    }

    const accountRows = accounts.map((account) => {
        const entry = totals.get(account.ledgerAccountId);
        const net = entry.debit.minus(entry.credit);
        const naturalBalance = account.normalSide === "DEBIT" ? net : net.negated();
        return {
            ledgerAccountId: account.ledgerAccountId,
            type: account.type,
            category: account.category,
            name: account.name,
            currency: account.currency,
            assetId: account.assetId,
            denominationKey: account.denominationKey,
            instrumentId: account.instrumentId,
            normalSide: account.normalSide,
            debitTotal: canonical(entry.debit),
            creditTotal: canonical(entry.credit),
            netBalance: canonical(net),
            naturalBalance: canonical(naturalBalance),
            lineCount: entry.lineCount,
        };
    });

    const denominationRows = Array.from(denominations.values()).map((entry) => {
        if (!entry.debit.equals(entry.credit)) {
            fail(ERROR_CODES.JOURNAL_UNBALANCED, `Projection is unbalanced for ${entry.denominationKey}.`, {
                denomination: entry.denominationKey,
                debit: canonical(entry.debit),
                credit: canonical(entry.credit),
            });
        }
        return {
            denominationKey: entry.denominationKey,
            currency: entry.currency,
            assetId: entry.assetId,
            debitTotal: canonical(entry.debit),
            creditTotal: canonical(entry.credit),
        };
    });

    return deepFreeze({
        schemaVersion: PROJECTION_SCHEMA_VERSION,
        bookId: expectedBookId,
        journalCount,
        lineCount,
        accounts: accountRows,
        denominations: denominationRows,
    });
}

/**
 * Apply one newly posted journal to an existing projection.
 *
 * The caller serializes updates with the ledger-book transaction/lock and
 * calls this only for a newly inserted journal. This is O(accounts + lines),
 * avoiding a complete journal replay for every execution.
 */
function applyJournalToProjection({ projection = null, bookId, chart, journal } = {}) {
    const expectedBookId = assertIdentity(bookId, "ledgerBookId");
    const accounts = createChartOfAccounts(chart);
    if (!accounts.length || accounts[0].bookId !== expectedBookId) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Chart of accounts belongs to a different ledger book.", {
            expectedBookId,
            actualBookId: accounts[0] && accounts[0].bookId,
        });
    }
    if (!projection) {
        return projectBalances({ bookId: expectedBookId, chart: accounts, journals: [journal] });
    }
    if (projection.bookId !== expectedBookId) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Projection belongs to a different ledger book.", {
            expectedBookId,
            actualBookId: projection.bookId,
        });
    }

    assertPostedJournal(journal);
    if (!journal.book || journal.book.bookId !== expectedBookId) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Journal belongs to a different ledger book than the projection.", {
            expectedBookId,
            actualBookId: journal.book && journal.book.bookId,
            journalId: journal.journalId,
        });
    }
    assertBalancedJournal(journal.lines);

    const accountsById = new Map(accounts.map((account) => [account.ledgerAccountId, account]));
    const priorAccounts = new Map((projection.accounts || []).map((account) => [account.ledgerAccountId, account]));
    const totals = new Map();
    for (const account of accounts) {
        const prior = priorAccounts.get(account.ledgerAccountId);
        totals.set(account.ledgerAccountId, {
            debit: new Decimal(prior?.debitTotal || "0"),
            credit: new Decimal(prior?.creditTotal || "0"),
            lineCount: Number(prior?.lineCount || 0),
        });
    }

    const denominations = new Map((projection.denominations || []).map((row) => [row.denominationKey, {
        denominationKey: row.denominationKey,
        currency: row.currency || null,
        assetId: row.assetId || null,
        debit: new Decimal(row.debitTotal || "0"),
        credit: new Decimal(row.creditTotal || "0"),
    }]));

    for (const line of journal.lines) {
        const account = accountsById.get(line.ledgerAccountId);
        if (!account) {
            fail(ERROR_CODES.ACCOUNT_UNKNOWN, `Projection cannot resolve ledger account: ${line.ledgerAccountId}.`, {
                ledgerAccountId: line.ledgerAccountId,
                journalId: journal.journalId,
            });
        }
        assertLineMatchesLedgerAccount(line, account);
        const entry = totals.get(line.ledgerAccountId);
        const amount = new Decimal(line.amount);
        if (line.direction === "DEBIT") entry.debit = entry.debit.plus(amount);
        else entry.credit = entry.credit.plus(amount);
        entry.lineCount += 1;

        const key = line.denominationKey || account.denominationKey;
        const denomination = denominations.get(key) || {
            denominationKey: key,
            currency: account.currency || null,
            assetId: account.assetId || null,
            debit: zero(),
            credit: zero(),
        };
        if (line.direction === "DEBIT") denomination.debit = denomination.debit.plus(amount);
        else denomination.credit = denomination.credit.plus(amount);
        denominations.set(key, denomination);
    }

    const accountRows = accounts.map((account) => {
        const entry = totals.get(account.ledgerAccountId);
        const net = entry.debit.minus(entry.credit);
        const naturalBalance = account.normalSide === "DEBIT" ? net : net.negated();
        return {
            ledgerAccountId: account.ledgerAccountId,
            type: account.type,
            category: account.category,
            name: account.name,
            currency: account.currency,
            assetId: account.assetId,
            denominationKey: account.denominationKey,
            instrumentId: account.instrumentId,
            normalSide: account.normalSide,
            debitTotal: canonical(entry.debit),
            creditTotal: canonical(entry.credit),
            netBalance: canonical(net),
            naturalBalance: canonical(naturalBalance),
            lineCount: entry.lineCount,
        };
    });

    const denominationRows = Array.from(denominations.values()).map((entry) => {
        if (!entry.debit.equals(entry.credit)) {
            fail(ERROR_CODES.JOURNAL_UNBALANCED, `Projection is unbalanced for ${entry.denominationKey}.`, {
                denomination: entry.denominationKey,
                debit: canonical(entry.debit),
                credit: canonical(entry.credit),
            });
        }
        return {
            denominationKey: entry.denominationKey,
            currency: entry.currency,
            assetId: entry.assetId,
            debitTotal: canonical(entry.debit),
            creditTotal: canonical(entry.credit),
        };
    });

    return deepFreeze({
        schemaVersion: PROJECTION_SCHEMA_VERSION,
        bookId: expectedBookId,
        journalCount: Number(projection.journalCount || 0) + 1,
        lineCount: Number(projection.lineCount || 0) + journal.lines.length,
        accounts: accountRows,
        denominations: denominationRows,
    });
}

/**
 * Assert two projections are identical. Used by rebuild/recovery checks: a
 * projection restored from the journal must match the live projection exactly.
 */
function assertProjectionEqual(left, right) {
    const stable = (projection) => JSON.stringify({
        bookId: projection.bookId,
        accounts: projection.accounts,
        denominations: projection.denominations,
    });
    if (stable(left) !== stable(right)) {
        fail(ERROR_CODES.POSTING_INTEGRITY_VIOLATION, "Balance projections do not match.");
    }
    return true;
}

function findAccountBalance(projection, ledgerAccountId) {
    if (!projection || !Array.isArray(projection.accounts)) {
        fail(ERROR_CODES.VALIDATION_FAILED, "A balance projection is required.");
    }
    const accountId = assertIdentity(ledgerAccountId, "ledgerAccountId");
    return projection.accounts.find((row) => row.ledgerAccountId === accountId) || null;
}

module.exports = {
    PROJECTION_SCHEMA_VERSION,
    projectBalances,
    applyJournalToProjection,
    assertProjectionEqual,
    findAccountBalance,
};
