"use strict";

const { createHash } = require("crypto");
const { ERROR_CODES, fail } = require("./errors");
const { assertIdentity } = require("./identity");
const { assertNonEmptyString, deepFreeze } = require("./validate");

const IDEMPOTENCY_VERSION = "acc.v1";
const JOURNAL_ID_PREFIX = "jrn_";
const MAX_IDEMPOTENCY_KEY_LENGTH = 400;

/**
 * Source-event identity is supplied by the upstream system. It must be stable
 * across replays. Clock-derived values are rejected because a retried event
 * would receive a new identity and be posted twice.
 */
function assertSourceEventIdentity(value, field) {
    const eventId = assertIdentity(value, field || "sourceEventId");
    if (/^\d{10,13}$/.test(eventId)) {
        fail(ERROR_CODES.IDEMPOTENCY_REQUIRED, `${field || "sourceEventId"} looks like a clock-derived value.`, {
            field: field || "sourceEventId",
            value: eventId,
        });
    }
    return eventId;
}

/**
 * Deterministic idempotency key scoped to one book and one source event.
 *
 * The same execution delivered twice produces the same key, so the persistence
 * adapter can return the original posting instead of creating a second journal.
 */
function deriveIdempotencyKey({ bookId, sourceSystem, sourceEventId }) {
    const book = assertIdentity(bookId, "ledgerBookId");
    const system = assertSourceEventIdentity(sourceSystem, "sourceSystem");
    const event = assertSourceEventIdentity(sourceEventId, "sourceEventId");
    const key = `${IDEMPOTENCY_VERSION}:${book}:${system}:${event}`;
    if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        fail(ERROR_CODES.IDEMPOTENCY_REQUIRED, "Derived idempotency key exceeds the supported length.", {
            length: key.length,
            maxLength: MAX_IDEMPOTENCY_KEY_LENGTH,
        });
    }
    return key;
}

/**
 * Deterministic journal identity for a posting.
 *
 * The id is derived from the idempotency key, so replaying the same economic
 * event produces the same journal id without a clock or random source. This is
 * a convenience default for the pure posting service; a persistence adapter
 * may supply its own stable id instead.
 */
function deriveJournalId(idempotencyKey) {
    const key = assertIdempotencyKey(idempotencyKey);
    const digest = createHash("sha256").update(key, "utf8").digest("hex");
    return `${JOURNAL_ID_PREFIX}${digest.slice(0, 32)}`;
}

function assertIdempotencyKey(value) {
    let key;
    try {
        key = assertNonEmptyString(value, "idempotencyKey", { maxLength: MAX_IDEMPOTENCY_KEY_LENGTH });
    } catch (error) {
        if (error.code === ERROR_CODES.VALIDATION_FAILED) {
            fail(ERROR_CODES.IDENTITY_INVALID, error.message, { value });
        }
        throw error;
    }
    if (/\s/.test(key)) {
        fail(ERROR_CODES.IDEMPOTENCY_REQUIRED, "idempotencyKey must not contain whitespace.", { value: key });
    }
    return key;
}

/**
 * Hash only the normalized economic command. Persistence identity, generated
 * journal/line ids and CoreX receipt/posting timestamps are intentionally omitted
 * so a retry can match the original committed posting.
 */
function deriveEconomicContentHash(value) {
    const journal = value || {};
    const book = journal.book || {};
    const source = journal.source || {};
    const lines = Array.isArray(journal.lines) ? journal.lines : [];
    const canonical = {
        schemaVersion: journal.schemaVersion,
        book: {
            bookId: book.bookId,
            userId: book.userId,
            tradingAccountId: book.tradingAccountId || null,
            mode: book.mode,
            backtestRunId: book.backtestRunId || null,
            reportingCurrency: book.reportingCurrency,
            functionalCurrency: book.functionalCurrency,
        },
        eventType: journal.eventType,
        source: {
            system: source.system,
            eventId: source.eventId,
            connectionId: source.connectionId || null,
            settingsVersion: source.settingsVersion === undefined ? null : source.settingsVersion,
        },
        eventTime: journal.eventTime,
        orderId: journal.orderId || null,
        executionId: journal.executionId || null,
        settlementId: journal.settlementId || null,
        reversalOf: journal.reversalOf || null,
        lines: lines.map((line) => ({
            ledgerAccountId: line.ledgerAccountId,
            direction: line.direction,
            amount: line.amount,
            currency: line.currency || null,
            assetId: line.assetId || null,
            quantity: line.quantity === undefined ? null : line.quantity,
            unitPrice: line.unitPrice === undefined ? null : line.unitPrice,
            lotId: line.lotId || null,
            instrumentId: line.instrumentId || null,
            positionId: line.positionId || null,
            positionSide: line.positionSide || null,
            quoteCurrency: line.quoteCurrency || null,
            feeCategory: line.feeCategory || null,
            taxCategory: line.taxCategory || null,
            description: line.description || null,
        })),
    };
    return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/**
 * Bookkeeping helper used by adapters and tests. It stores one posting outcome
 * per book-scoped key and returns the original outcome for duplicate delivery.
 */
class IdempotencyRegistry {
    constructor() {
        this._entries = new Map();
    }

    has(key) {
        return this._entries.has(assertIdempotencyKey(key));
    }

    get(key) {
        return this._entries.get(assertIdempotencyKey(key)) || null;
    }

    register(key, outcome) {
        const normalized = assertIdempotencyKey(key);
        if (this._entries.has(normalized)) {
            return this._entries.get(normalized);
        }
        this._entries.set(normalized, deepFreeze(outcome));
        return this._entries.get(normalized);
    }
}

module.exports = {
    IDEMPOTENCY_VERSION,
    JOURNAL_ID_PREFIX,
    MAX_IDEMPOTENCY_KEY_LENGTH,
    assertSourceEventIdentity,
    deriveIdempotencyKey,
    deriveJournalId,
    assertIdempotencyKey,
    deriveEconomicContentHash,
    IdempotencyRegistry,
};
