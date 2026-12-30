"use strict";

const { positionExposure, aggregateExposure, ERROR_CODES } = require("../index");

function expectCode(fn, code) {
    try { fn(); } catch (error) { expect(error.code).toBe(code); return; }
    throw new Error(`Expected ${code}`);
}

describe("corex-accounting exposure", () => {
    test("splits long and short exposure and aggregates gross/net", () => {
        const result = aggregateExposure({
            functionalCurrency: "USD",
            positions: [
                { instrumentId: "fx:EURUSD", symbol: "EURUSD", signedQuantity: "100", markPrice: "1.1", currency: "USD" },
                { instrumentId: "fx:GBPUSD", symbol: "GBPUSD", signedQuantity: "-50", markPrice: "1.2", currency: "USD" },
            ],
        });
        expect(result.grossExposure).toBe("170");
        expect(result.netExposure).toBe("50");
        expect(result.symbols.EURUSD.longQuantity).toBe("100");
        expect(result.symbols.GBPUSD.shortQuantity).toBe("50");
    });

    test("rejects incomplete exposure inputs", () => {
        expectCode(() => positionExposure({ symbol: "EURUSD", signedQuantity: "1", markPrice: "1", currency: "USD" }), ERROR_CODES.VALUATION_INVALID);
    });

    test("preserves exact decimal negative market value", () => {
        const result = positionExposure({ instrumentId: "fx:EURUSD", symbol: "EURUSD", signedQuantity: "-2.5", markPrice: "1.25", currency: "USD" });
        expect(result.netExposure).toBe("-3.125");
        expect(result.grossExposure).toBe("3.125");
    });
});