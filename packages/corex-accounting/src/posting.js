"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { assertIdentity } = require("./identity");
const { createJournalCommand } = require("./journal");
const { createPostedJournal, assertPostedJournal } = require("./lifecycle");
const { deriveJournalId, deriveEconomicContentHash } = require("./idempotency");
const {
    createChartOfAccounts,
    assertLineMatchesLedgerAccount,
} = require("./ledgerAccount");
const {
    assertPlainObject,
    normalizeTimestamp,
    deepFreeze,
} = require("./validate");

/**
 * Posting repository port.
 *
 * The pure domain never opens a database connection. A persistence adapter
 * supplies exactly these methods:
 *
 *   findByIdempotencyKey(bookId, key) -> posted journal | null
 *       Look up a previously committed posting within its explicit book scope.
 *
 *   insert(postedJournal) -> { journal, duplicate }
 *       Atomically commit the journal, its lines, idempotency record and outbox.
 *       A replay returns the original persisted journal with duplicate=true.
 *       Conflicting economic content throws IDEMPOTENCY_CONFLICT.
 *
 * The adapter owns the transaction, unique constraint and serialization
 * strategy (A3). This package only defines the deterministic behaviour.
 */

function assertRepository(repository) {
    if (!repository
        || typeof repository.findByIdempotencyKey !== "function"
        || typeof repository.insert !== "function") {
        fail(ERROR_CODES.POSTING_REPOSITORY_INVALID, "A posting repository with findByIdempotencyKey and insert is required.");
    }
    return repository;
}

function assertClock(clock) {
    if (!clock || typeof clock.nowIso !== "function") {
        fail(ERROR_CODES.POSTING_REPOSITORY_INVALID, "A clock with nowIso() is required by the posting service.");
    }
    return clock;
}

function assertStoredJournal(stored, expected) {
    if (!stored || typeof stored !== "object") {
        fail(ERROR_CODES.POSTING_INTEGRITY_VIOLATION, "Posting repository returned no journal.");
    }
    assertPostedJournal(stored);
    if (!stored.book || stored.book.bookId !== expected.book.bookId) {
        fail(ERROR_CODES.POSTING_INTEGRITY_VIOLATION, "Stored journal belongs to a different ledger book.", {
            expected: expected.book.bookId,
            actual: stored.book && stored.book.bookId,
        });
    }
    if (deriveEconomicContentHash(stored) !== deriveEconomicContentHash(expected)) {
        fail(ERROR_CODES.POSTING_INTEGRITY_VIOLATION, "Stored journal economic content does not match the posted command.", {
            bookId: expected.book.bookId,
            idempotencyKey: expected.idempotencyKey,
        });
    }
    return deepFreeze(stored);
}

/**
 * A duplicate key must describe the same economic command. Replaying the same
 * event is idempotent; reusing a key for different lines is a data-integrity
 * conflict, not a silent success.
 */
function assertSameEconomicCommand(existing, incoming) {
    if (deriveEconomicContentHash(existing) !== deriveEconomicContentHash(incoming)) {
        fail(ERROR_CODES.IDEMPOTENCY_CONFLICT, "Idempotency identity was reused for different economic content.", {
            bookId: incoming.book && incoming.book.bookId,
            idempotencyKey: incoming.idempotencyKey,
            sourceSystem: incoming.source && incoming.source.system,
            sourceEventId: incoming.source && incoming.source.eventId,
        });
    }
    return true;
}

function assertJournalAccounts(command, chart) {
    const accounts = createChartOfAccounts(chart);
    if (accounts[0].bookId !== command.book.bookId) {
        fail(ERROR_CODES.ACCOUNT_BOOK_MISMATCH, "Chart of accounts belongs to a different ledger book than the journal.", {
            journalBookId: command.book.bookId,
            chartBookId: accounts[0].bookId,
        });
    }
    const byId = new Map();
    for (const account of accounts) byId.set(account.ledgerAccountId, account);
    for (const line of command.lines) {
        const account = byId.get(line.ledgerAccountId);
        if (!account) {
            fail(ERROR_CODES.ACCOUNT_UNKNOWN, `Journal line targets an unknown ledger account: ${line.ledgerAccountId}.`, {
                ledgerAccountId: line.ledgerAccountId,
            });
        }
        assertLineMatchesLedgerAccount(line, account);
    }
    return byId;
}

function withAssignedLineIds(command, journalId) {
    const lines = command.lines.map((line, index) => ({
        ...line,
        journalLineId: line.journalLineId || `${journalId}.l${index + 1}`,
    }));
    return createJournalCommand({ ...command, lines });
}

/**
 * Create a deterministic posting service over injected ports.
 *
 * The service is stateless: idempotency lives in the repository and time comes
 * from the injected clock. Two services over the same repository therefore
 * behave identically, and replaying an event never creates a second journal.
 */
function createPostingService({ repository, clock, newJournalId } = {}) {
    assertRepository(repository);
    assertClock(clock);
    if (newJournalId !== undefined && typeof newJournalId !== "function") {
        fail(ERROR_CODES.POSTING_REPOSITORY_INVALID, "newJournalId must be a function when supplied.");
    }

    async function findExisting(bookId, idempotencyKey) {
        const existing = await repository.findByIdempotencyKey(bookId, idempotencyKey);
        return existing || null;
    }

    async function resolveDuplicate(existing, command) {
        assertPostedJournal(existing);
        assertSameEconomicCommand(existing, command);
        return deepFreeze({ journal: deepFreeze(existing), duplicate: true });
    }

    async function postJournal(commandInput, options = {}) {
        const command = createJournalCommand(commandInput);
        if (options.expectedBookId !== undefined && options.expectedBookId !== null) {
            const expected = assertIdentity(options.expectedBookId, "ledgerBookId");
            if (command.book.bookId !== expected) {
                fail(ERROR_CODES.BOOK_SCOPE_INVALID, "Journal does not belong to the expected ledger book.", {
                    expectedBookId: expected,
                    actualBookId: command.book.bookId,
                });
            }
        }

        // Replay is checked before chart validation so a duplicate delivery
        // still returns the original outcome even if the chart has since grown.
        const existing = await findExisting(command.book.bookId, command.idempotencyKey);
        if (existing) return resolveDuplicate(existing, command);

        assertJournalAccounts(command, options.chart);

        const journalId = options.journalId === undefined || options.journalId === null
            ? (newJournalId ? newJournalId(command) : deriveJournalId(command.idempotencyKey))
            : assertIdentity(options.journalId, "journalId");
        const stamped = withAssignedLineIds(command, journalId);
        const postedAt = options.postedAt === undefined || options.postedAt === null
            ? normalizeTimestamp(clock.nowIso(), "clock.nowIso")
            : normalizeTimestamp(options.postedAt, "posting.postedAt");
        const journal = createPostedJournal(stamped, { journalId, postedAt });

        let stored;
        try {
            stored = await repository.insert(journal);
        } catch (error) {
            if (error && error.code === ERROR_CODES.IDEMPOTENCY_CONFLICT) {
                const winner = await findExisting(command.book.bookId, command.idempotencyKey);
                if (!winner) throw error;
                return resolveDuplicate(winner, command);
            }
            throw error;
        }

        const outcome = stored && stored.journal ? stored : { journal: stored || journal, duplicate: false };
        return deepFreeze({
            journal: assertStoredJournal(outcome.journal, journal),
            duplicate: outcome.duplicate === true,
        });
    }

    return Object.freeze({
        postJournal,
    });
}

/**
 * Build (but do not post) a REVERSAL command for a posted journal.
 *
 * Every line keeps its account, amount and denomination and flips direction.
 * The original journal is never modified; the caller posts the returned command
 * through the same posting service.
 */
function buildReversalCommand(originalJournal, options = {}) {
    assertPostedJournal(originalJournal);
    assertPlainObject(options, "reversalOptions");

    const source = options.source;
    if (!source || typeof source !== "object") {
        fail(ERROR_CODES.VALIDATION_FAILED, "A reversal requires an explicit source event identity.");
    }

    const lines = originalJournal.lines.map((line) => {
        const reversed = {
            ledgerAccountId: line.ledgerAccountId,
            direction: line.direction === "DEBIT" ? "CREDIT" : "DEBIT",
            amount: line.amount,
            description: `Reversal of ${originalJournal.journalId}`,
        };
        if (line.currency !== null && line.currency !== undefined) reversed.currency = line.currency;
        else reversed.assetId = line.assetId;
        if (line.quantity !== null && line.quantity !== undefined) reversed.quantity = line.quantity;
        if (line.unitPrice !== null && line.unitPrice !== undefined) reversed.unitPrice = line.unitPrice;
        if (line.feeCategory !== null && line.feeCategory !== undefined) reversed.feeCategory = line.feeCategory;
        if (line.taxCategory !== null && line.taxCategory !== undefined) reversed.taxCategory = line.taxCategory;
        return reversed;
    });

    return createJournalCommand({
        book: originalJournal.book,
        eventType: "REVERSAL",
        source: {
            system: source.system,
            eventId: source.eventId,
            connectionId: source.connectionId,
            settingsVersion: source.settingsVersion,
        },
        eventTime: options.eventTime === undefined ? originalJournal.eventTime : options.eventTime,
        receivedAt: options.receivedAt === undefined ? originalJournal.receivedAt : options.receivedAt,
        orderId: originalJournal.orderId,
        executionId: originalJournal.executionId,
        settlementId: originalJournal.settlementId,
        reversalOf: originalJournal.journalId,
        traceId: options.traceId === undefined ? originalJournal.traceId : options.traceId,
        correlationId: options.correlationId === undefined ? originalJournal.correlationId : options.correlationId,
        lines,
    });
}

/**
 * Build (but do not post) an ADJUSTMENT command. Adjustments are the explicit
 * correction path when a reversal is not the correct economic representation.
 */
function buildAdjustmentCommand(input) {
    assertPlainObject(input, "adjustmentCommand");
    return createJournalCommand({ ...input, eventType: "ADJUSTMENT" });
}

/**
 * A fixed clock helper for deterministic tests and adapters that receive time
 * out of band. The package itself never reads the system clock.
 */
function createFixedClock(isoTimestamp) {
    const now = normalizeTimestamp(isoTimestamp, "clock.fixed");
    return Object.freeze({
        nowIso: () => now,
    });
}

module.exports = {
    createPostingService,
    buildReversalCommand,
    buildAdjustmentCommand,
    createFixedClock,
    assertStoredJournal,
    assertSameEconomicCommand,
};
