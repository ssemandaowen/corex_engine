"use strict";

const { createAccountingExecutionAdapter } = require("../adapters/accounting/execution/adapter");

function makeRepository(overrides = {}) {
    const book = {
        bookId: "book-1",
        userId: "user-1",
        tradingAccountId: "cx_pap_abc",
        mode: "PAPER",
        functionalCurrency: "USD",
        reportingCurrency: "USD",
    };
    const chart = [
        { ledgerAccountId: "cash-usd", bookId: "book-1", type: "ASSET", category: "CASH", currency: "USD", name: "USD cash" },
        { ledgerAccountId: "opening-equity-usd", bookId: "book-1", type: "EQUITY", category: "EQUITY", currency: "USD", name: "USD opening equity" },
    ];
    const projection = {
        bookId: "book-1",
        accounts: [
            { ledgerAccountId: "cash-usd", category: "CASH", currency: "USD", naturalBalance: "1000" },
            { ledgerAccountId: "opening-equity-usd", category: "EQUITY", currency: "USD", naturalBalance: "1000" },
        ],
        journalCount: 1,
        lineCount: 2,
    };
    return {
        getBookSnapshot: jest.fn(async () => ({
            book,
            chart,
            projection,
            projectionVersion: 1,
            lastPostedAt: "2026-12-14T00:00:00.000Z",
        })),
        insert: jest.fn(async (journal) => ({ journal, duplicate: false })),
        listCashMovementsForBook: jest.fn(async () => [{
            journalId: "jrn-history",
            eventType: "DEPOSIT",
            eventTime: "2026-12-14T00:00:00.000Z",
            postedAt: "2026-12-14T00:00:01.000Z",
            traceId: "bank-ref-history",
            source: { eventId: "cash-history" },
            lines: [{ amount: "25", currency: "USD", description: "Manual funding" }],
        }]),
        ...overrides,
    };
}

function makeAdapter(repository) {
    return createAccountingExecutionAdapter({
        repository,
        inbox: { getStats: jest.fn(() => ({})) },
        clock: () => new Date("2026-12-14T00:00:00.000Z"),
    });
}

describe("account cash movement posting", () => {
    test("posts a balanced, idempotent DEPOSIT journal to the account ledger", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);

        const result = await adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "DEPOSIT",
            amount: "250.50",
            currency: "USD",
            reason: "Manual funding",
            reference: "bank-ref-1",
            idempotencyKey: "deposit-event-0001",
        });

        const journal = repository.insert.mock.calls[0][0];
        expect(result).toMatchObject({
            journalId: expect.any(String),
            ledgerBookId: "book-1",
            eventType: "DEPOSIT",
            amount: "250.5",
            currency: "USD",
            duplicate: false,
        });
        expect(journal.eventType).toBe("DEPOSIT");
        expect(journal.source.system).toBe("COREX");
        expect(journal.lines.map((line) => line.journalLineId)).toEqual([
            journal.journalId + ".1",
            journal.journalId + ".2",
        ]);
        expect(journal.lines).toEqual([
            expect.objectContaining({ ledgerAccountId: "cash-usd", direction: "DEBIT", amount: "250.5", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: "opening-equity-usd", direction: "CREDIT", amount: "250.5", currency: "USD" }),
        ]);
    });

    test("assigns a distinct primary account cash chart when an instrument cash account also exists", async () => {
        const baseRepository = makeRepository();
        const repository = {
            ...baseRepository,
            getBookSnapshot: jest.fn(async (...args) => {
                const state = await baseRepository.getBookSnapshot(...args);
                return {
                    ...state,
                    chart: [
                        { ledgerAccountId: "instrument-quote-cash", bookId: "book-1", type: "ASSET", category: "CASH", currency: "USD", name: "USD cash" },
                        { ledgerAccountId: "account-functional-cash", bookId: "book-1", type: "ASSET", category: "CASH", currency: "USD", name: "USD account cash" },
                        { ledgerAccountId: "opening-equity-usd", bookId: "book-1", type: "EQUITY", category: "EQUITY", currency: "USD", name: "USD opening equity" },
                    ],
                };
            }),
        };
        const adapter = makeAdapter(repository);

        await adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "DEPOSIT",
            amount: "100",
            currency: "USD",
            reason: "Manual funding",
            idempotencyKey: "deposit-primary-cash-001",
        });

        const journal = repository.insert.mock.calls[0][0];
        expect(journal.lines[0].ledgerAccountId).toBe("account-functional-cash");
        expect(journal.lines[0].journalLineId).toBe(journal.journalId + ".1");
    });

    test("posts WITHDRAWAL as the exact reverse cash/equity movement", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);

        await adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "WITHDRAWAL",
            amount: "200",
            currency: "USD",
            reason: "Manual withdrawal",
            idempotencyKey: "withdraw-event-0001",
        });

        const journal = repository.insert.mock.calls[0][0];
        expect(journal.eventType).toBe("WITHDRAWAL");
        expect(journal.lines).toEqual([
            expect.objectContaining({ ledgerAccountId: "opening-equity-usd", direction: "DEBIT", amount: "200", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: "cash-usd", direction: "CREDIT", amount: "200", currency: "USD" }),
        ]);
    });

    test("blocks withdrawals above available cash", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);
        await expect(adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "WITHDRAWAL",
            amount: "1000.01",
            currency: "USD",
            reason: "Too much",
            idempotencyKey: "withdraw-event-0002",
        })).rejects.toThrow("ACCOUNTING_WITHDRAWAL_EXCEEDS_CASH");
        expect(repository.insert).not.toHaveBeenCalled();
    });

    test("allows a margin-safe withdrawal from functional account cash when net book cash is negative", async () => {
        const repository = makeRepository({
            getBookSnapshot: jest.fn(async () => ({
                book: {
                    bookId: "book-1",
                    userId: "user-1",
                    tradingAccountId: "cx_pap_abc",
                    mode: "PAPER",
                    functionalCurrency: "USD",
                    reportingCurrency: "USD",
                },
                chart: [
                    { ledgerAccountId: "settlement-cash-usd", bookId: "book-1", type: "ASSET", category: "CASH", currency: "USD", name: "USD cash" },
                    { ledgerAccountId: "account-cash-usd", bookId: "book-1", type: "ASSET", category: "CASH", currency: "USD", name: "USD account cash" },
                    { ledgerAccountId: "opening-equity-usd", bookId: "book-1", type: "EQUITY", category: "EQUITY", currency: "USD", name: "USD opening equity" },
                    { ledgerAccountId: "btc-inventory", bookId: "book-1", type: "ASSET", category: "INVENTORY", currency: null, assetId: "INSTRUMENT:crypto:BTCUSD", instrumentId: "crypto:BTCUSD", name: "BTCUSD inventory" },
                ],
                projection: {
                    bookId: "book-1",
                    accounts: [
                        { ledgerAccountId: "settlement-cash-usd", category: "CASH", currency: "USD", naturalBalance: "0" },
                        { ledgerAccountId: "account-cash-usd", category: "CASH", currency: "USD", naturalBalance: "100000" },
                        { ledgerAccountId: "opening-equity-usd", category: "EQUITY", currency: "USD", naturalBalance: "-100000" },
                        { ledgerAccountId: "btc-inventory", category: "INVENTORY", instrumentId: "crypto:BTCUSD", naturalBalance: "3" },
                    ],
                    journalCount: 4,
                    lineCount: 14,
                },
                projectionVersion: 4,
                lastPostedAt: "2026-12-14T10:40:00.000Z",
            })),
            getLotsForBook: jest.fn(async () => [{
                lotId: "legacy-test-btc-lot",
                ledgerAccountId: "btc-inventory",
                instrumentId: "crypto:BTCUSD",
                positionId: "crypto:BTCUSD",
                side: "LONG",
                quantity: "3",
                remainingQuantity: "3",
                unitCost: "45000",
                currency: "USD",
                quoteCurrency: "USD",
                status: "OPEN",
                acquiredAt: "2026-12-14T10:00:00.000Z",
            }]),
        });
        const adapter = makeAdapter(repository);

        const snapshot = await adapter.updatePriceObservation({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            mode: "PAPER",
            instrumentId: "crypto:BTCUSD",
            price: "46865.56",
            currency: "USD",
            source: "test-market-data",
            leverage: "100",
        });

        expect(snapshot).toMatchObject({
            balance: "100000",
            equity: "105596.68",
            usedMargin: "35149.17",
            availableMargin: "70447.51",
        });
        expect(Number(snapshot.marginLevel)).toBeCloseTo(600.84878, 5);

        await adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "WITHDRAWAL",
            amount: "100",
            currency: "USD",
            reason: "Manual withdrawal",
            idempotencyKey: "withdraw-margin-safe-0001",
            leverage: "100",
        });

        const journal = repository.insert.mock.calls[0][0];
        expect(journal.eventType).toBe("WITHDRAWAL");
        expect(journal.lines).toEqual([
            expect.objectContaining({ ledgerAccountId: "opening-equity-usd", direction: "DEBIT", amount: "100", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: "account-cash-usd", direction: "CREDIT", amount: "100", currency: "USD" }),
        ]);

        await expect(adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "WITHDRAWAL",
            amount: "96947",
            currency: "USD",
            reason: "Would breach margin floor",
            idempotencyKey: "withdraw-margin-floor-0001",
            leverage: "100",
        })).rejects.toThrow("ACCOUNTING_WITHDRAWAL_EXCEEDS_AVAILABLE_MARGIN");
        expect(repository.insert).toHaveBeenCalledTimes(1);
    });

    test("rejects a currency that does not match the account ledger denomination", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);
        await expect(adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "DEPOSIT",
            amount: "50",
            currency: "EUR",
            reason: "Wrong currency",
            idempotencyKey: "deposit-event-0002",
        })).rejects.toThrow("ACCOUNTING_CURRENCY_UNSUPPORTED");
        expect(repository.insert).not.toHaveBeenCalled();
    });

    test("rejects invalid and unscoped movement commands", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);
        await expect(adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            eventType: "DEPOSIT",
            amount: "-10",
            currency: "USD",
            reason: "Invalid amount",
            idempotencyKey: "deposit-event-0003",
        })).rejects.toThrow("ACCOUNTING_CASH_MOVEMENT_AMOUNT_INVALID");
        await expect(adapter.postCashMovement({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            mode: "LIVE",
            eventType: "DEPOSIT",
            amount: "10",
            currency: "USD",
            reason: "Live is disabled",
            idempotencyKey: "deposit-event-0004",
        })).rejects.toThrow("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
        expect(repository.insert).not.toHaveBeenCalled();
    });

    test("returns a bounded, secret-free cash movement history for the owned ledger book", async () => {
        const repository = makeRepository();
        const adapter = makeAdapter(repository);
        const movements = await adapter.getCashMovements({
            userId: "user-1",
            tradingAccountId: "cx_pap_abc",
            mode: "PAPER",
            limit: 20,
        });
        expect(repository.listCashMovementsForBook).toHaveBeenCalledWith({
            bookId: "book-1",
            limit: 20,
        });
        expect(movements).toEqual([{
            journalId: "jrn-history",
            eventType: "DEPOSIT",
            amount: "25",
            currency: "USD",
            reason: "Manual funding",
            reference: "bank-ref-history",
            eventTime: "2026-12-14T00:00:00.000Z",
            postedAt: "2026-12-14T00:00:01.000Z",
            sourceEventId: "cash-history",
        }]);
    });
});
