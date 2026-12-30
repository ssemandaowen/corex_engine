"use strict";

const { assetMarginRequirement, aggregateAssetMargin, ASSET_MARGIN_RATES, ERROR_CODES } = require("../index");

function expectCode(fn, code) {
    try { fn(); } catch (error) { expect(error.code).toBe(code); return; }
    throw new Error(`Expected ${code}`);
}

describe("corex-accounting asset margin", () => {
    test("calculates FX initial and maintenance margin with contract size", () => {
        const result = assetMarginRequirement({ assetClass: "FX", quantity: "100", markPrice: "1.1", contractSize: "100000" });
        expect(result.notional).toBe("11000000");
        expect(result.initialMargin).toBe("550000");
        expect(result.maintenanceMargin).toBe("275000");
    });

    test("uses crypto defaults when no override is supplied", () => {
        const result = assetMarginRequirement({ assetClass: "CRYPTO", quantity: "2", markPrice: "40000", contractSize: "1" });
        expect(result.initialMargin).toBe("40000");
        expect(result.maintenanceMargin).toBe("24000");
        expect(ASSET_MARGIN_RATES.CRYPTO.initial).toBe("0.50");
    });

    test("aggregates margins by asset class", () => {
        const result = aggregateAssetMargin({
            instrumentDefaults: {
                "fx:EURUSD": { assetClass: "FX", contractSize: "100000" },
            },
            positions: [{ instrumentId: "fx:EURUSD", quantity: "100", markPrice: "1.1" }],
        });
        expect(result.initialMargin).toBe("550000");
        expect(result.maintenanceMargin).toBe("275000");
        expect(result.byAssetClass.FX.initialMargin).toBe("550000");
    });

    test("rejects unsupported asset classes", () => {
        expectCode(() => assetMarginRequirement({ assetClass: "COMMODITY", quantity: "1", markPrice: "100" }), ERROR_CODES.VALUATION_INVALID);
    });
});