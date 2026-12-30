"use strict";

const mockGetRuntime = jest.fn();
jest.mock("../core/runtime/RuntimeRegistry", () => ({
    get: (...args) => mockGetRuntime(...args),
}));

const signalProcessingEngine = require("../core/pipeline/SignalProcessingEngine");

function makeBroker({ equity = 10000, initialCash = 10000, hasPosition = true } = {}) {
    return {
        initialCash,
        getEquity: () => equity,
        getPositionSnapshot: () => ({
            positions: hasPosition ? { position: { side: "long" } } : {},
        }),
    };
}

describe("account-scoped risk profile enforcement", () => {
    beforeEach(() => mockGetRuntime.mockReset());

    test("uses the runtime-pinned account drawdown threshold to block new entries", () => {
        const broker = makeBroker({ equity: 9400, initialCash: 10000 });
        mockGetRuntime.mockReturnValue({
            runtimeId: "runtime-1",
            broker,
            riskSettingsSnapshot: {
                schemaVersion: 1,
                settingsVersion: 7,
                maxDrawdownPct: 5,
            },
        });

        const result = signalProcessingEngine.process(
            { intent: "ENTER", side: "long", symbol: "EURUSD" },
            { strategyId: "runtime-1" }
        );
        expect(result).toBeNull();
    });

    test("allows exits after the drawdown threshold is breached", () => {
        const broker = makeBroker({ equity: 9000, initialCash: 10000, hasPosition: true });
        mockGetRuntime.mockReturnValue({
            runtimeId: "runtime-2",
            broker,
            riskSettingsSnapshot: { schemaVersion: 1, settingsVersion: 2, maxDrawdownPct: 5 },
        });

        const result = signalProcessingEngine.validateForCommand({
            broker,
            runtimeId: "runtime-2",
            intent: { intent: "EXIT", side: "long", symbol: "EURUSD" },
        });
        expect(result).toEqual({
            accepted: true,
            signal: { intent: "EXIT", side: "long", symbol: "EURUSD" },
        });
    });

    test("uses the engine default when no account risk profile is pinned", () => {
        const broker = makeBroker({ equity: 9100, initialCash: 10000, hasPosition: false });
        mockGetRuntime.mockReturnValue({ runtimeId: "runtime-3", broker, riskSettingsSnapshot: null });
        expect(signalProcessingEngine.validateForCommand({
            broker,
            runtimeId: "runtime-3",
            intent: { intent: "ENTER", side: "long", symbol: "EURUSD" },
        })).toMatchObject({ accepted: true });
    });

    test("uses the persisted runtime allocation baseline instead of a generic broker default", () => {
        const broker = makeBroker({ equity: 24000, initialCash: 100000, hasPosition: false });
        mockGetRuntime.mockReturnValue({
            runtimeId: "runtime-5",
            broker,
            riskInitialAllocation: 25000,
            riskSettingsSnapshot: { maxDrawdownPct: 5 },
        });
        expect(signalProcessingEngine.validateForCommand({
            broker,
            runtimeId: "runtime-5",
            intent: { intent: "ENTER", side: "long", symbol: "EURUSD" },
        })).toMatchObject({ accepted: true });
    });

    test("fails closed for entries when authoritative equity is unavailable", () => {
        const broker = makeBroker({ equity: Number.NaN, initialCash: 10000, hasPosition: false });
        mockGetRuntime.mockReturnValue({ runtimeId: "runtime-4", broker, riskSettingsSnapshot: { maxDrawdownPct: 10 } });
        expect(signalProcessingEngine.validateForCommand({
            broker,
            runtimeId: "runtime-4",
            intent: { intent: "ENTER", side: "long", symbol: "EURUSD" },
        })).toBeNull();
    });
});
