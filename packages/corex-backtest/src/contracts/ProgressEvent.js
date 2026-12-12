"use strict";

const STAGES = Object.freeze(["VALIDATING", "LOADING_DATA", "LOADING_STRATEGY", "SIMULATING", "ANALYSING", "PERSISTING", "COMPLETE"]);

function createProgressEvent(input = {}) {
  const event = {
    stage: input.stage || "VALIDATING",
    status: input.status || "RUNNING",
    pct: Number.isFinite(input.pct) ? Math.max(0, Math.min(100, input.pct)) : 0,
    barsProcessed: Number.isFinite(input.barsProcessed) ? Math.max(0, input.barsProcessed) : 0,
    terminal: input.terminal === true,
    retrying: input.retrying === true
  };
  if (!STAGES.includes(event.stage)) throw new TypeError(`Invalid progress stage: ${event.stage}`);
  return Object.freeze(event);
}

module.exports = { createProgressEvent, BACKTEST_STAGES: STAGES };
