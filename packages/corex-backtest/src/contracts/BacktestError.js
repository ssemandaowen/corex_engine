"use strict";

const CODES = Object.freeze([
  "SPEC_INVALID",
  "PROVIDER_CONFIG_INVALID",
  "PROVIDER_UNAVAILABLE",
  "DATA_INVALID",
  "LIMIT_EXCEEDED",
  "CANCELLED",
  "STRATEGY_ERROR",
  "STRATEGY_NOT_FOUND",
  "STRATEGY_PIN_REQUIRED",
  "STRATEGY_PIN_MISMATCH",
  "STRATEGY_PARAMS_INVALID",
  "EXECUTION_ERROR",
  "PERSIST_FAILED",
  "INTERNAL_ERROR",
  "MARKET_CALENDAR_REQUIRED",
  "CONTRACT_CALENDAR_REQUIRED",
  "CONTRACT_TIMEFRAME_INVALID",
  "RANGE_MODE_INVALID",
  "RANGE_EMPTY"
]);

class BacktestError extends Error {
  constructor(code, message, options = {}) {
    if (!CODES.includes(code)) throw new TypeError(`Unknown backtest error code: ${code}`);
    super(String(message || code), options.cause ? { cause: options.cause } : undefined);
    this.name = "BacktestError";
    this.code = code;
    this.retryable = options.retryable === true;
    if (options.details !== undefined) this.details = options.details;
  }
}

module.exports = { BacktestError, BACKTEST_ERROR_CODES: CODES };
