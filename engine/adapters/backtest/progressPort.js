"use strict";

/**
 * Progress port for the package backtest runner.
 *
 * The package emits contract progress events (`stage`, `status`, `pct`,
 * `barsProcessed`, `terminal`). The engine/worker instead consumes legacy
 * stage names and the `{stage, message, pct, ts, runtimeId}` shape. This
 * adapter is the single translation boundary between the two; it never
 * changes the package contract.
 */

const STAGE_MAP = Object.freeze({
    VALIDATING: "INITIALIZING",
    LOADING_DATA: "FETCH_START",
    LOADING_STRATEGY: "STRATEGY_COMPILER_INIT",
    SIMULATING: "SIMULATING",
    ANALYSING: "ANALYZING_RESULTS",
    PERSISTING: "SAVING_REPORT",
    COMPLETE: "ANALYSIS_COMPLETE"
});

const STAGE_MESSAGES = Object.freeze({
    INITIALIZING: "Validating backtest configuration...",
    FETCH_START: "Loading market data...",
    STRATEGY_COMPILER_INIT: "Loading strategy...",
    SIMULATING: "Simulating bars...",
    ANALYZING_RESULTS: "Analysing results...",
    SAVING_REPORT: "Saving backtest report...",
    ANALYSIS_COMPLETE: "Backtest complete."
});

function messageFor(event) {
    if (event.status === "CANCELLED") return "Backtest cancelled.";
    if (event.status === "FAILED") return "Backtest failed.";
    if (event.terminal && event.status === "SUCCEEDED") return "Backtest complete.";
    if (event.stage === "SIMULATING" && event.barsProcessed > 0) {
        return `Simulating bars... ${event.barsProcessed} processed`;
    }
    const stage = STAGE_MAP[event.stage] || event.stage;
    return STAGE_MESSAGES[stage] || String(event.stage || "RUNNING");
}

/**
 * Map one package progress event to the legacy worker event shape.
 */
function toLegacyProgress(event, { runtimeId = null, now = Date.now } = {}) {
    const status = String(event?.status || "RUNNING").toUpperCase();
    let stage = STAGE_MAP[event?.stage] || String(event?.stage || "RUNNING");
    if (event?.terminal) {
        if (status === "CANCELLED") stage = "CANCELLED";
        else if (status === "FAILED") stage = "ERROR";
        else stage = "ANALYSIS_COMPLETE";
    }
    return {
        stage,
        message: messageFor({ ...event, status }),
        pct: Number.isFinite(Number(event?.pct)) ? Number(event.pct) : null,
        ts: now(),
        ...(runtimeId ? { runtimeId } : {})
    };
}

/**
 * @param {object} options
 * @param {(event: object) => void} options.onProgress - legacy worker progress sink
 * @param {string} [options.runtimeId]
 */
function createProgressPort({ onProgress, runtimeId = null } = {}) {
    if (typeof onProgress !== "function") {
        throw new TypeError("createProgressPort requires an onProgress(event) function");
    }
    return Object.freeze({
        async emit(event) {
            try {
                onProgress(toLegacyProgress(event, { runtimeId }));
            } catch {
                // Progress is best-effort; a UI sink must never fail a run.
            }
        }
    });
}

module.exports = { createProgressPort, toLegacyProgress, STAGE_MAP };
