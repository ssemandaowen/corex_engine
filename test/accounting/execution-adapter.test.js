"use strict";

const { createLedgerBook } = require("../../packages/corex-accounting");
const {
    createAccountingExecutionAdapter,
    normalizeFillEvent,
    resolveAccountingInstrument,
} = require("../../engine/adapters/accounting/execution/adapter");
const { hashPayload } = require("../../engine/adapters/accounting/postgres/executionInboxRepository");

function makeBook(mode = "PAPER") {
    return createLedgerBook({
        bookId: "book_test_" + mode.toLowerCase(),
        userId: "user_test",
        tradingAccountId: mode === "LIVE" ? "cx_liv_123456789012345678901234" : "cx_pap_123456789012345678901234",
        mode,
        reportingCurrency: "USD",
        functionalCurrency: "USD",
    });
}

function makeHarness(overrides = {}) {
    const posted = [];
    const ensuredCharts = [];
    const queued = [];
    const repository = {
        ensureBook: jest.fn(async (input) => makeBook(input.mode)),
        ensureChart: jest.fn(async (chart) => ensuredCharts.push(chart)),
        insert: jest.fn(async (journal) => {
            posted.push(journal);
            return { journal, duplicate: false };
        }),
    };
    const inbox = {
        enqueue: jest.fn(async (event) => {
            queued.push(event);
            return { inbox_id: "inbox-1", status: "PENDING" };
        }),
        claimPending: jest.fn(async () => []),
        markPosted: jest.fn(async () => ({ status: "POSTED" })),
        markFailed: jest.fn(async () => ({ status: "FAILED" })),
        getStats: jest.fn(async () => ({ pending: 0, processing: 0, posted: 0, failed: 0 })),
    };
    const adapter = createAccountingExecutionAdapter({
        repository,
        inbox,
        clock: () => new Date("2026-12-12T08:00:00.000Z"),
        logger: { info() {}, warn() {}, error() {} },
        ...overrides,
    });
    return { adapter, repository, inbox, posted, ensuredCharts, queued };
}

function paperFill(overrides = {}) {
    return {
        userId: "user_test",
        accountId: "cx_pap_123456789012345678901234",
        runtimeId: "runtime_test",
        mode: "PAPER",
        symbol: "EURUSD",
        side: "BUY",
        quantity: "1000",
        price: "1.08500",
        commission: "0.25",
        executionId: "paper-order-1:fill:1",
        orderId: "paper-order-1",
        initialCash: "10000",
        accountCurrency: "USD",
        timestamp: "2026-12-12T07:59:00.000Z",
        ...overrides,
    };
}

describe("ACCOUNTING-A4 execution adapter", () => {
    test("deduplicates source fills independently of local receipt/fallback timestamps", () => {
        const first = normalizeFillEvent(paperFill({ timestamp: undefined }), () => new Date("2026-12-12T08:00:00.000Z"));
        const replay = normalizeFillEvent(paperFill({ timestamp: undefined }), () => new Date("2026-12-12T08:05:00.000Z"));
        expect(first.receivedAt).not.toBe(replay.receivedAt);
        expect(first.eventTime).not.toBe(replay.eventTime);
        expect(hashPayload(first)).toBe(hashPayload(replay));
        expect(hashPayload({ ...replay, price: "1.086" })).not.toBe(hashPayload(first));
    });

    test("requires stable account and execution identity before enqueue", () => {
        expect(() => normalizeFillEvent(paperFill({ executionId: null }), () => new Date()))
            .toThrow("ACCOUNTING_EXECUTION_ID_REQUIRED");
        expect(() => normalizeFillEvent(paperFill({ accountId: null }), () => new Date()))
            .toThrow("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
    });

    test("resolves only known FX/crypto instruments and rejects unverified symbols", () => {
        expect(resolveAccountingInstrument(paperFill()).assetClass).toBe("FX");
        expect(resolveAccountingInstrument(paperFill({ symbol: "BTCUSD" })).assetClass).toBe("CRYPTO");
        expect(() => resolveAccountingInstrument(paperFill({ symbol: "XAUUSD" })))
            .toThrow("ACCOUNTING_INSTRUMENT_METADATA_REQUIRED");
    });

    test("posts a paper opening balance once and a denomination-balanced FX fill", async () => {
        const { adapter, repository, posted, ensuredCharts } = makeHarness();
        const result = await adapter.postFill(normalizeFillEvent(paperFill(), () => new Date("2026-12-12T08:00:00.000Z")));

        expect(result.journal.eventType).toBe("TRADE_FILL");
        expect(result.journal.source).toMatchObject({ system: "PAPER", eventId: "paper-order-1:fill:1" });
        expect(result.journal.executionId).toBe("paper-order-1:fill:1");
        expect(repository.ensureBook).toHaveBeenCalledTimes(1);
        expect(repository.ensureChart).toHaveBeenCalledTimes(1);
        expect(ensuredCharts[0].map((account) => account.category)).toEqual(
            expect.arrayContaining(["CASH", "INVENTORY", "CLEARING", "FEES", "EQUITY"])
        );
        expect(posted).toHaveLength(2);
        expect(posted[0].eventType).toBe("OPENING_BALANCE");
        expect(posted[1].lines).toHaveLength(6);
        const totals = new Map();
        for (const line of result.journal.lines) {
            const key = line.currency ? "CURRENCY:" + line.currency : "ASSET:" + line.assetId;
            const total = totals.get(key) || { debit: 0, credit: 0 };
            total[line.direction.toLowerCase()] += Number(line.amount);
            totals.set(key, total);
        }
        for (const total of totals.values()) expect(total.debit).toBeCloseTo(total.credit, 10);
    });

    test("uses deterministic book, journal and idempotency identities for the same fill", async () => {
        const first = makeHarness();
        const second = makeHarness();
        const event = normalizeFillEvent(paperFill(), () => new Date("2026-12-12T08:00:00.000Z"));
        const a = await first.adapter.postFill(event);
        const b = await second.adapter.postFill(event);
        expect(a.journal.journalId).toBe(b.journal.journalId);
        expect(a.journal.idempotencyKey).toBe(b.journal.idempotencyKey);
        expect(a.journal.source.eventId).toBe(b.journal.source.eventId);
    });

    test("rejects LIVE fees without an explicit commission denomination", async () => {
        const { adapter, repository } = makeHarness();
        const event = normalizeFillEvent(paperFill({
            mode: "LIVE",
            environment: "LIVE",
            accountId: "cx_liv_123456789012345678901234",
            executionId: "broker-fill-1",
            initialCash: null,
            commission: "1.25",
            commissionCurrency: null,
        }), () => new Date("2026-12-12T08:00:00.000Z"));
        await expect(adapter.postFill(event)).rejects.toThrow("ACCOUNTING_COMMISSION_CURRENCY_REQUIRED");
        expect(repository.insert).not.toHaveBeenCalled();
    });

    test("does not invent an opening balance for LIVE books", async () => {
        const { adapter, posted } = makeHarness();
        const event = normalizeFillEvent(paperFill({
            mode: "LIVE",
            environment: "LIVE",
            accountId: "cx_liv_123456789012345678901234",
            executionId: "broker-fill-no-opening",
            initialCash: null,
            commission: "0",
            commissionCurrency: null,
        }), () => new Date("2026-12-12T08:00:00.000Z"));
        await adapter.postFill(event);
        expect(posted).toHaveLength(1);
        expect(posted[0].eventType).toBe("TRADE_FILL");
        expect(posted[0].book.mode).toBe("LIVE");
    });

    test("waits for an active inbox drain before stopping the worker", async () => {
        let releaseClaim;
        const claimPending = jest.fn(() => new Promise((resolve) => { releaseClaim = resolve; }));
        const inbox = {
            enqueue: jest.fn(),
            claimPending,
            markPosted: jest.fn(),
            markFailed: jest.fn(),
            getStats: jest.fn(),
        };
        const { adapter } = makeHarness({ inbox });
        const drain = adapter.drainPending();
        let stopped = false;
        const stop = adapter.stop().then(() => { stopped = true; });
        await Promise.resolve();
        expect(stopped).toBe(false);
        releaseClaim([]);
        await Promise.all([drain, stop]);
        expect(stopped).toBe(true);
    });

    test("retains a fill in the durable inbox before attempting asynchronous posting", async () => {
        const { adapter, inbox } = makeHarness();
        const result = await adapter.handleFill(paperFill());
        expect(result).toMatchObject({ accepted: true, inboxId: "inbox-1", status: "PENDING" });
        expect(inbox.enqueue).toHaveBeenCalledTimes(1);
        expect(inbox.enqueue.mock.calls[0][0].sourceEventId).toBe("paper-order-1:fill:1");
    });
});
