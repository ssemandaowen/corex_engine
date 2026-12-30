"use strict";

const {
    getExecutionModeCapabilities,
    assertExecutionModeAvailable
} = require("../services/executionModeCapabilities");

describe("execution mode capabilities", () => {
    test("exposes PAPER only and identifies the LIVE denial reason", () => {
        expect(getExecutionModeCapabilities()).toEqual({
            availableModes: ["PAPER"],
            defaultMode: "PAPER",
            disabledModes: [{ mode: "LIVE", reasonCode: "LIVE_EXECUTION_DISABLED" }]
        });
    });

    test("accepts PAPER case-insensitively", () => {
        expect(assertExecutionModeAvailable("paper")).toBe("PAPER");
    });

    test("rejects LIVE with the authoritative execution denial code", () => {
        expect(() => assertExecutionModeAvailable("live"))
            .toThrow("LIVE_EXECUTION_DISABLED");
    });

    test("rejects unknown modes instead of silently coercing to PAPER", () => {
        expect(() => assertExecutionModeAvailable("SIMULATED"))
            .toThrow("EXECUTION_MODE_INVALID");
    });
});
