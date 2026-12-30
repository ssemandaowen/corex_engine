"use strict";

const { MODES } = require("@config/constants");
const { LIVE_EXECUTION_DISABLED } = require("../core/execution/ExecutionAuthority");

function getExecutionModeCapabilities() {
    return Object.freeze({
        availableModes: Object.freeze([MODES.PAPER]),
        defaultMode: MODES.PAPER,
        disabledModes: Object.freeze([
            Object.freeze({
                mode: MODES.LIVE,
                reasonCode: LIVE_EXECUTION_DISABLED
            })
        ])
    });
}

function assertExecutionModeAvailable(mode) {
    const normalized = String(mode || "").trim().toUpperCase();
    if (normalized === MODES.LIVE) {
        const error = new Error(LIVE_EXECUTION_DISABLED);
        error.code = LIVE_EXECUTION_DISABLED;
        throw error;
    }
    if (normalized !== MODES.PAPER) {
        const error = new Error("EXECUTION_MODE_INVALID");
        error.code = "EXECUTION_MODE_INVALID";
        throw error;
    }
    return MODES.PAPER;
}

module.exports = {
    getExecutionModeCapabilities,
    assertExecutionModeAvailable
};
