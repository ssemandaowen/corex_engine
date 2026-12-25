"use strict";

const { ERROR_CODES, accountingError } = require("../../index");

/**
 * Test double for the posting repository port. It implements the same
 * duplicate-key contract an A3 PostgreSQL adapter must enforce.
 */
class InMemoryPostingRepository {
    constructor() {
        this._byKey = new Map();
        this._byId = new Map();
        this.insertCount = 0;
    }

    _key(bookId, idempotencyKey) {
        return JSON.stringify([bookId, idempotencyKey]);
    }

    async findByIdempotencyKey(bookId, idempotencyKey) {
        return this._byKey.get(this._key(bookId, idempotencyKey)) || null;
    }

    async insert(journal) {
        const key = this._key(journal.book.bookId, journal.idempotencyKey);
        if (this._byKey.has(key)) {
            throw accountingError(ERROR_CODES.IDEMPOTENCY_CONFLICT, "Duplicate idempotency key.", {
                bookId: journal.book.bookId,
                idempotencyKey: journal.idempotencyKey,
            });
        }
        const journalIdentity = JSON.stringify([journal.book.bookId, journal.journalId]);
        if (this._byId.has(journalIdentity)) {
            throw accountingError(ERROR_CODES.IDEMPOTENCY_CONFLICT, "Duplicate journal id.", {
                bookId: journal.book.bookId,
                journalId: journal.journalId,
            });
        }
        this._byKey.set(key, journal);
        this._byId.set(journalIdentity, journal);
        this.insertCount += 1;
        return { journal, duplicate: false };
    }

    journals() {
        return Array.from(this._byId.values());
    }
}

module.exports = { InMemoryPostingRepository };
