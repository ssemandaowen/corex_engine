"use strict";

const { createAccountingPostgresRepository } = require("../../engine/adapters/accounting/postgres/repository");

describe("accounting valuation observation persistence", () => {
    test("upserts and reloads a price observation with canonical instrument metadata", async () => {
        const calls = [];
        const postgres = {
            query: jest.fn(async (sql, params) => {
                calls.push({ sql, params });
                if (sql.includes("INSERT INTO accounting_valuation_observations")) {
                    return { rows: [{
                        instrument_id: "fx:EURUSD",
                        price: "1.085",
                        quote_currency: "USD",
                        instrument_metadata: { instrumentId: "fx:EURUSD", assetClass: "FX" },
                        observed_at: new Date("2026-12-24T09:00:00.000Z"),
                        source: "test-feed",
                        status: "FRESH",
                    }] };
                }
                return { rows: [{
                    instrument_id: "fx:EURUSD",
                    price: "1.085",
                    quote_currency: "USD",
                    instrument_metadata: { instrumentId: "fx:EURUSD", assetClass: "FX" },
                    observed_at: new Date("2026-12-24T09:00:00.000Z"),
                    source: "test-feed",
                    status: "FRESH",
                }] };
            }),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const saved = await repository.upsertPriceObservation({
            bookId: "book-paper-test",
            instrumentId: "fx:EURUSD",
            price: "1.085",
            currency: "USD",
            instrumentMetadata: { instrumentId: "fx:EURUSD", assetClass: "FX" },
            observedAt: "2026-12-24T09:00:00.000Z",
            source: "test-feed",
        });
        const loaded = await repository.getPriceObservations({ bookId: "book-paper-test" });
        expect(saved).toMatchObject({ instrumentId: "fx:EURUSD", price: "1.085", currency: "USD", status: "FRESH" });
        expect(loaded).toMatchObject([{
            instrumentId: "fx:EURUSD",
            price: "1.085",
            currency: "USD",
            instrumentMetadata: { assetClass: "FX" },
        }]);
        expect(calls[0].sql).toContain("ON CONFLICT (ledger_book_id, instrument_id) DO UPDATE");
    });

    test("upserts and reloads an FX conversion observation", async () => {
        const postgres = {
            query: jest.fn(async (sql) => ({
                rows: [{
                    base_currency: "EUR",
                    quote_currency: "USD",
                    rate: "1.085",
                    observed_at: new Date("2026-12-24T09:00:00.000Z"),
                    source: "test-fx",
                    status: "FRESH",
                }],
            })),
        };
        const repository = createAccountingPostgresRepository({ postgres });
        const saved = await repository.upsertFxRateObservation({
            bookId: "book-paper-test",
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            rate: "1.085",
            observedAt: "2026-12-24T09:00:00.000Z",
            source: "test-fx",
        });
        const loaded = await repository.getFxRateObservations({ bookId: "book-paper-test" });
        expect(saved).toMatchObject({ baseCurrency: "EUR", quoteCurrency: "USD", rate: "1.085" });
        expect(loaded).toMatchObject([{ baseCurrency: "EUR", quoteCurrency: "USD", rate: "1.085" }]);
    });
});