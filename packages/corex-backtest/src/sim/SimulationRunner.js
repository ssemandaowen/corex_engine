"use strict";

const { performance } = require("node:perf_hooks");
const { BacktestError } = require("../contracts/BacktestError");
const { createProgressEvent } = require("../contracts/ProgressEvent");
const { MetricsAccumulator } = require("../analytics/MetricsAccumulator");

function abortIfNeeded(signal) {
  if (signal && signal.aborted) {
    throw new BacktestError("CANCELLED", "Backtest cancelled", { retryable: false });
  }
}

function readBar(chunk, index, symbol) {
  const packet = { symbol };
  for (const key of ["time", "open", "high", "low", "close", "volume"]) {
    const values = chunk[key];
    if (!values) {
      throw new BacktestError("DATA_INVALID", `Missing ${key} values in simulation chunk`, {
        retryable: false,
        details: { index, field: key }
      });
    }
    const value = values[index];
    if (key === "volume" && Number.isNaN(value)) {
      packet.volume = null;
      continue;
    }
    if (!Number.isFinite(value)) {
      throw new BacktestError("DATA_INVALID", `Invalid ${key} value in simulation chunk`, {
        retryable: false,
        details: { index, field: key }
      });
    }
    packet[key] = value;
  }
  return Object.freeze(packet);
}

class SimulationRunner {
  constructor(options = {}) {
    this.now = options.now || (() => performance.now());
    this.yieldControl = options.yieldControl || (() => new Promise((resolve) => setImmediate(resolve)));
  }

  async run({ spec, barSource, strategy, broker, signal, progress, metrics }) {
    if (!spec || !barSource || typeof barSource.chunks !== "function") throw new TypeError("spec and BarSource are required");
    if (!strategy || typeof strategy.evaluateBar !== "function") throw new TypeError("Strategy adapter must implement evaluateBar(bar)");
    if (!broker || typeof broker.onBar !== "function" || typeof broker.execute !== "function" || typeof broker.getEquity !== "function") {
      throw new TypeError("Broker adapter must implement onBar(), execute() and getEquity()");
    }

    const accumulator = metrics || new MetricsAccumulator({
      initialCapital: spec.account.initialCapital,
      barsPerYear: spec.market.barsPerYear
    });
    const batchSize = spec.limits.batchSize;
    const maxBars = spec.limits.maxBars;
    const budgetMs = spec.limits.barBudgetMs;
    const maxStrikes = spec.limits.barBudgetStrikes;
    let barsProcessed = 0;
    let slowStreak = 0;
    let lastProgressAt = 0;
    let lastStage = null;

    const emit = async (stage, pct, status = "RUNNING", terminal = false) => {
      const now = this.now();
      if (stage !== lastStage && lastStage !== null) lastProgressAt = 0;
      if (terminal || stage !== lastStage || now - lastProgressAt >= 250) {
        await progress(createProgressEvent({ stage, pct, status, barsProcessed, terminal }));
        lastProgressAt = now;
        lastStage = stage;
      }
    };

    try {
      abortIfNeeded(signal);
      await emit("SIMULATING", 0);
      for await (const chunk of barSource.chunks({ signal })) {
        abortIfNeeded(signal);
        if (!chunk || !Number.isInteger(chunk.length) || chunk.length < 0) {
          throw new BacktestError("DATA_INVALID", "BarSource yielded an invalid chunk", { retryable: false });
        }
        for (let index = 0; index < chunk.length; index += 1) {
          abortIfNeeded(signal);
          if (barsProcessed >= maxBars) {
            throw new BacktestError("LIMIT_EXCEEDED", "Backtest maxBars limit exceeded", {
              retryable: false,
              details: { maxBars, barsProcessed }
            });
          }
          const packet = readBar(chunk, index, spec.market.symbol);
          await broker.onBar(packet);

          const startedAt = this.now();
          let intent;
          try {
            intent = await strategy.evaluateBar(packet);
          } catch (cause) {
            throw new BacktestError("STRATEGY_ERROR", "Strategy evaluation failed", {
              retryable: false,
              cause,
              details: { bar: barsProcessed + 1, time: packet.time }
            });
          }
          const elapsed = this.now() - startedAt;
          if (elapsed > budgetMs) {
            slowStreak += 1;
            if (slowStreak >= maxStrikes) {
              throw new BacktestError("LIMIT_EXCEEDED", "Strategy exceeded its per-bar execution budget", {
                retryable: false,
                details: { bar: barsProcessed + 1, elapsedMs: elapsed, budgetMs, strikes: slowStreak }
              });
            }
          } else {
            slowStreak = 0;
          }

          if (intent) {
            const intents = Array.isArray(intent) ? intent : [intent];
            for (const action of intents) {
              if (!action) continue;
              if (!action || typeof action !== "object" || Array.isArray(action)) {
                throw new BacktestError("STRATEGY_ERROR", "Strategy adapter returned an invalid execution intent", {
                  retryable: false,
                  details: { bar: barsProcessed + 1, time: packet.time }
                });
              }
              try {
                await broker.execute(action, packet);
              } catch (cause) {
                throw new BacktestError("EXECUTION_ERROR", "Broker rejected a strategy execution request", {
                  retryable: false,
                  cause,
                  details: { bar: barsProcessed + 1, time: packet.time, intent: action.intent || null }
                });
              }
            }
          }

          let equity;
          try {
            equity = await broker.getEquity();
          } catch (cause) {
            throw new BacktestError("INTERNAL_ERROR", "Unable to read mark-to-market equity", { retryable: false, cause });
          }
          accumulator.updateBar({ time: packet.time, equity });
          barsProcessed += 1;

          if (barsProcessed % batchSize === 0) {
            await emit("SIMULATING", Math.min(99, (barsProcessed / maxBars) * 100));
            await this.yieldControl();
            abortIfNeeded(signal);
          }
        }
      }
      if (barsProcessed === 0) throw new BacktestError("DATA_INVALID", "No bars were available for simulation", { retryable: false });

      const trades = typeof broker.getTrades === "function" ? await broker.getTrades() : [];
      for (const trade of trades || []) {
        accumulator.updateTrade({
          netProfit: Number(trade.netProfit ?? trade.profit),
          commission: Number(trade.commission ?? trade.commissionPaid ?? 0)
        });
      }
      await emit("ANALYSING", 99);
      return Object.freeze({
        barsProcessed,
        metrics: accumulator.snapshot(),
        trades: trades || []
      });
    } catch (error) {
      if (error instanceof BacktestError) throw error;
      if (signal && signal.aborted) throw new BacktestError("CANCELLED", "Backtest cancelled", { retryable: false, cause: error });
      throw new BacktestError("INTERNAL_ERROR", error.message || "Backtest simulation failed", { retryable: false, cause: error });
    }
  }
}

module.exports = { SimulationRunner };
