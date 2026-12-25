"use strict";

const {
    ERROR_CODES,
    createJournalCommand,
    assertBalancedJournal,
    deriveIdempotencyKey,
} = require("../index");

const ACCOUNT = "cx_pap_01hx8m3v9k";

function baseCommand(overrides = {}) {
    return {
        book: {
            bookId: "book:paper:main",
            userId: "user-1",
            tradingAccountId: ACCOUNT,
            mode: "PAPER",
        },
        eventType: "DEPOSIT",
        source: { system: "COREX", eventId: "dep-0001" },
        eventTime: "2026-12-11T10:00:00.000Z",
        receivedAt: "2026-12-11T10:00:01.000Z",
        lines: [
            { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "1000.00", currency: "USD" },
            { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "1000.00", currency: "USD" },
        ],
        ...overrides,
    };
}

function expectCode(fn, code) {
    try {
        fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

describe("corex-accounting journal command contracts", () => {
    test("normalizes and deeply freezes a balanced journal", () => {
        const command = createJournalCommand(baseCommand());
        expect(command.schemaVersion).toBe(1);
        expect(command.book.reportingCurrency).toBe("USD");
        expect(command.eventType).toBe("DEPOSIT");
        expect(command.lines[0]).toMatchObject({
            ledgerAccountId: "acct:cash:usd",
            direction: "DEBIT",
            amount: "1000",
            currency: "USD",
            assetId: null,
            denominationKey: "CURRENCY:USD",
        });
        expect(Object.isFrozen(command)).toBe(true);
        expect(Object.isFrozen(command.book)).toBe(true);
        expect(Object.isFrozen(command.lines[0])).toBe(true);
        expect(() => { command.lines[0].amount = "1"; }).toThrow();
    });

    test("rejects an unbalanced journal", () => {
        const command = baseCommand();
        command.lines[1].amount = "999.99";
        const error = expectCode(() => createJournalCommand(command), ERROR_CODES.JOURNAL_UNBALANCED);
        expect(error.details).toMatchObject({ denomination: "CURRENCY:USD", debit: "1000", credit: "999.99" });
    });

    test("balances each denomination independently and never sums unlike currencies", () => {
        const command = baseCommand({
            eventType: "ADJUSTMENT",
            source: { system: "COREX", eventId: "adj-0001" },
            lines: [
                { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "100", currency: "USD" },
                { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "100", currency: "USD" },
                { ledgerAccountId: "acct:cash:eur", direction: "DEBIT", amount: "90", currency: "EUR" },
                { ledgerAccountId: "acct:equity:eur", direction: "CREDIT", amount: "90", currency: "EUR" },
            ],
        });
        expect(() => createJournalCommand(command)).not.toThrow();

        command.lines[3].amount = "89";
        expectCode(() => createJournalCommand(command), ERROR_CODES.JOURNAL_UNBALANCED);
    });

    test("requires at least two lines", () => {
        const command = baseCommand();
        command.lines = [command.lines[0]];
        expectCode(() => createJournalCommand(command), ERROR_CODES.JOURNAL_TOO_FEW_LINES);
    });

    test("requires positive amounts and exact decimal strings", () => {
        const zero = baseCommand();
        zero.lines[0].amount = "0";
        expectCode(() => createJournalCommand(zero), ERROR_CODES.AMOUNT_NOT_POSITIVE);

        const negative = baseCommand();
        negative.lines[0].amount = "-10";
        expectCode(() => createJournalCommand(negative), ERROR_CODES.AMOUNT_NOT_POSITIVE);

        const numeric = baseCommand();
        numeric.lines[0].amount = 10;
        expectCode(() => createJournalCommand(numeric), ERROR_CODES.DECIMAL_INVALID);
    });

    test("requires exactly one denomination per line", () => {
        const missing = baseCommand();
        delete missing.lines[0].currency;
        expectCode(() => createJournalCommand(missing), ERROR_CODES.DENOMINATION_REQUIRED);

        const ambiguous = baseCommand();
        ambiguous.lines[0].assetId = "BTC";
        expectCode(() => createJournalCommand(ambiguous), ERROR_CODES.DENOMINATION_AMBIGUOUS);

        const unknown = baseCommand();
        unknown.lines[0].currency = "ZZZ";
        unknown.lines[1].currency = "ZZZ";
        expectCode(() => createJournalCommand(unknown), ERROR_CODES.CURRENCY_UNKNOWN);
    });

    test("supports asset-denominated lines", () => {
        const command = baseCommand({
            eventType: "SETTLEMENT",
            source: { system: "PAPER", eventId: "set-0001" },
            lines: [
                { ledgerAccountId: "acct:asset:btc", direction: "DEBIT", amount: "0.5", assetId: "BTC" },
                { ledgerAccountId: "acct:clearing:btc", direction: "CREDIT", amount: "0.5", assetId: "BTC" },
            ],
        });
        const normalized = createJournalCommand(command);
        expect(normalized.lines[0].denominationKey).toBe("ASSET:BTC");
        expect(normalized.lines[0].currency).toBeNull();
    });

    test("requires a reversal reference for reversal journals", () => {
        expectCode(() => createJournalCommand(baseCommand({
            eventType: "REVERSAL",
            source: { system: "COREX", eventId: "rev-0001" },
        })), ERROR_CODES.REVERSAL_REFERENCE_REQUIRED);

        const reversal = createJournalCommand(baseCommand({
            eventType: "REVERSAL",
            source: { system: "COREX", eventId: "rev-0002" },
            reversalOf: "journal-original-1",
            lines: [
                { ledgerAccountId: "acct:cash:usd", direction: "CREDIT", amount: "1000", currency: "USD" },
                { ledgerAccountId: "acct:equity:usd", direction: "DEBIT", amount: "1000", currency: "USD" },
            ],
        }));
        expect(reversal.reversalOf).toBe("journal-original-1");
    });

    test("requires an execution identity for trade fills", () => {
        const command = baseCommand({
            eventType: "TRADE_FILL",
            source: { system: "PAPER", eventId: "fill-0001" },
            lines: [
                { ledgerAccountId: "acct:inventory:eurusd", direction: "DEBIT", amount: "10000", currency: "USD" },
                { ledgerAccountId: "acct:clearing:eurusd", direction: "CREDIT", amount: "10000", currency: "USD" },
            ],
        });
        expectCode(() => createJournalCommand(command), ERROR_CODES.VALIDATION_FAILED);
        command.executionId = "exec-0001";
        expect(createJournalCommand(command).executionId).toBe("exec-0001");
    });

    test("derives a deterministic book-scoped idempotency key", () => {
        const first = createJournalCommand(baseCommand());
        const second = createJournalCommand(baseCommand());
        expect(first.idempotencyKey).toBe(second.idempotencyKey);
        expect(first.idempotencyKey).toBe("acc.v1:book:paper:main:COREX:dep-0001");
        expect(deriveIdempotencyKey({
            bookId: "book:paper:main",
            sourceSystem: "COREX",
            sourceEventId: "dep-0001",
        })).toBe(first.idempotencyKey);
    });

    test("rejects clock-derived source identities", () => {
        expectCode(() => createJournalCommand(baseCommand({
            source: { system: "COREX", eventId: "1765450000000" },
        })), ERROR_CODES.IDEMPOTENCY_REQUIRED);
    });

    test("rejects duplicate explicit line ids", () => {
        const command = baseCommand();
        command.lines[0].journalLineId = "line-1";
        command.lines[1].journalLineId = "line-1";
        expectCode(() => createJournalCommand(command), ERROR_CODES.VALIDATION_FAILED);
    });

    test("accepts Date timestamps for local callers and normalizes them to ISO strings", () => {
        const command = createJournalCommand(baseCommand({
            eventTime: new Date("2026-12-11T10:00:00.000Z"),
            receivedAt: new Date("2026-12-11T10:00:01.000Z"),
        }));
        expect(command.eventTime).toBe("2026-12-11T10:00:00.000Z");
        expect(command.receivedAt).toBe("2026-12-11T10:00:01.000Z");
    });

    test("exposes a standalone denomination-aware balance assertion", () => {
        expect(assertBalancedJournal([
            { denominationKey: "CURRENCY:UGX", direction: "DEBIT", amount: "5000" },
            { denominationKey: "CURRENCY:UGX", direction: "CREDIT", amount: "5000" },
        ])).toBe(true);
    });
});
