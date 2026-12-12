"use strict";

const {
    createAccountingPostgresRepository,
} = require("../../engine/adapters/accounting/postgres/repository");
const {
    ERROR_CODES,
    deriveEconomicContentHash,
    createPostedJournal,
} = require("../../packages/corex-accounting");
const {
    translatePersistenceError,
    PERSISTENCE_ERROR_CODES,
} = require("../../engine/adapters/accounting/postgres/errors");

function makePostedJournal(options = {}) {
    const bookId = options.bookId || "book-a";
    const journalId = options.journalId || "journal-1";
    const amount = options.amount || "100";
    const command = {
        book: {
            bookId,
            userId: "u-1",
            tradingAccountId: "cx_pap_1",
            mode: "PAPER",
        },
        eventType: "DEPOSIT",
        source: { system: "PAPER", eventId: options.sourceEventId || "dep-1" },
        eventTime: "2026-12-12T00:00:00.000Z",
        receivedAt: "2026-12-12T00:00:01.000Z",
        idempotencyKey: options.idempotencyKey || "key-1",
        lines: [
            { journalLineId: `${journalId}.l1`, ledgerAccountId: "cash", direction: "DEBIT", amount, currency: "USD" },
            { journalLineId: `${journalId}.l2`, ledgerAccountId: "equity", direction: "CREDIT", amount, currency: "USD" },
        ],
    };
    return createPostedJournal(command, {
        journalId,
        postedAt: "2026-12-12T00:00:02.000Z",
    });
}

describe("ACCOUNTING-A3 PostgreSQL repository adapter", () => {
    test("book-scoped lookup is explicit and returns null without a row", async () => {
        const postgres = {
            query: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
        };
        const repository = createAccountingPostgresRepository({ postgres });

        await expect(repository.findByIdempotencyKey("book-a", "key-1")).resolves.toBeNull();
        expect(postgres.query).toHaveBeenCalledWith(
            expect.stringContaining("j.ledger_book_id = $1 AND j.idempotency_key = $2"),
            ["book-a", "key-1"]
        );
    });

    test("maps NUMERIC values as decimal strings and journal lines in order", async () => {
        const header = {
            journal_id: "jr-1",
            status: "POSTED",
            posted_at: new Date("2026-12-12T00:00:00.000Z"),
            event_type: "DEPOSIT",
            schema_version: 1,
            ledger_book_id: "book-a",
            user_id: "u-1",
            trading_account_id: "cx_pap_1",
            mode: "PAPER",
            backtest_run_id: null,
            reporting_currency: "USD",
            functional_currency: "USD",
            idempotency_key: "key-1",
            source_system: "PAPER",
            source_event_id: "dep-1",
            source_connection_id: null,
            source_settings_version: null,
            order_id: null,
            execution_id: null,
            settlement_id: null,
            reversal_of: null,
            event_time: new Date("2026-12-12T00:00:00.000Z"),
            received_at: new Date("2026-12-12T00:00:01.000Z"),
            trace_id: null,
            correlation_id: null,
        };
        const postgres = {
            query: jest.fn()
                .mockResolvedValueOnce({ rowCount: 1, rows: [header] })
                .mockResolvedValueOnce({ rowCount: 2, rows: [
                    { journal_line_id: "jr-1.l1", ledger_account_id: "cash", direction: "DEBIT", amount: "100.250000000000000000", currency: "USD", asset_id: null, quantity: null, unit_price: null, fee_category: null, tax_category: null, description: null },
                    { journal_line_id: "jr-1.l2", ledger_account_id: "equity", direction: "CREDIT", amount: "100.250000000000000000", currency: "USD", asset_id: null, quantity: null, unit_price: null, fee_category: null, tax_category: null, description: null },
                ] }),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const result = await repository.findByIdempotencyKey("book-a", "key-1");

        expect(result.lines).toHaveLength(2);
        expect(result.lines[0].amount).toBe("100.250000000000000000");
        expect(postgres.query).toHaveBeenNthCalledWith(2,
            expect.stringContaining("ORDER BY line_index ASC"),
            ["book-a", "jr-1"]
        );
    });

    test("a canonical hash differs for conflicting payload but not for replay", () => {
        const first = {
            schemaVersion: 1,
            book: { bookId: "book-a", userId: "u-1", tradingAccountId: "cx_pap_1", mode: "PAPER", backtestRunId: null, reportingCurrency: "USD", functionalCurrency: "USD" },
            eventType: "DEPOSIT",
            source: { system: "PAPER", eventId: "dep-1", connectionId: null, settingsVersion: null },
            eventTime: "2026-12-12T00:00:00.000Z",
            orderId: null,
            executionId: null,
            settlementId: null,
            reversalOf: null,
            lines: [{ ledgerAccountId: "cash", direction: "DEBIT", amount: "100", currency: "USD", assetId: null }],
        };
        const replay = JSON.parse(JSON.stringify(first));
        replay.journalId = "different-attempt-id";
        replay.postedAt = "2026-12-12T01:00:00.000Z";
        const conflict = JSON.parse(JSON.stringify(first));
        conflict.lines[0].amount = "101";

        expect(deriveEconomicContentHash(first)).toBe(deriveEconomicContentHash(replay));
        expect(deriveEconomicContentHash(first)).not.toBe(deriveEconomicContentHash(conflict));
    });

    test("separate PostgreSQL errors retain distinct classifications", () => {
        expect(translatePersistenceError({ code: "23503", constraint: "fk_lines_account" }).code)
            .toBe(PERSISTENCE_ERROR_CODES.FOREIGN_KEY);
        expect(translatePersistenceError({ code: "23514", constraint: "ledger_books_account_scope_check" }).code)
            .toBe(PERSISTENCE_ERROR_CODES.CHECK);
        expect(translatePersistenceError({ code: "ECONNRESET" }).code)
            .toBe(PERSISTENCE_ERROR_CODES.CONNECTION);
        expect(translatePersistenceError({ code: "XX000", constraint: null }).code)
            .toBe(PERSISTENCE_ERROR_CODES.TRANSACTION);
    });

    test("insert uses one transaction and no outer query for the posting", async () => {
        const tx = { query: jest.fn()
            .mockResolvedValueOnce({ rowCount: 0, rows: [] }) };
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn(tx)),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const journal = {
            journalId: "journal-1",
            status: "POSTED",
            postedAt: "2026-12-12T00:00:02.000Z",
            eventType: "DEPOSIT",
            schemaVersion: 1,
            book: { bookId: "book-a", userId: "u-1", tradingAccountId: "cx_pap_1", mode: "PAPER", backtestRunId: null, reportingCurrency: "USD", functionalCurrency: "USD" },
            idempotencyKey: "key-1",
            source: { system: "PAPER", eventId: "dep-1", connectionId: null, settingsVersion: null },
            eventTime: "2026-12-12T00:00:00.000Z",
            receivedAt: "2026-12-12T00:00:01.000Z",
            traceId: null,
            correlationId: null,
            orderId: null,
            executionId: null,
            settlementId: null,
            reversalOf: null,
            lines: [
                { journalLineId: "journal-1.l1", ledgerAccountId: "cash", direction: "DEBIT", amount: "100", currency: "USD", assetId: null, quantity: null, unitPrice: null, feeCategory: null, taxCategory: null, description: null },
                { journalLineId: "journal-1.l2", ledgerAccountId: "equity", direction: "CREDIT", amount: "100", currency: "USD", assetId: null, quantity: null, unitPrice: null, feeCategory: null, taxCategory: null, description: null },
            ],
        };

        await expect(repository.insert(journal)).rejects.toMatchObject({ code: PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND });
        expect(postgres.query).not.toHaveBeenCalled();
        expect(postgres.withTransaction).toHaveBeenCalledTimes(1);
    });

    test("rejects ambiguous key/source matches instead of selecting an arbitrary journal", async () => {
        const tx = {
            query: jest.fn()
                .mockResolvedValueOnce({ rowCount: 1, rows: [{ ledger_book_id: "book-a" }] })
                .mockResolvedValueOnce({ rowCount: 2, rows: [
                    { journal_id: "journal-by-key", content_hash: "a".repeat(64) },
                    { journal_id: "journal-by-source", content_hash: "b".repeat(64) },
                ] }),
        };
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn(tx)),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });

        await expect(repository.insert(makePostedJournal()))
            .rejects.toMatchObject({ code: ERROR_CODES.IDEMPOTENCY_CONFLICT });
        expect(tx.query).toHaveBeenCalledTimes(2);
        expect(tx.query.mock.calls[1][0]).toContain("ORDER BY j.journal_id ASC");
        expect(tx.query.mock.calls[1][0]).not.toContain("LIMIT 1");
        expect(postgres.query).not.toHaveBeenCalled();
    });

    test("rejects a line whose denomination differs from the persisted ledger account", async () => {
        const tx = {
            query: jest.fn()
                .mockResolvedValueOnce({ rowCount: 1, rows: [{ ledger_book_id: "book-a" }] })
                .mockResolvedValueOnce({ rowCount: 0, rows: [] })
                .mockResolvedValueOnce({ rowCount: 2, rows: [
                    { ledger_account_id: "cash", currency: "EUR", asset_id: null, denomination_key: "CURRENCY:EUR" },
                    { ledger_account_id: "equity", currency: "USD", asset_id: null, denomination_key: "CURRENCY:USD" },
                ] }),
        };
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn(tx)),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });

        await expect(repository.insert(makePostedJournal()))
            .rejects.toMatchObject({ code: PERSISTENCE_ERROR_CODES.DENOMINATION_MISMATCH });
        expect(tx.query).toHaveBeenCalledTimes(3);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_journal_lines"))).toBe(false);
        expect(postgres.query).not.toHaveBeenCalled();
    });

    test("successfully writes header, lines, idempotency and outbox in one transaction", async () => {
        const tx = {
            query: jest.fn(async (sql) => {
                if (sql.includes("FROM ledger_books")) {
                    return { rowCount: 1, rows: [{ ledger_book_id: "book-a" }] };
                }
                if (sql.includes("FROM accounting_journals j")) {
                    return { rowCount: 0, rows: [] };
                }
                if (sql.includes("FROM ledger_accounts")) {
                    return { rowCount: 2, rows: [
                        { ledger_account_id: "cash", currency: "USD", asset_id: null, denomination_key: "CURRENCY:USD" },
                        { ledger_account_id: "equity", currency: "USD", asset_id: null, denomination_key: "CURRENCY:USD" },
                    ] };
                }
                return { rowCount: 1, rows: [] };
            }),
        };
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn(tx)),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const journal = makePostedJournal();

        const result = await repository.insert(journal);

        expect(result).toEqual({ journal, duplicate: false });
        expect(tx.query).toHaveBeenCalledTimes(8);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_journals"))).toBe(true);
        expect(tx.query.mock.calls.filter(([sql]) => sql.includes("INSERT INTO accounting_journal_lines"))).toHaveLength(2);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_idempotency"))).toBe(true);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_outbox"))).toBe(true);
        expect(postgres.query).not.toHaveBeenCalled();
    });

    test("returns the original persisted journal for an identical replay", async () => {
        const journal = makePostedJournal();
        const header = {
            journal_id: journal.journalId,
            status: "POSTED",
            posted_at: journal.postedAt,
            event_type: journal.eventType,
            schema_version: journal.schemaVersion,
            ledger_book_id: journal.book.bookId,
            user_id: journal.book.userId,
            trading_account_id: journal.book.tradingAccountId,
            mode: journal.book.mode,
            backtest_run_id: null,
            reporting_currency: "USD",
            functional_currency: "USD",
            idempotency_key: journal.idempotencyKey,
            source_system: journal.source.system,
            source_event_id: journal.source.eventId,
            source_connection_id: null,
            source_settings_version: null,
            order_id: null,
            execution_id: null,
            settlement_id: null,
            reversal_of: null,
            event_time: journal.eventTime,
            received_at: journal.receivedAt,
            trace_id: null,
            correlation_id: null,
            content_hash: deriveEconomicContentHash(journal),
        };
        const tx = {
            query: jest.fn()
                .mockResolvedValueOnce({ rowCount: 1, rows: [{ ledger_book_id: "book-a" }] })
                .mockResolvedValueOnce({ rowCount: 1, rows: [header] })
                .mockResolvedValueOnce({ rowCount: 2, rows: journal.lines.map((line) => ({
                    journal_line_id: line.journalLineId,
                    ledger_account_id: line.ledgerAccountId,
                    direction: line.direction,
                    amount: line.amount,
                    currency: line.currency,
                    asset_id: line.assetId,
                    quantity: line.quantity,
                    unit_price: line.unitPrice,
                    fee_category: line.feeCategory,
                    tax_category: line.taxCategory,
                    description: line.description,
                })) }),
        };
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn(tx)),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });

        const replay = await repository.insert(journal);

        expect(replay.duplicate).toBe(true);
        expect(replay.journal.journalId).toBe(journal.journalId);
        expect(tx.query).toHaveBeenCalledTimes(3);
        expect(postgres.query).not.toHaveBeenCalled();
    });

    test("propagates an outbox failure from inside the transaction callback", async () => {
        let transactionCallbackRejected = false;
        const tx = {
            query: jest.fn(async (sql) => {
                if (sql.includes("FROM ledger_books")) {
                    return { rowCount: 1, rows: [{ ledger_book_id: "book-a" }] };
                }
                if (sql.includes("FROM accounting_journals j")) {
                    return { rowCount: 0, rows: [] };
                }
                if (sql.includes("FROM ledger_accounts")) {
                    return { rowCount: 2, rows: [
                        { ledger_account_id: "cash", currency: "USD", asset_id: null, denomination_key: "CURRENCY:USD" },
                        { ledger_account_id: "equity", currency: "USD", asset_id: null, denomination_key: "CURRENCY:USD" },
                    ] };
                }
                if (sql.includes("INSERT INTO accounting_outbox")) {
                    throw Object.assign(new Error("simulated outbox insert failure"), { code: "XX000" });
                }
                return { rowCount: 1, rows: [] };
            }),
        };
        const postgres = {
            withTransaction: jest.fn(async (fn) => {
                try {
                    return await fn(tx);
                } catch (error) {
                    transactionCallbackRejected = true;
                    throw error;
                }
            }),
            query: jest.fn(),
        };
        const repository = createAccountingPostgresRepository({ postgres });

        await expect(repository.insert(makePostedJournal()))
            .rejects.toMatchObject({ code: PERSISTENCE_ERROR_CODES.TRANSACTION });
        expect(transactionCallbackRejected).toBe(true);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_journals"))).toBe(true);
        expect(tx.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO accounting_outbox"))).toBe(true);
        expect(postgres.query).not.toHaveBeenCalled();
    });
});
