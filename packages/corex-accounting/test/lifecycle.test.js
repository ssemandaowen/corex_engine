"use strict";

const {
    ERROR_CODES,
    createJournalCommand,
    createPostedJournal,
    assertJournalTransition,
    assertJournalEditable,
    assertPostedJournal,
    IdempotencyRegistry,
} = require("../index");

const ACCOUNT = "cx_pap_01hx8m3v9k";

function command(overrides = {}) {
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
            { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "250", currency: "USD" },
            { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "250", currency: "USD" },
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

describe("corex-accounting lifecycle and idempotency", () => {
    test("creates an immutable posted journal", () => {
        const posted = createPostedJournal(command(), {
            journalId: "journal-0001",
            postedAt: "2026-12-11T10:00:02.000Z",
        });
        expect(posted).toMatchObject({
            journalId: "journal-0001",
            status: "POSTED",
            postedAt: "2026-12-11T10:00:02.000Z",
            idempotencyKey: "acc.v1:book:paper:main:COREX:dep-0001",
        });
        expect(assertPostedJournal(posted)).toBe(true);
        expect(Object.isFrozen(posted)).toBe(true);
        expect(Object.isFrozen(posted.lines)).toBe(true);
        expect(() => { posted.status = "DRAFT"; }).toThrow();
    });

    test("enforces lifecycle transitions", () => {
        expect(assertJournalTransition("DRAFT", "POSTED")).toBe(true);
        expect(assertJournalTransition("DRAFT", "REJECTED")).toBe(true);
        expectCode(() => assertJournalTransition("POSTED", "REVERSED"), ERROR_CODES.LIFECYCLE_INVALID);

        expectCode(() => assertJournalTransition("POSTED", "DRAFT"), ERROR_CODES.LIFECYCLE_INVALID);
        expectCode(() => assertJournalTransition("REJECTED", "POSTED"), ERROR_CODES.LIFECYCLE_INVALID);
        expectCode(() => assertJournalTransition("REVERSED", "POSTED"), ERROR_CODES.LIFECYCLE_INVALID);
        expectCode(() => assertJournalTransition("UNKNOWN", "POSTED"), ERROR_CODES.LIFECYCLE_INVALID);
    });

    test("only drafts are editable", () => {
        expect(assertJournalEditable("DRAFT")).toBe(true);
        expectCode(() => assertJournalEditable("POSTED"), ERROR_CODES.LIFECYCLE_INVALID);
        expectCode(() => assertJournalEditable("REVERSED"), ERROR_CODES.LIFECYCLE_INVALID);
    });

    test("rejects invalid posted journal references", () => {
        expectCode(() => createPostedJournal(command(), { journalId: "", postedAt: "2026-12-11T10:00:02.000Z" }),
            ERROR_CODES.IDENTITY_INVALID);
        expectCode(() => createPostedJournal(command(), { journalId: "journal-0001", postedAt: "not-a-date" }),
            ERROR_CODES.TIMESTAMP_INVALID);
        expectCode(() => assertPostedJournal({ journalId: "journal-0001", status: "DRAFT" }),
            ERROR_CODES.LIFECYCLE_INVALID);
    });

    test("returns the original posting outcome for duplicate delivery", () => {
        const registry = new IdempotencyRegistry();
        const posted = createPostedJournal(command(), {
            journalId: "journal-0001",
            postedAt: "2026-12-11T10:00:02.000Z",
        });
        const key = posted.idempotencyKey;

        expect(registry.register(key, posted)).toBe(posted);
        expect(registry.has(key)).toBe(true);
        expect(registry.get(key)).toBe(posted);

        const duplicate = registry.register(key, { ...posted, journalId: "journal-9999" });
        expect(duplicate.journalId).toBe("journal-0001");
        expect(Object.isFrozen(duplicate)).toBe(true);
    });

    test("rejects malformed idempotency keys", () => {
        const registry = new IdempotencyRegistry();
        expectCode(() => registry.has(" "), ERROR_CODES.IDENTITY_INVALID);
    });

    test("normalizes command input without mutating the caller object", () => {
        const input = command();
        const normalized = createJournalCommand(input);
        normalized.book.bookId;
        expect(input.book.reportingCurrency).toBeUndefined();
        expect(input.lines[0].amount).toBe("250");
        expect(Object.isFrozen(input)).toBe(false);
    });
});
