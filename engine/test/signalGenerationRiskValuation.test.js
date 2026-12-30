"use strict";

const signalGenerationEngine = require("../core/pipeline/SignalGenerationEngine");
const { bus, EVENTS } = require("../../events/bus");

describe("signal-generation accounting valuation guard", () => {
    afterEach(() => jest.restoreAllMocks());

    test("blocks entries with unavailable equity without calculating drawdown from null", () => {
        const emit = jest.spyOn(bus, "emit");
        const runtimeId = "user-a::UnavailableValuation::EURUSD::PAPER";
        const entry = {
            userId: "user-a",
            symbol: "EURUSD",
            riskInitialAllocation: 10000,
            broker: { getEquity: () => null, initialCash: 10000 },
            instance: { params: {}, currentBar: null, timeframe: "1m" },
        };
        const signal = { intent: "ENTER", side: "long", symbol: "EURUSD", quantity: 1 };

        const result = signalGenerationEngine._postProcess(
            runtimeId,
            signal,
            { time: 1 },
            { seqNum: 1 },
            entry
        );

        expect(result).toBeNull();
        expect(emit).toHaveBeenCalledWith(
            EVENTS.SYSTEM.LOG,
            expect.objectContaining({
                meta: expect.objectContaining({
                    source: "POST_PROCESS_RISK",
                    reason: "VALUATION_UNAVAILABLE",
                }),
            }),
            { userId: "user-a" }
        );
    });
});
