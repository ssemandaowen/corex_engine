"use strict";

const { buildAccountSnapshot, evaluateOrderMargin } = require("../index");

const BOOK = {
    bookId: "book-paper-1",
    tradingAccountId: "account-paper-1",
    mode: "PAPER",
    functionalCurrency: "USD",
};

const FX_MARGIN_INSTRUMENT = {
    instrumentId: "fx:EURUSD",
    symbol: "EURUSD",
    assetClass: "FX",
    baseCurrency: "EUR",
    quoteCurrency: "USD",
    settlementCurrency: "USD",
    quantityPrecision: 2,
    pricePrecision: 5,
    contractSize: "1",
    initialMarginRate: "0.1",
    maintenanceMarginRate: "0.05",
    venue: "test-venue",
    marginScheduleId: "test-margin-v1",
};

function projection(overrides = {}) {
    return {
        bookId: BOOK.bookId,
        journalCount: 2,
        lineCount: 8,
        accounts: [
            { category: "CASH", currency: "USD", naturalBalance: "900" },
            { category: "INVENTORY", instrumentId: "fx:EURUSD", naturalBalance: "100" },
        ],
        ...overrides,
    };
}

describe("corex-accounting account snapshot", () => {
    test("derives cash, marked inventory, equity and margin from the projection", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection(),
            priceObservations: [{
                instrumentId: "fx:EURUSD",
                price: "1.1",
                currency: "USD",
                observedAt: "2026-12-13T10:00:00.000Z",
                source: "test-market-data",
                status: "FRESH",
            }],
            leverage: "20",
        });

        expect(snapshot).toMatchObject({
            accountId: "account-paper-1",
            mode: "PAPER",
            currency: "USD",
            balance: "900",
            equity: "1010",
            usedMargin: "5.5",
            availableMargin: "1004.5",
            openCount: 1,
            valuationStatus: "FRESH",
        });
        expect(snapshot.positions.EURUSD).toMatchObject({
            side: "long",
            quantity: "100",
            signedQuantity: "100",
            markPrice: "1.1",
            marketValue: "110",
            entryPrice: null,
            unrealizedPnl: null,
        });
        expect(Object.isFrozen(snapshot)).toBe(true);
    });

    test("populates entry price and unrealized PnL from open lots", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection(),
            lots: [{ instrumentId: "fx:EURUSD", status: "OPEN", remainingQuantity: "100", unitCost: "1.0" }],
            priceObservations: [{ instrumentId: "fx:EURUSD", price: "1.1", currency: "USD", observedAt: "2026-12-13T10:00:00.000Z", source: "test-market-data", status: "FRESH" }],
            leverage: "20",
        });
        expect(snapshot.positions.EURUSD.entryPrice).toBe("1");
        expect(snapshot.positions.EURUSD.unrealizedPnl).toBe("10");
        expect(snapshot.totalUnrealized).toBe("10");
    });

    test("computes negative unrealized PnL for a short position", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection({ accounts: [{ category: "INVENTORY", instrumentId: "fx:EURUSD", naturalBalance: "-100" }] }),
            lots: [{ instrumentId: "fx:EURUSD", status: "OPEN", remainingQuantity: "100", unitCost: "1.0" }],
            priceObservations: [{ instrumentId: "fx:EURUSD", price: "1.1", currency: "USD", observedAt: "2026-12-13T10:00:00.000Z", source: "test-market-data", status: "FRESH" }],
        });
        expect(snapshot.positions.EURUSD.entryPrice).toBe("1");
        expect(snapshot.positions.EURUSD.unrealizedPnl).toBe("-10");
        expect(snapshot.totalUnrealized).toBe("-10");
    });

    test("does not invent equity when an open position has no fresh market price", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection(),
            priceObservations: [],
        });

        expect(snapshot.balance).toBe("900");
        expect(snapshot.equity).toBeNull();
        expect(snapshot.usedMargin).toBeNull();
        expect(snapshot.valuationStatus).toBe("MISSING");
        expect(snapshot.positions.EURUSD.valuationStatus).toBe("MISSING");
    });

    test("converts non-functional cash only with an explicit fresh FX rate", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection({
                accounts: [
                    { category: "CASH", currency: "EUR", naturalBalance: "100" },
                ],
            }),
            fxRateObservations: [{
                baseCurrency: "EUR",
                quoteCurrency: "USD",
                rate: "1.08",
                observedAt: "2026-12-13T10:00:00.000Z",
                source: "test-fx",
                status: "FRESH",
            }],
        });

        expect(snapshot.balance).toBeNull();
        expect(snapshot.cashByCurrency.EUR).toBe("100");
        expect(snapshot.equity).toBe("108");
        expect(snapshot.valuationStatus).toBe("FRESH");
    });

    test("evaluates additional margin with exact decimal arithmetic", () => {
        const snapshot = {
            currency: "USD",
            functionalCurrency: "USD",
            equity: "1000.00",
            usedMargin: "100.00",
            availableMargin: "900.00",
        };
        const allowed = evaluateOrderMargin({
            snapshot,
            instrument: FX_MARGIN_INSTRUMENT,
            quantity: "2.5",
            price: "100.00",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "BUY",
            leverage: "10",
        });
        const denied = evaluateOrderMargin({
            snapshot: { ...snapshot, equity: "120.00", usedMargin: "100.00", availableMargin: "20.00" },
            instrument: FX_MARGIN_INSTRUMENT,
            quantity: "2.5",
            price: "100.00",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "BUY",
            leverage: "10",
        });

        expect(allowed).toMatchObject({
            allowed: true,
            additionalMargin: "25",
            projectedUsedMargin: "125",
            availableAfterOrder: "875",
        });
        expect(denied).toMatchObject({
            allowed: false,
            reason: "INSUFFICIENT_MARGIN",
            additionalMargin: "25",
            projectedUsedMargin: "125",
            availableAfterOrder: "-5",
        });
    });

    test("fails closed when equity or FX conversion is unavailable", () => {
        expect(evaluateOrderMargin({
            snapshot: { currency: "USD", functionalCurrency: "USD", equity: null, usedMargin: null, availableMargin: null },
            instrument: FX_MARGIN_INSTRUMENT,
            quantity: "1",
            price: "100",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "BUY",
        })).toMatchObject({
            allowed: false,
            reason: "ACCOUNTING_VALUATION_UNAVAILABLE",
        });
        expect(evaluateOrderMargin({
            snapshot: { currency: "USD", functionalCurrency: "USD", equity: "1000", usedMargin: "0", availableMargin: "1000" },
            instrument: { ...FX_MARGIN_INSTRUMENT, baseCurrency: "GBP", quoteCurrency: "EUR", settlementCurrency: "EUR" },
            quantity: "1",
            price: "100",
            quoteCurrency: "EUR",
            symbol: "EURUSD",
            side: "BUY",
        })).toMatchObject({
            allowed: false,
            reason: "ACCOUNTING_MARGIN_UNAVAILABLE",
        });
    });

    test("allows risk-reducing orders even when the account is below margin", () => {
        const result = evaluateOrderMargin({
            snapshot: {
                currency: "USD",
                functionalCurrency: "USD",
                equity: "10",
                usedMargin: "100",
                availableMargin: "-90",
            },
            instrument: FX_MARGIN_INSTRUMENT,
            openLots: [{ instrumentId: "fx:EURUSD", side: "LONG", remainingQuantity: "5" }],
            quantity: "2",
            price: "100",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "SELL",
            leverage: "10",
        });

        expect(result).toMatchObject({
            allowed: true,
            additionalMargin: "0",
            projectedUsedMargin: "80",
            availableAfterOrder: "-70",
        });
    });

    test("checks the new short exposure when an order flips a long position", () => {
        const result = evaluateOrderMargin({
            snapshot: {
                currency: "USD",
                functionalCurrency: "USD",
                equity: "100",
                usedMargin: "50",
                availableMargin: "50",
            },
            instrument: FX_MARGIN_INSTRUMENT,
            openLots: [{ instrumentId: "fx:EURUSD", side: "LONG", remainingQuantity: "5" }],
            quantity: "7",
            price: "100",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "SELL",
            leverage: "10",
        });

        expect(result).toMatchObject({
            allowed: true,
            additionalMargin: "20",
            releasedMargin: "50",
            projectedUsedMargin: "20",
            availableAfterOrder: "80",
        });
    });

    test("rejects a position flip when the new exposure exceeds available margin", () => {
        const result = evaluateOrderMargin({
            snapshot: {
                currency: "USD",
                functionalCurrency: "USD",
                equity: "10",
                usedMargin: "50",
                availableMargin: "-40",
            },
            instrument: FX_MARGIN_INSTRUMENT,
            openLots: [{ instrumentId: "fx:EURUSD", side: "LONG", remainingQuantity: "5" }],
            quantity: "7",
            price: "100",
            quoteCurrency: "USD",
            symbol: "EURUSD",
            side: "SELL",
            leverage: "10",
        });

        expect(result).toMatchObject({
            allowed: false,
            reason: "INSUFFICIENT_MARGIN",
            additionalMargin: "20",
            releasedMargin: "50",
            projectedUsedMargin: "20",
            availableAfterOrder: "-10",
        });
    });

    test("ages a formerly FRESH price into STALE when its maximum age is exceeded", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection(),
            priceObservations: [{
                instrumentId: "fx:EURUSD",
                price: "1.1",
                currency: "USD",
                observedAt: "2026-12-13T10:00:00.000Z",
                source: "test-market-data",
                status: "FRESH",
            }],
            maxObservationAgeMs: 60000,
            now: new Date("2026-12-13T10:02:00.000Z")
        });

        expect(snapshot.equity).toBeNull();
        expect(snapshot.valuationStatus).toBe("STALE");
        expect(snapshot.positions.EURUSD.valuationStatus).toBe("STALE");
    });

    test("marks cash valuation STALE when its only FX conversion rate has expired", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection({ accounts: [{ category: "CASH", currency: "EUR", naturalBalance: "100" }] }),
            fxRateObservations: [{
                baseCurrency: "EUR",
                quoteCurrency: "USD",
                rate: "1.08",
                observedAt: "2026-12-13T10:00:00.000Z",
                source: "test-fx",
                status: "FRESH",
            }],
            maxObservationAgeMs: 60000,
            now: new Date("2026-12-13T10:02:00.000Z")
        });

        expect(snapshot.equity).toBeNull();
        expect(snapshot.valuationStatus).toBe("STALE");
    });

    test("marks stale observations unavailable instead of using them as current equity", () => {
        const snapshot = buildAccountSnapshot({
            book: BOOK,
            projection: projection(),
            priceObservations: [{
                instrumentId: "fx:EURUSD",
                price: "1.1",
                currency: "USD",
                observedAt: "2026-12-13T10:00:00.000Z",
                source: "test-market-data",
                status: "STALE",
            }],
        });

        expect(snapshot.equity).toBeNull();
        expect(snapshot.valuationStatus).toBe("STALE");
    });
});
