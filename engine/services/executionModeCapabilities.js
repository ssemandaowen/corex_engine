"use strict";

const AVAILABLE_MODES = Object.freeze(["PAPER", "BACKTEST"]);
const DISABLED_MODES = Object.freeze(["LIVE"]);

function getExecutionModeCapabilities() {
    return {
        availableModes: [...AVAILABLE_MODES],
        defaultMode: "PAPER",
        disabledModes: [...DISABLED_MODES],
    };
}

function assertExecutionModeAvailable(value) {
    const mode = String(value || "").trim().toUpperCase();
    if (AVAILABLE_MODES.includes(mode)) return mode;
    const error = new Error(mode === "LIVE" ? "LIVE_EXECUTION_DISABLED" : "EXECUTION_MODE_UNSUPPORTED");
    error.code = mode === "LIVE" ? "LIVE_EXECUTION_DISABLED" : "EXECUTION_MODE_UNSUPPORTED";
    throw error;
}

module.exports = { getExecutionModeCapabilities, assertExecutionModeAvailable };
