"use strict";

const { ERROR_CODES, fail } = require("./errors");
const { assertDecimalString, assertPositiveDecimal, Decimal } = require("./decimal");
const { resolveCurrency } = require("./currency");
const { createLedgerBook } = require("./book");
const { assertIdentity } = require("./identity");
const { deriveIdempotencyKey, assertIdempotencyKey, assertSourceEventIdentity } = require("./idempotency");
const {
    assertPlainObject,
    assertNonEmptyString,
    assertOptionalString,
    assertNonNegativeInteger,
    normalizeTimestamp,
    deepFreeze,
    clone,
} = require("./validate");

const JOURNAL_SCHEMA_VERSION = 1;

const DIRECTIONS = Object.freeze(["DEBIT", "CREDIT"]);

const EVENT_TYPES = Object.freeze([
    "OPENING_BALANCE",
    "DEPOSIT",
    "WITHDRAWAL",
    "TRADE_FILL",
    "FEE",
    "TAX",
    "FUNDING",
    "SWAP",
    "DIVIDEND",
    "WITHHOLDING",
    "SETTLEMENT",
    "ADJUSTMENT",
    "REVERSAL",
    "RECONCILIATION",
]);

const SOURCE_SYSTEMS = Object.freeze([
    "BROKER",
    "PAPER",
    "BACKTEST",
    "COREX",
    "RECONCILIATION",
    "EXTERNAL",
]);

function normalizeDirection(value) {
    const direction = assertNonEmptyString(value, "journalLine.direction", { maxLength: 8 }).toUpperCase();
    if (!DIRECTIONS.includes(direction)) {
        fail(ERROR_CODES.DIRECTION_INVALID, `journalLine.direction must be DEBIT or CREDIT.`, {
            field: "journalLine.direction",
            value,
            allowed: DIRECTIONS,
        });
    }
    return direction;
}

function normalizeEventType(value) {
    const eventType = assertNonEmptyString(value, "journal.eventType", { maxLength: 32 }).toUpperCase();
    if (!EVENT_TYPES.includes(eventType)) {
        fail(ERROR_CODES.EVENT_TYPE_INVALID, `Unsupported journal event type: ${eventType}.`, {
            field: "journal.eventType",
            value,
            allowed: EVENT_TYPES,
        });
    }
    return eventType;
}

function normalizeSourceSystem(value) {
    const system = assertNonEmptyString(value, "journal.source.system", { maxLength: 32 }).toUpperCase();
    if (!SOURCE_SYSTEMS.includes(system)) {
        fail(ERROR_CODES.VALIDATION_FAILED, `Unsupported source system: ${system}.`, {
            field: "journal.source.system",
            value,
            allowed: SOURCE_SYSTEMS,
        });
    }
    return system;
}

/**
 * A denomination is either an explicit ISO currency or an explicit asset id.
 * Exactly one is permitted so unlike denominations are never silently added.
 */
function normalizeDenomination(line, index) {
    const hasCurrency = line.currency !== undefined && line.currency !== null;
    const hasAsset = line.assetId !== undefined && line.assetId !== null;
    if (hasCurrency && hasAsset) {
        fail(ERROR_CODES.DENOMINATION_AMBIGUOUS, `journalLine[${index}] declares both currency and assetId.`, {
            index,
        });
    }
    if (!hasCurrency && !hasAsset) {
        fail(ERROR_CODES.DENOMINATION_REQUIRED, `journalLine[${index}] must declare currency or assetId.`, {
            index,
        });
    }
    if (hasCurrency) {
        const currency = resolveCurrency(line.currency, `journalLine[${index}].currency`).code;
        return { currency, assetId: null, key: `CURRENCY:${currency}` };
    }
    const assetId = assertNonEmptyString(line.assetId, `journalLine[${index}].assetId`, { maxLength: 128 });
    return { currency: null, assetId, key: `ASSET:${assetId}` };
}

function normalizeLine(line, index) {
    assertPlainObject(line, `journalLine[${index}]`);
    const ledgerAccountId = assertIdentity(line.ledgerAccountId, "ledgerAccountId");
    const direction = normalizeDirection(line.direction);
    const amount = assertPositiveDecimal(line.amount, {
        field: `journalLine[${index}].amount`,
        scale: 18,
    });
    const denomination = normalizeDenomination(line, index);

    const quantity = line.quantity === undefined || line.quantity === null
        ? null
        : assertPositiveDecimal(line.quantity, { field: `journalLine[${index}].quantity`, scale: 18 });
    const unitPrice = line.unitPrice === undefined || line.unitPrice === null
        ? null
        : assertPositiveDecimal(line.unitPrice, { field: `journalLine[${index}].unitPrice`, scale: 18 });
    const lotId = assertOptionalString(line.lotId, `journalLine[${index}].lotId`, { maxLength: 128 });
    if (lotId !== null && /\s/.test(lotId)) {
        fail(ERROR_CODES.LOT_INVALID, `journalLine[${index}].lotId must not contain whitespace.`, { index, lotId });
    }
    const instrumentId = assertOptionalString(line.instrumentId, `journalLine[${index}].instrumentId`, { maxLength: 128 });
    const positionId = assertOptionalString(line.positionId, `journalLine[${index}].positionId`, { maxLength: 128 });
    const positionSide = assertOptionalString(line.positionSide, `journalLine[${index}].positionSide`, { maxLength: 8 });
    const quoteCurrency = line.quoteCurrency === undefined || line.quoteCurrency === null || line.quoteCurrency === ""
        ? null
        : resolveCurrency(line.quoteCurrency, `journalLine[${index}].quoteCurrency`).code;
    if (positionSide !== null && !["LONG", "SHORT"].includes(positionSide.toUpperCase())) {
        fail(ERROR_CODES.LOT_INVALID, `journalLine[${index}].positionSide must be LONG or SHORT.`, { index, positionSide });
    }

    return {
        journalLineId: assertOptionalString(line.journalLineId, `journalLine[${index}].journalLineId`, { maxLength: 128 }),
        ledgerAccountId,
        direction,
        amount,
        currency: denomination.currency,
        assetId: denomination.assetId,
        denominationKey: denomination.key,
        quantity,
        unitPrice,
        lotId,
        instrumentId,
        positionId,
        positionSide: positionSide ? positionSide.toUpperCase() : null,
        quoteCurrency,
        feeCategory: assertOptionalString(line.feeCategory, `journalLine[${index}].feeCategory`, { maxLength: 64 }),
        taxCategory: assertOptionalString(line.taxCategory, `journalLine[${index}].taxCategory`, { maxLength: 64 }),
        description: assertOptionalString(line.description, `journalLine[${index}].description`, { maxLength: 200 }),
    };
}

function assertUniqueLineIds(lines) {
    const seen = new Set();
    for (const line of lines) {
        if (!line.journalLineId) continue;
        if (seen.has(line.journalLineId)) {
            fail(ERROR_CODES.VALIDATION_FAILED, `Duplicate journal line id: ${line.journalLineId}.`, {
                journalLineId: line.journalLineId,
            });
        }
        seen.add(line.journalLineId);
    }
}

/**
 * Verify that every denomination balances independently.
 *
 * Unlike currencies are never summed together. For each denomination, total
 * debits must exactly equal total credits.
 */
function assertBalancedJournal(lines) {
    if (!Array.isArray(lines) || lines.length < 2) {
        fail(ERROR_CODES.JOURNAL_TOO_FEW_LINES, "A journal must contain at least two lines.", {
            lineCount: Array.isArray(lines) ? lines.length : 0,
        });
    }
    const totals = new Map();
    for (const line of lines) {
        const key = line.denominationKey
            || (line.currency ? `CURRENCY:${line.currency}` : `ASSET:${line.assetId}`);
        const entry = totals.get(key) || { debit: new Decimal(0), credit: new Decimal(0) };
        if (line.direction === "DEBIT") entry.debit = entry.debit.plus(new Decimal(line.amount));
        else entry.credit = entry.credit.plus(new Decimal(line.amount));
        totals.set(key, entry);
    }
    for (const [key, entry] of totals.entries()) {
        if (!entry.debit.equals(entry.credit)) {
            fail(ERROR_CODES.JOURNAL_UNBALANCED, `Journal is unbalanced for ${key}.`, {
                denomination: key,
                debit: entry.debit.toFixed(),
                credit: entry.credit.toFixed(),
            });
        }
    }
    return true;
}

/**
 * Normalize and validate a journal command. The returned object is deeply
 * frozen: a command that has been validated cannot be edited afterwards.
 *
 * This is a contract only. Persistence, posting, projections and settlement
 * belong to later accounting phases.
 */
function createJournalCommand(input) {
    assertPlainObject(input, "journalCommand");
    const raw = clone(input);

    const schemaVersion = raw.schemaVersion === undefined
        ? JOURNAL_SCHEMA_VERSION
        : assertNonNegativeInteger(raw.schemaVersion, "journal.schemaVersion", { max: 1000 });
    if (schemaVersion < 1) {
        fail(ERROR_CODES.VALIDATION_FAILED, "journal.schemaVersion must be at least 1.", { value: schemaVersion });
    }

    const book = createLedgerBook(raw.book);
    const eventType = normalizeEventType(raw.eventType);
    const source = assertPlainObject(raw.source, "journal.source");
    const sourceSystem = normalizeSourceSystem(source.system);
    const sourceEventId = assertSourceEventIdentity(source.eventId, "sourceEventId");

    const eventTime = normalizeTimestamp(raw.eventTime, "journal.eventTime");
    const receivedAt = normalizeTimestamp(raw.receivedAt, "journal.receivedAt");

    const orderId = assertOptionalString(raw.orderId, "journal.orderId", { maxLength: 200 });
    const executionId = assertOptionalString(raw.executionId, "journal.executionId", { maxLength: 200 });
    const settlementId = assertOptionalString(raw.settlementId, "journal.settlementId", { maxLength: 200 });
    const reversalOf = assertOptionalString(raw.reversalOf, "journal.reversalOf", { maxLength: 128 });

    if (eventType === "REVERSAL" && !reversalOf) {
        fail(ERROR_CODES.REVERSAL_REFERENCE_REQUIRED, "A REVERSAL journal must reference the original journal.", {
            eventType,
        });
    }
    if (eventType === "TRADE_FILL" && !executionId) {
        fail(ERROR_CODES.VALIDATION_FAILED, "A TRADE_FILL journal must reference its execution/fill identity.", {
            eventType,
        });
    }

    const lines = (Array.isArray(raw.lines) ? raw.lines : []).map(normalizeLine);
    assertUniqueLineIds(lines);
    assertBalancedJournal(lines);

    const idempotencyKey = raw.idempotencyKey === undefined || raw.idempotencyKey === null
        ? deriveIdempotencyKey({ bookId: book.bookId, sourceSystem, sourceEventId })
        : assertIdempotencyKey(raw.idempotencyKey);

    return deepFreeze({
        schemaVersion,
        book,
        eventType,
        source: {
            system: sourceSystem,
            eventId: sourceEventId,
            connectionId: assertOptionalString(source.connectionId, "journal.source.connectionId", { maxLength: 128 }),
            settingsVersion: source.settingsVersion === undefined || source.settingsVersion === null
                ? null
                : assertNonNegativeInteger(source.settingsVersion, "journal.source.settingsVersion"),
        },
        eventTime,
        receivedAt,
        orderId,
        executionId,
        settlementId,
        reversalOf,
        idempotencyKey,
        traceId: assertOptionalString(raw.traceId, "journal.traceId", { maxLength: 128 }),
        correlationId: assertOptionalString(raw.correlationId, "journal.correlationId", { maxLength: 128 }),
        lines,
    });
}

module.exports = {
    JOURNAL_SCHEMA_VERSION,
    DIRECTIONS,
    EVENT_TYPES,
    SOURCE_SYSTEMS,
    assertBalancedJournal,
    createJournalCommand,
    normalizeDirection,
    normalizeEventType,
};
