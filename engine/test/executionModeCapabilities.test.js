"use strict";

const { getExecutionModeCapabilities, assertExecutionModeAvailable } = require("../services/executionModeCapabilities");

describe("execution mode capabilities", () => {
    test("keeps LIVE disabled while PAPER and BACKTEST remain available", () => {
        expect(getExecutionModeCapabilities()).toEqual({
            availableModes: ["PAPER", "BACKTEST"],
            defaultMode: "PAPER",
            disabledModes: ["LIVE"],
        });
        expect(assertExecutionModeAvailable("paper")).toBe("PAPER");
        expect(assertExecutionModeAvailable("BACKTEST")).toBe("BACKTEST");
        expect(() => assertExecutionModeAvailable("LIVE")).toThrow("LIVE_EXECUTION_DISABLED");
    });

    test("rejects unknown execution modes", () => {
        expect(() => assertExecutionModeAvailable("SIMULATION")).toThrow("EXECUTION_MODE_UNSUPPORTED");
    });
});
