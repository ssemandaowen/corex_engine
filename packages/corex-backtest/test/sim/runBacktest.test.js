"use strict";

const { runBacktest } = require("../../src");

function inputSpec() {
  return {
    strategy: { id: "s1", sourceHash: "a".repeat(64) },
    market: { symbol: "EURUSD", timeframe: "1h", barsPerYear: 6048 },
    data: { kind: "dataset", datasetRef: { id: "d1", contentHash: "b".repeat(64) } },
    account: { initialCapital: 1000 },
    costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
    limits: { maxBars: 10, maxBytes: 1000, batchSize: 2, barBudgetMs: 10, barBudgetStrikes: 2 }
  };
}

function ports(events) {
  return {
    dataset: {
      async open() {
        return {
          async *chunks() {
            yield {
              time: Float64Array.from([1, 2]),
              open: Float64Array.from([10, 11]),
              high: Float64Array.from([11, 12]),
              low: Float64Array.from([9, 10]),
              close: Float64Array.from([10, 11]),
              volume: Float64Array.from([1, 1]),
              length: 2
            };
          }
        };
      }
    },
    strategy: { async load() { return { async evaluateBar() { return null; } }; } },
    broker: {
      async create() {
        return { async onBar() {}, async execute() {}, async getEquity() { return 1000; }, async getTrades() { return []; }, async destroy() {} };
      }
    },
    report: { async begin() { return { async commit(summary) { expect(summary.barsProcessed).toBe(2); return [{ name: "summary.json" }]; } }; } },
    progress: { emit(event) { events.push(event); } }
  };
}

test("runBacktest wires ports and returns a versioned result", async () => {
  const events = [];
  const result = await runBacktest(inputSpec(), ports(events));
  expect(result.status).toBe("SUCCEEDED");
  expect(result.resultVersion).toBe(1);
  expect(result.summary.barsPerYear).toBe(6048);
  expect(result.artifacts).toEqual([{ name: "summary.json" }]);
  expect(events.at(-1)).toMatchObject({ stage: "COMPLETE", status: "SUCCEEDED", terminal: true });
});

test("provider requests resolve pinned settings through the provider port and publish structured events", async () => {
  const events = [];
  const progress = [];
  const spec = inputSpec();
  spec.data = {
    kind: "provider",
    provider: {
      providerId: "twelvedata",
      connectionId: "connection-1",
      settingsVersion: "v7",
      options: { interval: "1h", outputsize: 2 }
    },
    range: { start: "2026-01-01T00:00:00Z", end: "2026-01-02T00:00:00Z" }
  };
  const injected = ports(progress);
  let received;
  injected.provider = {
    async open(providerSettings, context) {
      received = { providerSettings, context };
      return await injected.dataset.open();
    }
  };
  injected.events = { async publish(event) { events.push(event); } };
  const result = await runBacktest(spec, injected, { requestId: "request-1", runtimeId: "runtime-1", userId: "user-1" });
  expect(result.status).toBe("SUCCEEDED");
  expect(received.providerSettings).toMatchObject({
    providerId: "twelvedata",
    connectionId: "connection-1",
    settingsVersion: "v7"
  });
  expect(received.context.market.symbol).toBe("EURUSD");
  expect(received.context.userId).toBe("user-1");
  expect(events.map((event) => event.eventType)).toEqual(expect.arrayContaining([
    "BACKTEST.ACCEPTED",
    "BACKTEST.PROVIDER_RESOLVED",
    "BACKTEST.DATA_LOADING",
    "BACKTEST.SIMULATION_STARTED",
    "BACKTEST.METRICS_UPDATED",
    "BACKTEST.COMPLETED"
  ]));
  const providerResolved = events.find((event) => event.eventType === "BACKTEST.PROVIDER_RESOLVED");
  expect(providerResolved.payload).toMatchObject({
    providerId: "twelvedata",
    connectionId: "connection-1",
    settingsVersion: "v7",
    settingsHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    options: { interval: "1h", outputsize: 2 }
  });
  expect(JSON.stringify(events)).not.toMatch(/apiKey|accessToken|authorization|secret/i);
  expect(events.every((event) => event.requestId === "request-1" && event.runtimeId === "runtime-1")).toBe(true);
  expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index));
});

test("awaits domain-event delivery before opening the data source", async () => {
  const progress = [];
  const injected = ports(progress);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const open = jest.fn(injected.dataset.open);
  injected.dataset.open = open;
  injected.events = {
    async publish(event) {
      if (event.eventType === "BACKTEST.ACCEPTED") await gate;
    }
  };
  const run = runBacktest(inputSpec(), injected);
  expect(open).not.toHaveBeenCalled();
  release();
  const result = await run;
  expect(result.status).toBe("SUCCEEDED");
  expect(open).toHaveBeenCalledTimes(1);
});

test("runBacktest rejects incomplete port sets", async () => {
  await expect(runBacktest(inputSpec(), {})).rejects.toThrow(/Missing backtest ports/);
});

test("awaits persistence and terminal progress delivery before commit and return", async () => {
  const progress = [];
  const injected = ports(progress);
  let releasePersisting;
  let releaseComplete;
  const persistingGate = new Promise((resolve) => { releasePersisting = resolve; });
  const completeGate = new Promise((resolve) => { releaseComplete = resolve; });
  const commit = jest.fn(async () => [{ name: "summary.json" }]);
  injected.report.begin = async () => ({ commit });
  injected.progress.emit = async (event) => {
    progress.push(event);
    if (event.stage === "PERSISTING") await persistingGate;
    if (event.stage === "COMPLETE") await completeGate;
  };

  let settled = false;
  const run = runBacktest(inputSpec(), injected).finally(() => { settled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  expect(commit).not.toHaveBeenCalled();
  expect(settled).toBe(false);

  releasePersisting();
  await new Promise((resolve) => setImmediate(resolve));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(settled).toBe(false);

  releaseComplete();
  const result = await run;
  expect(result.status).toBe("SUCCEEDED");
  expect(settled).toBe(true);
});
