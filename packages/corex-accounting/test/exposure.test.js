"use strict";

const { positionExposure, aggregateExposure, ERROR_CODES } = require("../index");

function fxInstrument(instrumentId, symbol) {
    return {
        instrumentId,
        symbol,
        assetClass: "FX",
        baseCurrency: symbol.slice(0, 3),
        quoteCurrency: "USD",
        settlementCurrency: "USD",
        quantityPrecision: 2,
        pricePrecision: 5,
        contractSize: "1",
    };
}

describe("corex-accounting exposure", () => {
    test("splits long and short exposure and aggregates gross/net", () => {
        const instruments = {
            "fx:EURUSD": fxInstrument("fx:EURUSD", "EURUSD"),
            "fx:GBPUSD": fxInstrument("fx:GBPUSD", "GBPUSD"),
        };
        const result = aggregateExposure({
            functionalCurrency: "USD",
            instruments,
            priceObservations: {
                "fx:EURUSD": { instrumentId: "fx:EURUSD", price: "1.1", status: "FRESH" },
                "fx:GBPUSD": { instrumentId: "fx:GBPUSD", price: "1.2", status: "FRESH" },
            },
            positions: [
                { instrumentId: "fx:EURUSD", signedQuantity: "100" },
                { instrumentId: "fx:GBPUSD", signedQuantity: "-50" },
            ],
        });
        expect(result.grossExposure).toBe("170");
        expect(result.netExposure).toBe("50");
        expect(result.byInstrument["fx:EURUSD"].longQuantity).toBe("100");
        expect(result.byInstrument["fx:GBPUSD"].shortQuantity).toBe("50");
    });

    test("rejects incomplete exposure inputs", () => {
        expect(() => positionExposure({
            instrument: fxInstrument("fx:EURUSD", "EURUSD"),
            signedQuantity: "1",
        })).toThrow();
    });

    test("preserves exact decimal negative market value", () => {
        const result = positionExposure({
            instrument: fxInstrument("fx:EURUSD", "EURUSD"),
            signedQuantity: "-2.5",
            markPrice: "1.25",
            functionalCurrency: "USD",
        });
        expect(result.netExposure).toBe("-3.125");
        expect(result.grossExposure).toBe("3.125");
    });
});