"use strict";

const { BacktestContractError } = require("./errors");

/**
 * Abstract source of normalized OHLCV bars.
 * Implementations are supplied by the application layer.
 */
class BarSource {
    async loadBars() {
        throw new BacktestContractError(
            "BAR_SOURCE_NOT_IMPLEMENTED",
            "BarSource.loadBars() must be implemented by an injected adapter."
        );
    }
}

module.exports = { BarSource };
