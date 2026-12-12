"use strict";

const {
    ERROR_CODES,
    accountingError,
    createPostingService,
    createFixedClock,
    buildReversalCommand,
    buildAdjustmentCommand,
    projectBalances,
    findAccountBalance,
} = require("../index");
const { InMemoryPostingRepository } = require("./support/inMemoryPostingRepository");

const ACCOUNT = "cx_pap_01hx8m3v9k";
const BOOK_ID = "book:paper:main";
const CLOCK = createFixedClock("2026-12-12T09:00:00.000Z");

const CHART = [
    { ledgerAccountId: "acct:cash:usd", bookId: BOOK_ID, type: "ASSET", category: "CASH", currency: "USD" },
    { ledgerAccountId: "acct:equity:usd", bookId: BOOK_ID, type: "EQUITY", category: "EQUITY", currency: "USD" },
    { ledgerAccountId: "acct:fees:usd", bookId: BOOK_ID, type: "EXPENSE", category: "FEES", currency: "USD" },
];

const BOOK = {
    bookId: BOOK_ID,
    userId: "user-1",
    tradingAccountId: ACCOUNT,
    mode: "PAPER",
};

function depositCommand(overrides = {}) {
    return {
        book: BOOK,
        eventType: "DEPOSIT",
        source: { system: "COREX", eventId: "dep-0001" },
        eventTime: "2026-12-12T08:59:00.000Z",
        receivedAt: "2026-12-12T08:59:01.000Z",
        lines: [
            { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "1000.00", currency: "USD" },
            { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "1000.00", currency: "USD" },
        ],
        ...overrides,
    };
}

function service(repository) {
    return createPostingService({ repository: repository || new InMemoryPostingRepository(), clock: CLOCK });
}

async function expectCode(promise, code) {
    try {
        await promise;
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

describe("corex-accounting posting service", () => {
    test("posts a balanced journal deterministically and freezes it", async () => {
        const repository = new InMemoryPostingRepository();
        const result = await service(repository).postJournal(depositCommand(), { chart: CHART });

        expect(result.duplicate).toBe(false);
        expect(result.journal.status).toBe("POSTED");
        expect(result.journal.journalId).toMatch(/^jrn_[0-9a-f]{32}$/);
        expect(result.journal.postedAt).toBe("2026-12-12T09:00:00.000Z");
        expect(result.journal.lines.map((line) => line.journalLineId)).toEqual([
            `${result.journal.journalId}.l1`,
            `${result.journal.journalId}.l2`,
        ]);
        expect(Object.isFrozen(result.journal)).toBe(true);
        expect(Object.isFrozen(result.journal.lines[0])).toBe(true);
        expect(repository.insertCount).toBe(1);

        const replay = await service(repository).postJournal(depositCommand(), { chart: CHART });
        expect(replay.duplicate).toBe(true);
        expect(replay.journal.journalId).toBe(result.journal.journalId);
        expect(repository.insertCount).toBe(1);
    });

    test("scopes the same idempotency key independently by ledger book", async () => {
        const repository = new InMemoryPostingRepository();
        const firstCommand = depositCommand({ idempotencyKey: "explicit-replay-key:book-a" });
        const secondBook = { ...BOOK, bookId: "book:paper:other" };
        const secondChart = CHART.map((account) => ({ ...account, bookId: secondBook.bookId }));
        const secondCommand = depositCommand({ book: secondBook, idempotencyKey: "explicit-replay-key:book-b" });

        const first = await service(repository).postJournal(firstCommand, { chart: CHART });
        const second = await service(repository).postJournal(secondCommand, { chart: secondChart });

        expect(first.journal.book.bookId).toBe(BOOK_ID);
        expect(second.journal.book.bookId).toBe(secondBook.bookId);
        expect(first.journal.journalId).not.toBe(second.journal.journalId);
        expect(repository.insertCount).toBe(2);
    });

    test("replays one execution 100 times into exactly one posting", async () => {
        const repository = new InMemoryPostingRepository();
        const poster = service(repository);
        const results = [];
        for (let index = 0; index < 100; index += 1) {
            results.push(await poster.postJournal(depositCommand(), { chart: CHART }));
        }
        expect(repository.insertCount).toBe(1);
        expect(new Set(results.map((result) => result.journal.journalId)).size).toBe(1);
        expect(results.filter((result) => result.duplicate === false)).toHaveLength(1);
    });

    test("uses an injected journal-id port when supplied", async () => {
        const repository = new InMemoryPostingRepository();
        const posted = await createPostingService({
            repository,
            clock: CLOCK,
            newJournalId: (command) => `journal:${command.source.eventId}`,
        }).postJournal(depositCommand(), { chart: CHART });
        expect(posted.journal.journalId).toBe("journal:dep-0001");
    });

    test("accepts an explicit postedAt timestamp for replay-faithful imports", async () => {
        const repository = new InMemoryPostingRepository();
        const result = await service(repository).postJournal(depositCommand(), {
            chart: CHART,
            postedAt: "2026-12-12T10:00:00.000Z",
        });
        expect(result.journal.postedAt).toBe("2026-12-12T10:00:00.000Z");
    });

    test("rejects journals that reference an unknown ledger account", async () => {
        const command = depositCommand();
        command.lines[0].ledgerAccountId = "acct:missing";
        const error = await expectCode(service().postJournal(command, { chart: CHART }), ERROR_CODES.ACCOUNT_UNKNOWN);
        expect(error.details.ledgerAccountId).toBe("acct:missing");
    });

    test("rejects a chart that belongs to a different ledger book", async () => {
        const other = [{ ...CHART[0], bookId: "book:other" }];
        await expectCode(service().postJournal(depositCommand(), { chart: other }), ERROR_CODES.ACCOUNT_BOOK_MISMATCH);
    });

    test("rejects a journal that does not belong to the expected book", async () => {
        await expectCode(service().postJournal(depositCommand(), {
            chart: CHART,
            expectedBookId: "book:other",
        }), ERROR_CODES.BOOK_SCOPE_INVALID);
    });

    test("rejects a line whose denomination does not match its account", async () => {
        const command = depositCommand({
            eventType: "ADJUSTMENT",
            source: { system: "COREX", eventId: "adj-eur" },
            lines: [
                { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "10", currency: "EUR" },
                { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "10", currency: "EUR" },
            ],
        });
        await expectCode(service().postJournal(command, { chart: CHART }), ERROR_CODES.ACCOUNT_DENOMINATION_MISMATCH);
    });

    test("rejects reuse of an idempotency key for different journal lines", async () => {
        const repository = new InMemoryPostingRepository();
        await service(repository).postJournal(depositCommand(), { chart: CHART });

        const conflicting = depositCommand();
        conflicting.lines[0].amount = "999";
        conflicting.lines[1].amount = "999";
        await expectCode(
            service(repository).postJournal(conflicting, { chart: CHART }),
            ERROR_CODES.IDEMPOTENCY_CONFLICT
        );
        expect(repository.insertCount).toBe(1);
    });

    test("resolves a repository duplicate-key race to the original posting", async () => {
        const repository = new InMemoryPostingRepository();
        const first = await service(repository).postJournal(depositCommand(), { chart: CHART });

        let lookups = 0;
        const racing = {
            async findByIdempotencyKey(bookId, idempotencyKey) {
                expect(bookId).toBe(BOOK_ID);
                expect(idempotencyKey).toBe(first.journal.idempotencyKey);
                lookups += 1;
                return lookups === 1 ? null : first.journal;
            },
            async insert() {
                throw accountingError(ERROR_CODES.IDEMPOTENCY_CONFLICT, "Duplicate idempotency key.");
            },
        };
        const result = await service(racing).postJournal(depositCommand(), { chart: CHART });
        expect(result.duplicate).toBe(true);
        expect(result.journal.journalId).toBe(first.journal.journalId);
    });

    test("preserves an explicit conflict when the conflicting source identity has no key lookup winner", async () => {
        const racing = {
            async findByIdempotencyKey(bookId, idempotencyKey) {
                expect(bookId).toBe(BOOK_ID);
                expect(idempotencyKey).toBeTruthy();
                return null;
            },
            async insert() {
                throw accountingError(ERROR_CODES.IDEMPOTENCY_CONFLICT, "Conflicting source event content.");
            },
        };
        await expectCode(service(racing).postJournal(depositCommand(), { chart: CHART }),
            ERROR_CODES.IDEMPOTENCY_CONFLICT);
    });

    test("accepts the original persisted journal even if its identifier differs", async () => {
        const repository = new InMemoryPostingRepository();
        const first = await service(repository).postJournal(depositCommand(), { chart: CHART });
        const racing = {
            async findByIdempotencyKey(bookId, key) {
                expect(bookId).toBe(BOOK_ID);
                expect(key).toBe(first.journal.idempotencyKey);
                return null;
            },
            async insert() {
                return { journal: { ...first.journal, journalId: "persisted-winner-id" }, duplicate: true };
            },
        };
        const replay = await service(racing).postJournal(depositCommand(), { chart: CHART });
        expect(replay.duplicate).toBe(true);
        expect(replay.journal.journalId).toBe("persisted-winner-id");
    });

    test("rejects a repository that does not implement the port", () => {
        expect(() => createPostingService({ repository: {}, clock: CLOCK }))
            .toThrow(expect.objectContaining({ code: ERROR_CODES.POSTING_REPOSITORY_INVALID }));
        expect(() => createPostingService({ repository: new InMemoryPostingRepository(), clock: {} }))
            .toThrow(expect.objectContaining({ code: ERROR_CODES.POSTING_REPOSITORY_INVALID }));
    });

    test("builds a reversal that flips every line and never mutates the original", async () => {
        const repository = new InMemoryPostingRepository();
        const posted = await service(repository).postJournal(depositCommand(), { chart: CHART });
        const before = JSON.stringify(posted.journal);

        const reversal = buildReversalCommand(posted.journal, {
            source: { system: "COREX", eventId: "rev-0001" },
        });
        expect(reversal.eventType).toBe("REVERSAL");
        expect(reversal.reversalOf).toBe(posted.journal.journalId);
        expect(reversal.lines.map((line) => line.direction)).toEqual(["CREDIT", "DEBIT"]);
        expect(reversal.lines.map((line) => line.amount)).toEqual(["1000", "1000"]);
        expect(JSON.stringify(posted.journal)).toBe(before);

        const postedReversal = await service(repository).postJournal(reversal, { chart: CHART });
        const projection = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: repository.journals() });
        expect(postedReversal.duplicate).toBe(false);
        expect(findAccountBalance(projection, "acct:cash:usd").naturalBalance).toBe("0");
        expect(findAccountBalance(projection, "acct:equity:usd").naturalBalance).toBe("0");
    });

    test("requires an explicit reversal source and a posted original", () => {
        expect(() => buildReversalCommand({
            journalId: "journal-1",
            status: "POSTED",
            postedAt: "2026-12-12T09:00:00.000Z",
            book: { bookId: BOOK_ID },
            lines: [],
        }, {})).toThrow(expect.objectContaining({ code: ERROR_CODES.VALIDATION_FAILED }));
    });

    test("builds an ADJUSTMENT command without mutating the input", () => {
        const input = depositCommand();
        const adjustment = buildAdjustmentCommand(input);
        expect(adjustment.eventType).toBe("ADJUSTMENT");
        expect(adjustment.source.eventId).toBe("dep-0001");
        expect(adjustment.lines.map((line) => line.amount)).toEqual(["1000", "1000"]);
        expect(input.eventType).toBe("DEPOSIT");
    });

    test("creates a fixed clock and rejects invalid timestamps", () => {
        expect(CLOCK.nowIso()).toBe("2026-12-12T09:00:00.000Z");
        expect(() => createFixedClock("not-a-date"))
            .toThrow(expect.objectContaining({ code: ERROR_CODES.TIMESTAMP_INVALID }));
    });
});
