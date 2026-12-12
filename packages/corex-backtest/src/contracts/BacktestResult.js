"use strict";

const STATUSES = Object.freeze(["SUCCEEDED", "FAILED", "CANCELLED"]);

function createBacktestResult(input = {}) {
  if (!STATUSES.includes(input.status)) throw new TypeError("Invalid backtest result status");
  if (!input.specHash || typeof input.specHash !== "string") throw new TypeError("specHash is required");
  return Object.freeze({
    resultVersion: 1,
    specHash: input.specHash,
    status: input.status,
    summary: input.summary || {},
    artifacts: Array.isArray(input.artifacts) ? input.artifacts.slice() : [],
    diagnostics: Array.isArray(input.diagnostics) ? input.diagnostics.slice() : []
  });
}

module.exports = { createBacktestResult, BACKTEST_RESULT_STATUSES: STATUSES };
