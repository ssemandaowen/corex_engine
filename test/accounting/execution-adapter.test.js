"use strict";

const { createLedgerBook, projectBalances, deriveLotsFromJournals } = require("../../packages/corex-accounting");
const {
    createAccountingExecutionAdapter,
    normalizeFillEvent,
    resolveAccountingInstrument,
} = require("../../engine/adapters/accounting/execution/adapter");
const { hashPayload } = require("../../engine/adapters/accounting/postgres/executionInboxRepository");

function makeBook(mode = "PAPER", backtestRunId = null) {
    return createLedgerBook({
        bookId: mode === "BACKTEST" ? "book_test_backtest_" + backtestRunId : "book_test_" + mode.toLowerCase(),
        userId: "user_test",
        tradingAccountId: mode === "BACKTEST" ? null : (mode === "LIVE" ? "cx_liv_123456789012345678901234" : "cx_pap_123456789012345678901234"),
        backtestRunId: mode === "BACKTEST" ? backtestRunId : null,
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
        ensureBook: jest.fn(async (input) => makeBook(input.mode, input.backtestRunId)),
        ensureChart: jest.fn(async (chart) => ensuredCharts.push(chart)),
        findBookByTradingAccount: jest.fn(async (accountId, mode) =>
            posted.some((journal) => journal.book.mode === mode) ? makeBook(mode) : null
        ),
        findBookByBacktestRun: jest.fn(async (backtestRunId) =>
            posted.some((journal) => journal.book.backtestRunId === backtestRunId) ? makeBook("BACKTEST", backtestRunId) : null
        ),
        insert: jest.fn(async (journal) => {
            const existing = posted.find((item) => item.journalId === journal.journalId);
            if (existing) return { journal: existing, duplicate: true };
            posted.push(journal);
            return { journal, duplicate: false };
        }),
        getBookSnapshot: jest.fn(async ({ mode }) => {
            const book = makeBook(mode);
            const chartById = new Map();
            for (const account of ensuredCharts.flat()) chartById.set(account.ledgerAccountId, account);
            const chart = Array.from(chartById.values());
            return {
                book,
                chart,
                projection: projectBalances({
                    bookId: book.bookId,
                    chart,
                    journals: posted.filter((item) => item.book.bookId === book.bookId),
                }),
                projectionVersion: posted.length,
                lastPostedAt: posted[posted.length - 1]?.postedAt || null,
            };
        }),
        getBacktestSnapshot: jest.fn(async ({ backtestRunId }) => {
            const book = makeBook("BACKTEST", backtestRunId);
            const chartById = new Map();
            for (const account of ensuredCharts.flat()) chartById.set(account.ledgerAccountId, account);
            const chart = Array.from(chartById.values());
            return {
                book,
                chart,
                projection: projectBalances({
                    bookId: book.bookId,
                    chart,
                    journals: posted.filter((item) => item.book.bookId === book.bookId),
                }),
                projectionVersion: posted.length,
                lastPostedAt: posted[posted.length - 1]?.postedAt || null,
            };
        }),
        getLotsForBook: jest.fn(async ({ bookId, inventoryAccountId }) =>
            deriveLotsFromJournals({
                journals: posted.filter((item) => item.book.bookId === bookId),
                inventoryAccountId,
            })
        ),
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
            expect.arrayContaining(["CASH", "INVENTORY", "CLEARING", "FEES", "REALIZED_PNL", "EQUITY"])
        );
        expect(posted).toHaveLength(2);
        expect(posted[0].eventType).toBe("OPENING_BALANCE");
        expect(posted[1].lines).toHaveLength(4);
        expect(posted[1].lines.some((line) => line.currency === "USD" && line.amount === "1085")).toBe(false);
        const totals = new Map();
        for (const line of result.journal.lines) {
            const key = line.currency ? "CURRENCY:" + line.currency : "ASSET:" + line.assetId;
            const total = totals.get(key) || { debit: 0, credit: 0 };
            total[line.direction.toLowerCase()] += Number(line.amount);
            totals.set(key, total);
        }
        for (const total of totals.values()) expect(total.debit).toBeCloseTo(total.credit, 10);
    });

    test("initializes a PAPER book and derives its account state from the journal projection", async () => {
        const { adapter, posted } = makeHarness();
        const account = "cx_pap_123456789012345678901234";
        const initial = await adapter.ensurePaperAccount({
            userId: "user_test",
            tradingAccountId: account,
            initialCash: "10000",
            accountCurrency: "USD",
            reportingCurrency: "USD",
            symbol: "EURUSD",
            leverage: "20",
        });

        expect(initial).toMatchObject({
            accountId: account,
            mode: "PAPER",
            balance: "10000",
            equity: "10000",
            openCount: 0,
            valuationStatus: "FRESH",
        });
        expect(posted.map((journal) => journal.eventType)).toEqual(["OPENING_BALANCE"]);

        await adapter.updatePriceObservation({
            userId: "user_test",
            tradingAccountId: account,
            mode: "PAPER",
            instrumentId: "fx:EURUSD",
            price: "1.1",
            currency: "USD",
            observedAt: "2026-12-12T08:01:00.000Z",
            source: "test-feed",
            leverage: "20",
        });
        await adapter.postFill(normalizeFillEvent(paperFill(), () => new Date("2026-12-12T08:02:00.000Z")));
        const snapshot = await adapter.getAccountSnapshot({
            userId: "user_test",
            tradingAccountId: account,
            mode: "PAPER",
            leverage: "20",
        });

        expect(snapshot.positions.EURUSD).toMatchObject({
            side: "long",
            quantity: "1000",
            markPrice: "1.1",
            marketValue: "1100",
        });
        expect(snapshot.balance).toBe("9999.75");
        expect(snapshot.equity).toBe("10014.75");
        expect(snapshot.valuationStatus).toBe("FRESH");
    });

    test("creates a PAPER ledger book at account creation without requiring an instrument", async () => {
        const { adapter, posted, ensuredCharts } = makeHarness();
        const input = {
            userId: "user_test",
            tradingAccountId: "cx_pap_123456789012345678901234",
            initialCash: "50000",
            accountCurrency: "USD",
            reportingCurrency: "USD",
        };
        const created = await adapter.ensurePaperAccount(input);
        const reopened = await adapter.ensurePaperAccount({ ...input, initialCash: "100000" });

        expect(created).toMatchObject({ balance: "50000", equity: "50000", openCount: 0 });
        expect(reopened).toMatchObject({ balance: "50000", equity: "50000", openCount: 0 });
        const margin = await adapter.evaluateOrderMargin({
            userId: "user_test",
            tradingAccountId: "cx_pap_123456789012345678901234",
            mode: "PAPER",
            quantity: "1000",
            price: "1.1",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "BUY",
            leverage: "100",
        });
        expect(margin).toMatchObject({
            allowed: true,
            additionalMargin: "22",
            projectedUsedMargin: "22",
            availableAfterOrder: "49978",
        });
        expect(posted).toHaveLength(1);
        expect(posted[0].eventType).toBe("OPENING_BALANCE");
        expect(ensuredCharts[0].map((account) => account.category)).toEqual(["CASH", "EQUITY"]);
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

    test("automatically marks a cached PAPER price stale after the configured observation age", async () => {
        const { adapter } = makeHarness();
        const event = normalizeFillEvent(paperFill(), () => new Date("2026-12-12T08:00:00.000Z"));
        await adapter.postFill(event);
        const snapshot = await adapter.updatePriceObservation({
            userId: "user_test",
            tradingAccountId: "cx_pap_123456789012345678901234",
            mode: "PAPER",
            instrumentId: "fx:EURUSD",
            price: "1.1",
            currency: "USD",
            observedAt: "2026-12-12T07:57:00.000Z",
            source: "test-feed"
        });

        expect(snapshot.equity).toBeNull();
        expect(snapshot.valuationStatus).toBe("STALE");
        expect(snapshot.positions.EURUSD.valuationStatus).toBe("STALE");
    });

    test("derives a fresh FX conversion observation from an FX market-price update", async () => {
        const { adapter, repository } = makeHarness();
        repository.getBookSnapshot.mockImplementation(async ({ mode }) => {
            const book = makeBook(mode);
            return {
                book,
                chart: [],
                projection: {
                    bookId: book.bookId,
                    accounts: [{ category: "CASH", currency: "EUR", naturalBalance: "100" }],
                    journalCount: 0,
                    lineCount: 0
                },
                projectionVersion: 0,
                lastPostedAt: null
            };
        });

        const snapshot = await adapter.updatePriceObservation({
            userId: "user_test",
            tradingAccountId: "cx_pap_123456789012345678901234",
            mode: "PAPER",
            instrumentId: "fx:EURUSD",
            price: "1.1",
            currency: "USD",
            observedAt: "2026-12-12T07:59:30.000Z",
            source: "test-fx-feed"
        });

        expect(snapshot.equity).toBe("110");
        expect(snapshot.valuationStatus).toBe("FRESH");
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

    test("creates a run-scoped BACKTEST book and opening balance without a trading account", async () => {
        const { adapter, posted, repository } = makeHarness();
        const snapshot = await adapter.ensureBacktestRun({
            userId: "user_test",
            backtestRunId: "bt-run-ledger-1",
            initialCash: "10000",
            accountCurrency: "USD",
            reportingCurrency: "USD"
        });

        expect(repository.findBookByBacktestRun).toHaveBeenCalledWith("bt-run-ledger-1");
        expect(repository.ensureBook).toHaveBeenCalledWith(expect.objectContaining({
            userId: "user_test",
            tradingAccountId: null,
            backtestRunId: "bt-run-ledger-1",
            mode: "BACKTEST"
        }));
        expect(posted).toHaveLength(1);
        expect(posted[0]).toMatchObject({ eventType: "OPENING_BALANCE", source: { system: "BACKTEST" } });
        expect(posted[0].book).toMatchObject({ mode: "BACKTEST", tradingAccountId: null, backtestRunId: "bt-run-ledger-1" });
        expect(snapshot).toBeTruthy();
    });

    test("posts BACKTEST fills directly to their run ledger and bypasses the account execution inbox", async () => {
        const { adapter, inbox, posted } = makeHarness();
        await adapter.ensureBacktestRun({ userId: "user_test", backtestRunId: "bt-run-ledger-2", initialCash: "10000" });

        const result = await adapter.handleFill({
            userId: "user_test",
            mode: "BACKTEST",
            backtestRunId: "bt-run-ledger-2",
            executionId: "bt-run-ledger-2:1",
            symbol: "EURUSD",
            side: "BUY",
            quantity: "1000",
            price: "1.1",
            commission: "0",
            accountCurrency: "USD",
            timestamp: "2026-12-12T08:00:00.000Z"
        });

        expect(result).toMatchObject({ accepted: true, status: "POSTED", backtestRunId: "bt-run-ledger-2" });
        expect(inbox.enqueue).not.toHaveBeenCalled();
        expect(posted).toHaveLength(2);
        expect(posted[1]).toMatchObject({ eventType: "TRADE_FILL", source: { system: "BACKTEST", eventId: "bt-run-ledger-2:1" } });
        expect(posted[1].book.tradingAccountId).toBeNull();
    });

    test("retains a fill in the durable inbox before attempting asynchronous posting", async () => {
        const { adapter, inbox } = makeHarness();
        const result = await adapter.handleFill(paperFill());
        expect(result).toMatchObject({ accepted: true, inboxId: "inbox-1", status: "PENDING" });
        expect(inbox.enqueue).toHaveBeenCalledTimes(1);
        expect(inbox.enqueue.mock.calls[0][0].sourceEventId).toBe("paper-order-1:fill:1");
    });
});
