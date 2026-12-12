"use strict";

const runtimeRegistry = require("../engine/core/runtime/RuntimeRegistry");

describe("RuntimeRegistry symbol identity", () => {
    const runtimeId = "symbol-normalization::BTC/USD::PAPER";

    afterEach(() => {
        runtimeRegistry.delete(runtimeId);
    });

    test("stores and matches provider-equivalent symbol formats canonically", () => {
        runtimeRegistry.set(runtimeId, {
            instance: {},
            broker: {},
            symbol: "BTC/USD",
            mode: "PAPER",
            userId: "symbol-normalization",
            strategyName: "symbol-normalization::BTC",
            actualState: "ACTIVE"
        });

        expect(runtimeRegistry.get(runtimeId).symbol).toBe("BTCUSD");
        expect(runtimeRegistry.forSymbol("BTCUSD")).toHaveLength(1);
        expect(runtimeRegistry.forSymbol("BTC/USD")).toHaveLength(1);
    });
});
