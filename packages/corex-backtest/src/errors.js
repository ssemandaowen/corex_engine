"use strict";

class BacktestContractError extends Error {
    constructor(code, message, field = null) {
        super(message);
        this.name = "BacktestContractError";
        this.code = code;
        this.field = field;
    }
}

module.exports = { BacktestContractError };