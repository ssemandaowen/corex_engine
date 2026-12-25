"use strict";

const {
    ERROR_CODES,
    createFixedClock,
    createPostingService,
    projectBalances,
    applyJournalToProjection,
    assertProjectionEqual,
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
    { ledgerAccountId: "acct:cash:eur", bookId: BOOK_ID, type: "ASSET", category: "CASH", currency: "EUR" },
    { ledgerAccountId: "acct:equity:eur", bookId: BOOK_ID, type: "EQUITY", category: "EQUITY", currency: "EUR" },
];

const BOOK = {
    bookId: BOOK_ID,
    userId: "user-1",
    tradingAccountId: ACCOUNT,
    mode: "PAPER",
};

function command({ eventId, amount = "1000", debit = "acct:cash:usd", credit = "acct:equity:usd", currency = "USD" }) {
    return {
        book: BOOK,
        eventType: "DEPOSIT",
        source: { system: "COREX", eventId },
        eventTime: "2026-12-12T08:59:00.000Z",
        receivedAt: "2026-12-12T08:59:01.000Z",
        lines: [
            { ledgerAccountId: debit, direction: "DEBIT", amount, currency },
            { ledgerAccountId: credit, direction: "CREDIT", amount, currency },
        ],
    };
}

function postedJournal(overrides = {}) {
    return {
        journalId: "journal-manual-1",
        status: "POSTED",
        postedAt: "2026-12-12T09:00:00.000Z",
        book: { bookId: BOOK_ID },
        lines: [
            { ledgerAccountId: "acct:cash:usd", direction: "DEBIT", amount: "10", currency: "USD", assetId: null, denominationKey: "CURRENCY:USD" },
            { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "10", currency: "USD", assetId: null, denominationKey: "CURRENCY:USD" },
        ],
        ...overrides,
    };
}

async function expectCode(fn, code) {
    try {
        await fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

describe("corex-accounting balance projection", () => {
    test("projects natural balances exactly from posted journals", async () => {
        const repository = new InMemoryPostingRepository();
        const service = createPostingService({ repository, clock: CLOCK });
        await service.postJournal(command({ eventId: "dep-a", amount: "0.1" }), { chart: CHART });
        await service.postJournal(command({ eventId: "dep-b", amount: "0.2" }), { chart: CHART });

        const projection = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: repository.journals() });
        expect(projection.journalCount).toBe(2);
        expect(projection.lineCount).toBe(4);
        expect(findAccountBalance(projection, "acct:cash:usd")).toMatchObject({
            debitTotal: "0.3",
            creditTotal: "0",
            netBalance: "0.3",
            naturalBalance: "0.3",
            normalSide: "DEBIT",
        });
        expect(findAccountBalance(projection, "acct:equity:usd")).toMatchObject({
            netBalance: "-0.3",
            naturalBalance: "0.3",
            normalSide: "CREDIT",
        });
        expect(projection.denominations).toEqual([
            { denominationKey: "CURRENCY:USD", currency: "USD", assetId: null, debitTotal: "0.3", creditTotal: "0.3" },
        ]);
        expect(Object.isFrozen(projection)).toBe(true);
        expect(Object.isFrozen(projection.accounts[0])).toBe(true);
    });

    test("reports debit-normal and credit-normal accounts with their natural side", async () => {
        const repository = new InMemoryPostingRepository();
        const service = createPostingService({ repository, clock: CLOCK });
        await service.postJournal(command({ eventId: "dep-c", amount: "1000" }), { chart: CHART });
        await service.postJournal({
            book: BOOK,
            eventType: "FEE",
            source: { system: "COREX", eventId: "fee-1" },
            eventTime: "2026-12-12T09:10:00.000Z",
            receivedAt: "2026-12-12T09:10:01.000Z",
            lines: [
                { ledgerAccountId: "acct:fees:usd", direction: "DEBIT", amount: "5", currency: "USD" },
                { ledgerAccountId: "acct:cash:usd", direction: "CREDIT", amount: "5", currency: "USD" },
            ],
        }, { chart: CHART });

        const projection = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: repository.journals() });
        expect(findAccountBalance(projection, "acct:cash:usd").naturalBalance).toBe("995");
        expect(findAccountBalance(projection, "acct:fees:usd").naturalBalance).toBe("5");
    });

    test("keeps unlike currencies in separate denomination totals", async () => {
        const repository = new InMemoryPostingRepository();
        const service = createPostingService({ repository, clock: CLOCK });
        await service.postJournal(command({ eventId: "dep-usd", amount: "100" }), { chart: CHART });
        await service.postJournal(command({
            eventId: "dep-eur",
            amount: "90",
            debit: "acct:cash:eur",
            credit: "acct:equity:eur",
            currency: "EUR",
        }), { chart: CHART });

        const projection = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: repository.journals() });
        expect(projection.denominations.map((row) => row.denominationKey).sort()).toEqual([
            "CURRENCY:EUR",
            "CURRENCY:USD",
        ]);
        expect(findAccountBalance(projection, "acct:cash:usd").naturalBalance).toBe("100");
        expect(findAccountBalance(projection, "acct:cash:eur").naturalBalance).toBe("90");
    });

    test("skips drafts and rejected journals", () => {
        const projection = projectBalances({
            bookId: BOOK_ID,
            chart: CHART,
            journals: [
                postedJournal({ status: "DRAFT" }),
                postedJournal({ journalId: "journal-rejected", status: "REJECTED" }),
            ],
        });
        expect(projection.journalCount).toBe(0);
        expect(findAccountBalance(projection, "acct:cash:usd").naturalBalance).toBe("0");
    });

    test("rejects unbalanced posted journals", async () => {
        const broken = postedJournal();
        broken.lines[1].amount = "9";
        await expectCode(
            async () => projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [broken] }),
            ERROR_CODES.JOURNAL_UNBALANCED
        );
    });

    test("rejects journals from another ledger book", async () => {
        const foreign = postedJournal({ book: { bookId: "book:other" } });
        await expectCode(
            async () => projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [foreign] }),
            ERROR_CODES.ACCOUNT_BOOK_MISMATCH
        );
    });

    test("rejects lines that do not match their ledger account", async () => {
        const broken = postedJournal();
        broken.lines[0].currency = "EUR";
        broken.lines[0].denominationKey = "CURRENCY:EUR";
        broken.lines[1].currency = "EUR";
        broken.lines[1].denominationKey = "CURRENCY:EUR";
        await expectCode(
            async () => projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [broken] }),
            ERROR_CODES.ACCOUNT_DENOMINATION_MISMATCH
        );
    });

    test("applies posted journals incrementally and matches a full rebuild", async () => {
        const repository = new InMemoryPostingRepository();
        const service = createPostingService({ repository, clock: CLOCK });
        const first = await service.postJournal(command({ eventId: "incremental-a", amount: "100.125" }), { chart: CHART });
        const second = await service.postJournal(command({ eventId: "incremental-b", amount: "0.375" }), { chart: CHART });

        const firstProjection = applyJournalToProjection({
            bookId: BOOK_ID,
            chart: CHART,
            journal: first.journal,
        });
        const incremental = applyJournalToProjection({
            projection: firstProjection,
            bookId: BOOK_ID,
            chart: CHART,
            journal: second.journal,
        });
        const rebuilt = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: repository.journals() });

        expect(incremental.journalCount).toBe(2);
        expect(incremental.lineCount).toBe(4);
        expect(findAccountBalance(incremental, "acct:cash:usd").naturalBalance).toBe("100.5");
        expect(assertProjectionEqual(incremental, rebuilt)).toBe(true);
    });

    test("compares rebuilt projections and resolves account balances", () => {
        const first = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [postedJournal()] });
        const rebuilt = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [postedJournal()] });
        expect(assertProjectionEqual(first, rebuilt)).toBe(true);

        expect(findAccountBalance(first, "acct:cash:usd").naturalBalance).toBe("10");
        expect(findAccountBalance(first, "acct:missing")).toBeNull();

        const changed = projectBalances({ bookId: BOOK_ID, chart: CHART, journals: [] });
        expect(() => assertProjectionEqual(first, changed))
            .toThrow(expect.objectContaining({ code: ERROR_CODES.POSTING_INTEGRITY_VIOLATION }));
    });
});
