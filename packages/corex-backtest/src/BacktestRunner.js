"use strict";

const { BacktestContractError } = require("./errors");
const {
    validateBacktestRunRequest,
    validateStrategyPort,
    validateBacktestPorts,
} = require("./contracts");

/**
 * Abstract boundary for a backtest runner.
 *
 * BT-1 defines the contract only. BT-2 provides SimulationRunner.
 */
class BacktestRunner {
    constructor(ports) {
        this.ports = Object.freeze({ ...validateBacktestPorts(ports) });
    }

    /**
     * @param {object} input
     * @param {object} input.request BacktestRunRequest
     * @param {object} input.strategy StrategyPort
     * @param {AbortSignal} [input.signal] Optional cancellation signal
     * @returns {Promise<object>} BacktestReport
     */
    async run(input = {}) {
        if (!input || typeof input !== "object" || Array.isArray(input)) {
            throw new BacktestContractError(
                "INVALID_RUN_INPUT",
                "run() expects an object containing request, strategy and optional signal.",
                "input"
            );
        }
        const { request, strategy, signal } = input;
        validateBacktestRunRequest(request);
        validateStrategyPort(strategy);

        if (signal !== undefined && (
            !signal ||
            typeof signal !== "object" ||
            typeof signal.aborted !== "boolean" ||
            typeof signal.addEventListener !== "function"
        )) {
            throw new BacktestContractError(
                "INVALID_ABORT_SIGNAL",
                "signal must be an AbortSignal when supplied.",
                "signal"
            );
        }

        throw new BacktestContractError(
            "BACKTEST_RUNNER_NOT_IMPLEMENTED",
            "BacktestRunner is an abstract contract. Use the BT-2 SimulationRunner implementation."
        );
    }
}

module.exports = { BacktestRunner };