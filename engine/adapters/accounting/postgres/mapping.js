"use strict";

function iso(value) {
    if (value instanceof Date) return value.toISOString();
    return value;
}

function currency(value) {
    return value === null || value === undefined ? null : String(value).trimEnd();
}

function safeInteger(value, field) {
    if (value === null || value === undefined) return null;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
        const error = new Error(`Invalid persisted integer for ${field}.`);
        error.code = "ACCOUNTING_PERSISTENCE_DATA_INVALID";
        throw error;
    }
    return parsed;
}

function mapJournal(header, lineRows) {
    return {
        journalId: header.journal_id,
        status: header.status,
        postedAt: iso(header.posted_at),
        eventType: header.event_type,
        schemaVersion: header.schema_version,
        book: {
            bookId: header.ledger_book_id,
            userId: header.user_id,
            tradingAccountId: header.trading_account_id,
            mode: header.mode,
            backtestRunId: header.backtest_run_id,
            reportingCurrency: currency(header.reporting_currency),
            functionalCurrency: currency(header.functional_currency),
        },
        idempotencyKey: header.idempotency_key,
        source: {
            system: header.source_system,
            eventId: header.source_event_id,
            connectionId: header.source_connection_id,
            settingsVersion: safeInteger(header.source_settings_version, "source_settings_version"),
        },
        orderId: header.order_id,
        executionId: header.execution_id,
        settlementId: header.settlement_id,
        reversalOf: header.reversal_of,
        eventTime: iso(header.event_time),
        receivedAt: iso(header.received_at),
        traceId: header.trace_id,
        correlationId: header.correlation_id,
        lines: lineRows.map((line) => ({
            journalLineId: line.journal_line_id,
            ledgerAccountId: line.ledger_account_id,
            direction: line.direction,
            // node-postgres returns NUMERIC as decimal strings; reject a driver
            // configuration that would silently provide binary floating point.
            amount: decimalString(line.amount, "amount"),
            currency: currency(line.currency),
            assetId: line.asset_id,
            quantity: decimalStringOrNull(line.quantity, "quantity"),
            unitPrice: decimalStringOrNull(line.unit_price, "unit_price"),
            lotId: line.lot_id || null,
            instrumentId: line.instrument_id || null,
            positionId: line.position_id || null,
            positionSide: line.position_side || null,
            quoteCurrency: line.quote_currency || null,
            feeCategory: line.fee_category,
            taxCategory: line.tax_category,
            description: line.description,
        })),
    };
}

function decimalString(value, field) {
    if (typeof value !== "string") {
        const error = new Error(`Persisted ${field} must be returned as a decimal string.`);
        error.code = "ACCOUNTING_PERSISTENCE_DATA_INVALID";
        throw error;
    }
    return value;
}

function decimalStringOrNull(value, field) {
    return value === null || value === undefined ? null : decimalString(value, field);
}

function mapLedgerAccount(row) {
    return {
        ledgerAccountId: row.ledger_account_id,
        bookId: row.ledger_book_id,
        type: row.account_type,
        category: row.category,
        name: row.name,
        currency: currency(row.currency),
        assetId: row.asset_id,
        instrumentId: row.instrument_id,
        normalSide: row.normal_side,
        denominationKey: row.denomination_key,
    };
}

module.exports = { mapJournal, mapLedgerAccount };
