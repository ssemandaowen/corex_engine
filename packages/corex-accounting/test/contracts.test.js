"use strict";

const {
    ERROR_CODES,
    resolveCurrency,
    isSupportedCurrency,
    createCurrency,
    createInstrument,
    assertInstrumentQuantity,
    assertInstrumentPrice,
    createLedgerBook,
    assertAccountScope,
} = require("../index");

function expectCode(fn, code) {
    try {
        fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

const PAPER_ACCOUNT = "cx_pap_01hx8m3v9k";

describe("corex-accounting currency and instrument contracts", () => {
    test("resolves ISO currency metadata and rejects unknown currencies", () => {
        expect(resolveCurrency("usd")).toMatchObject({ code: "USD", minorUnits: 2 });
        expect(resolveCurrency("UGX")).toMatchObject({ code: "UGX", minorUnits: 0 });
        expect(isSupportedCurrency("ugx")).toBe(true);
        expect(isSupportedCurrency("xyz")).toBe(false);
        expectCode(() => resolveCurrency("ZZZ"), ERROR_CODES.CURRENCY_UNKNOWN);
    });

    test("creates explicit immutable currency metadata", () => {
        const currency = createCurrency({ code: "usd", name: "US Dollar", minorUnits: 2 });
        expect(currency).toEqual({ code: "USD", name: "US Dollar", minorUnits: 2 });
        expect(Object.isFrozen(currency)).toBe(true);
    });

    test("builds an FX instrument with base and quote denomination", () => {
        const instrument = createInstrument({
            instrumentId: "fx:EURUSD",
            symbol: "eurusd",
            assetClass: "fx",
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            quantityPrecision: 2,
            pricePrecision: 5,
            contractSize: "100000",
            tickSize: "0.00001",
        });
        expect(instrument).toMatchObject({
            instrumentId: "fx:EURUSD",
            symbol: "EURUSD",
            assetClass: "FX",
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            settlementCurrency: "USD",
            contractSize: "100000",
            tickSize: "0.00001",
        });
        expect(Object.isFrozen(instrument)).toBe(true);
    });

    test("rejects FX instruments whose settlement is not the quote currency", () => {
        expectCode(() => createInstrument({
            instrumentId: "fx:EURUSD",
            symbol: "EURUSD",
            assetClass: "FX",
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            settlementCurrency: "UGX",
            quantityPrecision: 2,
            pricePrecision: 5,
        }), ERROR_CODES.INSTRUMENT_INVALID);
    });

    test("requires distinct FX base and quote currencies", () => {
        expectCode(() => createInstrument({
            instrumentId: "fx:USDUSD",
            symbol: "USDUSD",
            assetClass: "FX",
            baseCurrency: "USD",
            quoteCurrency: "USD",
            quantityPrecision: 2,
            pricePrecision: 5,
        }), ERROR_CODES.INSTRUMENT_INVALID);
    });

    test("builds crypto and equity instruments with explicit settlement currency", () => {
        const crypto = createInstrument({
            instrumentId: "crypto:BTCUSD",
            symbol: "BTCUSD",
            assetClass: "CRYPTO",
            settlementCurrency: "USD",
            baseAssetId: "BTC",
            quantityPrecision: 8,
            pricePrecision: 2,
        });
        expect(crypto.baseCurrency).toBeNull();
        expect(crypto.quoteCurrency).toBeNull();
        expect(crypto.settlementCurrency).toBe("USD");

        const equity = createInstrument({
            instrumentId: "equity:AAPL",
            symbol: "AAPL",
            assetClass: "EQUITY",
            settlementCurrency: "USD",
            baseAssetId: "AAPL",
            quantityPrecision: 0,
            pricePrecision: 2,
        });
        expect(equity.assetClass).toBe("EQUITY");
    });

    test("rejects unsupported asset classes and precision outside the contract", () => {
        expectCode(() => createInstrument({
            instrumentId: "other:X",
            symbol: "X",
            assetClass: "COMMODITY",
            settlementCurrency: "USD",
            quantityPrecision: 2,
            pricePrecision: 2,
        }), ERROR_CODES.INSTRUMENT_INVALID);
        expectCode(() => createInstrument({
            instrumentId: "crypto:BTCUSD",
            symbol: "BTCUSD",
            assetClass: "CRYPTO",
            settlementCurrency: "USD",
            quantityPrecision: 19,
            pricePrecision: 2,
        }), ERROR_CODES.VALIDATION_FAILED);
    });

    test("validates quantity and price against instrument precision", () => {
        const instrument = createInstrument({
            instrumentId: "crypto:BTCUSD",
            symbol: "BTCUSD",
            assetClass: "CRYPTO",
            settlementCurrency: "USD",
            baseAssetId: "BTC",
            quantityPrecision: 8,
            pricePrecision: 2,
        });
        expect(assertInstrumentQuantity("0.12345678", instrument)).toBe("0.12345678");
        expect(assertInstrumentPrice("64000.10", instrument)).toBe("64000.1");
        expectCode(() => assertInstrumentQuantity("0.123456789", instrument), ERROR_CODES.PRECISION_EXCEEDED);
        expectCode(() => assertInstrumentPrice("64000.123", instrument), ERROR_CODES.PRECISION_EXCEEDED);
    });
});

describe("corex-accounting ledger book identity", () => {
    test("defaults reporting and functional currency to USD", () => {
        const book = createLedgerBook({
            bookId: "book:paper:main",
            userId: "user-1",
            tradingAccountId: PAPER_ACCOUNT,
            mode: "paper",
        });
        expect(book).toEqual({
            bookId: "book:paper:main",
            userId: "user-1",
            tradingAccountId: PAPER_ACCOUNT,
            mode: "PAPER",
            reportingCurrency: "USD",
            functionalCurrency: "USD",
            backtestRunId: null,
        });
        expect(Object.isFrozen(book)).toBe(true);
    });

    test("supports a configurable reporting currency while keeping functional currency explicit", () => {
        const book = createLedgerBook({
            bookId: "book:paper:ugx",
            userId: "user-1",
            tradingAccountId: PAPER_ACCOUNT,
            mode: "PAPER",
            reportingCurrency: "UGX",
            functionalCurrency: "USD",
        });
        expect(book.reportingCurrency).toBe("UGX");
        expect(book.functionalCurrency).toBe("USD");
    });

    test("isolates a BACKTEST book by run and refuses a trading account", () => {
        const book = createLedgerBook({
            bookId: "book:bt:run-1",
            userId: "user-1",
            mode: "BACKTEST",
            backtestRunId: "run-1",
        });
        expect(book.tradingAccountId).toBeNull();
        expect(book.backtestRunId).toBe("run-1");

        expectCode(() => createLedgerBook({
            bookId: "book:bt:run-2",
            userId: "user-1",
            mode: "BACKTEST",
            tradingAccountId: PAPER_ACCOUNT,
            backtestRunId: "run-2",
        }), ERROR_CODES.BOOK_SCOPE_INVALID);
    });

    test("requires a backtest run id for BACKTEST books", () => {
        expectCode(() => createLedgerBook({
            bookId: "book:bt:run-3",
            userId: "user-1",
            mode: "BACKTEST",
        }), ERROR_CODES.IDENTITY_INVALID);
    });

    test("rejects unknown modes and non-CoreX trading account identities", () => {
        expectCode(() => createLedgerBook({
            bookId: "book:x",
            userId: "user-1",
            tradingAccountId: PAPER_ACCOUNT,
            mode: "DEMO",
        }), ERROR_CODES.MODE_INVALID);
        expectCode(() => createLedgerBook({
            bookId: "book:y",
            userId: "user-1",
            tradingAccountId: "broker-account-123",
            mode: "LIVE",
        }), ERROR_CODES.IDENTITY_INVALID);
    });

    test("refuses to mix a book with another owner or account", () => {
        const book = createLedgerBook({
            bookId: "book:paper:main",
            userId: "user-1",
            tradingAccountId: PAPER_ACCOUNT,
            mode: "PAPER",
        });
        expect(assertAccountScope({ userId: "user-1", tradingAccountId: PAPER_ACCOUNT, book })).toBe(true);
        expectCode(() => assertAccountScope({
            userId: "user-2",
            tradingAccountId: PAPER_ACCOUNT,
            book,
        }), ERROR_CODES.BOOK_SCOPE_INVALID);
        expectCode(() => assertAccountScope({
            userId: "user-1",
            tradingAccountId: "cx_pap_other",
            book,
        }), ERROR_CODES.BOOK_SCOPE_INVALID);
    });
});
