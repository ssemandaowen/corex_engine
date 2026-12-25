"use strict";

const { assetMarginRequirement, aggregateAssetMargin, ERROR_CODES } = require("../index");

function fxInstrument(overrides = {}) {
    return {
        instrumentId: "fx:EURUSD",
        symbol: "EURUSD",
        assetClass: "FX",
        baseCurrency: "EUR",
        quoteCurrency: "USD",
        settlementCurrency: "USD",
        quantityPrecision: 2,
        pricePrecision: 5,
        contractSize: "100000",
        initialMarginRate: "0.05",
        maintenanceMarginRate: "0.025",
        venue: "test-venue",
        marginScheduleId: "test-fx-margin-v1",
        ...overrides,
    };
}

function expectCode(fn, code) {
    try { fn(); } catch (error) { expect(error.code).toBe(code); return; }
    throw new Error(`Expected ${code}`);
}

describe("corex-accounting instrument-aware margin", () => {
    test("calculates FX initial and maintenance margin from the explicit venue schedule", () => {
        const result = assetMarginRequirement({
            instrument: fxInstrument(),
            quantity: "100",
            markPrice: "1.1",
            functionalCurrency: "USD",
        });
        expect(result.notional).toBe("11000000");
        expect(result.initialMargin).toBe("550000");
        expect(result.maintenanceMargin).toBe("275000");
        expect(result.marginScheduleId).toBe("test-fx-margin-v1");
    });

    test("fails closed when the instrument has no explicit margin schedule", () => {
        expectCode(() => assetMarginRequirement({
            instrument: fxInstrument({ initialMarginRate: null, maintenanceMarginRate: null }),
            quantity: "2",
            markPrice: "40000",
        }), ERROR_CODES.MARGIN_UNAVAILABLE);
    });

    test("aggregates margins by instrument and requires fresh price observations", () => {
        const result = aggregateAssetMargin({
            functionalCurrency: "USD",
            instruments: { "fx:EURUSD": fxInstrument() },
            priceObservations: {
                "fx:EURUSD": { instrumentId: "fx:EURUSD", price: "1.1", status: "FRESH" },
            },
            positions: [{ instrumentId: "fx:EURUSD", signedQuantity: "100" }],
        });
        expect(result.status).toBe("AVAILABLE");
        expect(result.initialMargin).toBe("550000");
        expect(result.maintenanceMargin).toBe("275000");
        expect(result.byInstrument["fx:EURUSD"].initialMargin).toBe("550000");
    });

    test("rejects unsupported asset classes", () => {
        expectCode(() => assetMarginRequirement({
            instrument: fxInstrument({ assetClass: "COMMODITY" }),
            quantity: "1",
            markPrice: "100",
        }), ERROR_CODES.INSTRUMENT_INVALID);
    });
});