"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { createJournalCommand } = require("./journal");
const { assertIdentity } = require("./identity");
const { normalizeTimestamp, deepFreeze } = require("./validate");

const JOURNAL_STATUSES = Object.freeze(["DRAFT", "POSTED", "REJECTED"]);

const ALLOWED_TRANSITIONS = deepFreeze({
    DRAFT: ["POSTED", "REJECTED"],
    POSTED: [],
    REJECTED: [],
});

function assertJournalTransition(from, to) {
    if (!JOURNAL_STATUSES.includes(from)) {
        fail(ERROR_CODES.LIFECYCLE_INVALID, `Unknown journal status: ${from}.`, { from, statuses: JOURNAL_STATUSES });
    }
    if (!JOURNAL_STATUSES.includes(to)) {
        fail(ERROR_CODES.LIFECYCLE_INVALID, `Unknown journal status: ${to}.`, { to, statuses: JOURNAL_STATUSES });
    }
    if (!ALLOWED_TRANSITIONS[from].includes(to)) {
        fail(ERROR_CODES.LIFECYCLE_INVALID, `Illegal journal transition ${from} -> ${to}.`, {
            from,
            to,
            allowed: ALLOWED_TRANSITIONS[from],
        });
    }
    return true;
}

function assertJournalEditable(status) {
    if (status !== "DRAFT") {
        fail(ERROR_CODES.LIFECYCLE_INVALID, `A ${status} journal is immutable; create a reversal or adjustment.`, {
            status,
        });
    }
    return true;
}

/**
 * Create an immutable posted journal from a validated command.
 *
 * A posted journal is never edited. Corrections, cancellations and broker busts
 * create a new REVERSAL or ADJUSTMENT journal linked to the original.
 */
function createPostedJournal(command, options = {}) {
    const normalized = createJournalCommand(command);
    const journalId = assertIdentity(options.journalId, "journalId");
    const postedAt = normalizeTimestamp(options.postedAt, "journal.postedAt");

    return deepFreeze({
        ...normalized,
        journalId,
        status: "POSTED",
        postedAt,
    });
}

function assertPostedJournal(journal) {
    if (!journal || typeof journal !== "object") {
        fail(ERROR_CODES.LIFECYCLE_INVALID, "A posted journal is required.");
    }
    if (journal.status !== "POSTED") {
        fail(ERROR_CODES.LIFECYCLE_INVALID, `Journal is not posted (status: ${journal.status}).`, {
            status: journal.status,
        });
    }
    if (!journal.journalId) {
        fail(ERROR_CODES.LIFECYCLE_INVALID, "A posted journal must have a journalId.");
    }
    if (!journal.postedAt) {
        fail(ERROR_CODES.LIFECYCLE_INVALID, "A posted journal must have a postedAt timestamp.");
    }
    return true;
}

module.exports = {
    JOURNAL_STATUSES,
    ALLOWED_TRANSITIONS,
    assertJournalTransition,
    assertJournalEditable,
    createPostedJournal,
    assertPostedJournal,
};
