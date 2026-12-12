"use strict";

const { resolveSpec } = require("./spec/resolveSpec");
const { assertPorts } = require("./contracts/ports");
const { BacktestError } = require("./contracts/BacktestError");
const { createBacktestResult } = require("./contracts/BacktestResult");
const { createProgressEvent } = require("./contracts/ProgressEvent");
const { createBacktestEvent } = require("./contracts/BacktestEvent");
const { assertMetricSnapshot, METRIC_CONTRACT_VERSION } = require("./analytics/MetricContract");
const { SimulationRunner } = require("./sim/SimulationRunner");

async function runBacktest(inputSpec, ports, options = {}) {
  const signal = options.signal;
  let resolved;
  let broker;
  let strategy;
  let barSource;
  let reportWriter;
  let eventSequence = 0;
  try {
    resolved = resolveSpec(inputSpec);
    assertPorts(ports, resolved);
    if (signal && signal.aborted) throw new BacktestError("CANCELLED", "Backtest cancelled before start", { retryable: false });

    const requestId = String(options.requestId || resolved.requestId || resolved.idempotencyKey);
    const runtimeId = String(options.runtimeId || resolved.runtimeId || resolved.requestId || resolved.idempotencyKey);
    const publishEvent = async (eventType, payload = {}) => {
      if (!ports.events) return;
      await ports.events.publish(createBacktestEvent({
        eventType, requestId, runtimeId, sequence: eventSequence++, payload
      }));
    };
    const emit = async (event) => {
      await ports.progress.emit(event);
      await publishEvent("BACKTEST.PROGRESS", event);
    };
    await publishEvent("BACKTEST.ACCEPTED", { specHash: resolved.idempotencyKey });
    await publishEvent("BACKTEST.VALIDATING", { specVersion: resolved.specVersion });
    await emit(createProgressEvent({ stage: "LOADING_DATA", status: "RUNNING", pct: 0 }));
    if (resolved.data.kind === "provider") {
      const provider = resolved.data.provider;
      await publishEvent("BACKTEST.PROVIDER_RESOLVED", {
        providerId: provider.providerId,
        connectionId: provider.connectionId,
        settingsVersion: provider.settingsVersion,
        settingsHash: provider.settingsHash,
        options: provider.options
      });
      await publishEvent("BACKTEST.DATA_LOADING", { source: "provider", providerId: provider.providerId });
      barSource = await ports.provider.open(provider, { signal, market: resolved.market, range: resolved.data.range, userId: options.userId || null });
    } else {
      await publishEvent("BACKTEST.DATA_LOADING", { source: "dataset", datasetId: resolved.data.datasetRef.id });
      barSource = await ports.dataset.open(resolved.data, { signal });
    }
    if (!barSource || typeof barSource.chunks !== "function") {
      throw new BacktestError("DATA_INVALID", "Dataset port did not return a BarSource", { retryable: false });
    }

    await publishEvent("BACKTEST.DATA_READY", { source: resolved.data.kind });
    await emit(createProgressEvent({ stage: "LOADING_STRATEGY", status: "RUNNING", pct: 0 }));
    // The execution adapter is created first so the strategy adapter can attach
    // it as its runtime broker before the first bar. The real CoreX Strategy
    // reads sizePosition()/getPositionSnapshot() from that broker during onBar.
    broker = await ports.broker.create(resolved, { signal, requestId, runtimeId, userId: options.userId || null });
    strategy = await ports.strategy.load(resolved.strategy, {
      signal,
      market: resolved.market,
      account: resolved.account,
      broker,
      brokerRuntime: broker?.strategyRuntime || broker?.driver || broker,
      requestId,
      runtimeId
    });
    await publishEvent("BACKTEST.SIMULATION_STARTED", { strategyId: resolved.strategy.id, symbol: resolved.market.symbol, timeframe: resolved.market.timeframe });
    reportWriter = await ports.report.begin(resolved, { requestId, runtimeId, userId: options.userId || null });
    if (!reportWriter || typeof reportWriter.commit !== "function") {
      throw new BacktestError("PERSIST_FAILED", "Report port did not return a commit-capable writer", { retryable: false });
    }

    const runner = new SimulationRunner();
    const simulation = await runner.run({
      spec: resolved,
      barSource,
      strategy,
      broker,
      signal,
      progress: emit
    });

    const summary = assertMetricSnapshot({
      ...simulation.metrics,
      metricsVersion: METRIC_CONTRACT_VERSION,
      barsProcessed: simulation.barsProcessed,
      tradeCount: simulation.trades.length,
      barsPerYear: resolved.market.barsPerYear
    });
    await publishEvent("BACKTEST.METRICS_UPDATED", { metrics: summary });
    await emit(createProgressEvent({ stage: "PERSISTING", status: "RUNNING", pct: 99, barsProcessed: simulation.barsProcessed }));
    let artifacts;
    try {
      artifacts = await reportWriter.commit(summary, simulation.trades);
    } catch (cause) {
      throw new BacktestError("PERSIST_FAILED", "Unable to commit backtest report", { retryable: true, cause });
    }

    const result = createBacktestResult({
      specHash: resolved.idempotencyKey,
      status: "SUCCEEDED",
      summary,
      artifacts: Array.isArray(artifacts) ? artifacts : []
    });
    await emit(createProgressEvent({ stage: "COMPLETE", status: "SUCCEEDED", pct: 100, barsProcessed: simulation.barsProcessed, terminal: true }));
    await publishEvent("BACKTEST.COMPLETED", { resultId: result.resultId || null, barsProcessed: simulation.barsProcessed, tradeCount: simulation.trades.length });
    return result;
  } catch (error) {
    if (reportWriter && typeof reportWriter.abort === "function") {
      try { await reportWriter.abort(error); } catch (_) {}
    }
    const typed = error instanceof BacktestError
      ? error
      : new BacktestError("INTERNAL_ERROR", error.message || "Backtest failed", { retryable: false, cause: error });
    try {
      await ports?.progress?.emit?.(createProgressEvent({
        stage: "COMPLETE",
        status: typed.code === "CANCELLED" ? "CANCELLED" : "FAILED",
        pct: 100,
        terminal: true
      }));
    } catch (_) {}
    try {
      if (ports?.events?.publish) {
        await ports.events.publish(createBacktestEvent({
          eventType: typed.code === "CANCELLED" ? "BACKTEST.CANCELLED" : "BACKTEST.FAILED",
          requestId: String(options.requestId || resolved?.requestId || resolved?.idempotencyKey || "unresolved"),
          runtimeId: String(options.runtimeId || resolved?.runtimeId || resolved?.requestId || resolved?.idempotencyKey || "unresolved"),
          sequence: eventSequence++,
          payload: { code: typed.code, retryable: typed.retryable }
        }));
      }
    } catch (_) {}
    throw typed;
  } finally {
    if (strategy && typeof strategy.destroy === "function") {
      try { await strategy.destroy(); } catch (_) {}
    }
    if (barSource && typeof barSource.close === "function") {
      try { await barSource.close(); } catch (_) {}
    } else if (barSource && typeof barSource.destroy === "function") {
      try { await barSource.destroy(); } catch (_) {}
    }
    if (broker && typeof broker.destroy === "function") {
      try { await broker.destroy(); } catch (_) {}
    }
  }
}

module.exports = {
  runBacktest,
  ...require("./contracts"),
  ...require("./spec"),
  ...require("./data"),
  ...require("./analytics"),
  ...require("./calendar"),
  ...require("./execution"),
  ...require("./strategy"),
  ...require("./sim")
};
