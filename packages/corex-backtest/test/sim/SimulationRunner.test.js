"use strict";

const { SimulationRunner } = require("../../src/sim/SimulationRunner");
const { resolveSpec } = require("../../src/spec/resolveSpec");

function spec(overrides = {}) {
  return resolveSpec({
    strategy: { id: "s1", sourceHash: "a".repeat(64) },
    market: { symbol: "EURUSD", timeframe: "1h", barsPerYear: 6048 },
    data: { kind: "dataset", datasetRef: { id: "d1", contentHash: "b".repeat(64) } },
    account: { initialCapital: 1000 },
    costs: { commissionPct: 0.001, slippageBps: 2, spread: 0.0001 },
    limits: { maxBars: 100, maxBytes: 10000, batchSize: 2, barBudgetMs: 10, barBudgetStrikes: 2 },
    ...overrides
  });
}

function source(count = 4) {
  return {
    async *chunks() {
      const chunk = {
        time: Float64Array.from({ length: count }, (_, i) => i + 1),
        open: new Float64Array(count).fill(10),
        high: new Float64Array(count).fill(12),
        low: new Float64Array(count).fill(9),
        close: Float64Array.from({ length: count }, (_, i) => 10 + i),
        volume: new Float64Array(count).fill(100),
        length: count
      };
      yield chunk;
    }
  };
}

function broker() {
  return {
    executions: [],
    equity: 1000,
    async onBar(bar) { this.lastBar = bar.time; },
    async execute(intent, bar) { this.executions.push({ intent: { ...intent }, time: bar.time }); },
    async getEquity() { return this.equity += 1; },
    async getTrades() { return []; }
  };
}

test("runs chunks, marks equity to market and emits terminal progress", async () => {
  const events = [];
  const b = broker();
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  const result = await runner.run({
    spec: spec(),
    barSource: source(),
    strategy: { async evaluateBar() { return null; } },
    broker: b,
    progress: (event) => events.push(event)
  });
  expect(result.barsProcessed).toBe(4);
  expect(result.metrics.endingEquity).toBe(1004);
  expect(events.some((event) => event.stage === "ANALYSING")).toBe(true);
});

test("maps an unknown provider volume to null in the strategy bar packet", async () => {
  const seen = [];
  const unknownVolumeSource = {
    async *chunks() {
      yield {
        time: Float64Array.from([1]), open: Float64Array.from([10]),
        high: Float64Array.from([12]), low: Float64Array.from([9]),
        close: Float64Array.from([11]), volume: Float64Array.from([NaN]), length: 1
      };
    }
  };
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  await runner.run({
    spec: spec(), barSource: unknownVolumeSource,
    strategy: { async evaluateBar(bar) { seen.push(bar); return null; } },
    broker: broker(), progress() {}
  });
  expect(seen[0].volume).toBeNull();
});

test("passes stable immutable bar objects to broker and strategy", async () => {
  const seenByBroker = [];
  const seenByStrategy = [];
  const b = broker();
  b.onBar = async (bar) => seenByBroker.push(bar);
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  await runner.run({
    spec: spec(),
    barSource: source(3),
    strategy: {
      async evaluateBar(bar) {
        seenByStrategy.push(bar);
        return null;
      }
    },
    broker: b,
    progress() {}
  });
  expect(seenByBroker.map((bar) => bar.time)).toEqual([1, 2, 3]);
  expect(seenByStrategy.map((bar) => bar.close)).toEqual([10, 11, 12]);
  expect(seenByBroker[0]).toBe(seenByStrategy[0]);
  expect(new Set(seenByBroker).size).toBe(3);
  expect(seenByBroker.every(Object.isFrozen)).toBe(true);
});

test("awaits asynchronous progress delivery before processing bars", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const b = broker();
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  const run = runner.run({
    spec: spec(),
    barSource: source(1),
    strategy: { async evaluateBar() { return null; } },
    broker: b,
    progress: async () => gate
  });
  expect(b.lastBar).toBeUndefined();
  release();
  const result = await run;
  expect(result.barsProcessed).toBe(1);
  expect(b.lastBar).toBe(1);
});

test("forwards partial-exit quantity to the broker without taking fill ownership", async () => {
  const b = broker();
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  let index = 0;
  await runner.run({
    spec: spec(),
    barSource: source(),
    strategy: { async evaluateBar() { index += 1; return index === 2 ? { intent: "EXIT", quantity: 0.5 } : null; } },
    broker: b,
    progress() {}
  });
  expect(b.executions).toEqual([{ intent: { intent: "EXIT", quantity: 0.5 }, time: 2 }]);
});

test("executes ordered multi-intent decisions within one bar", async () => {
  const b = broker();
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  await runner.run({
    spec: spec(),
    barSource: source(1),
    strategy: {
      async evaluateBar() {
        return [
          { intent: "EXIT", symbol: "EURUSD", quantity: 1 },
          { intent: "ENTER", symbol: "EURUSD", side: "short", quantity: 1 }
        ];
      }
    },
    broker: b,
    progress() {}
  });
  expect(b.executions.map((item) => item.intent.intent)).toEqual(["EXIT", "ENTER"]);
});

test("checks cancellation after yielding at a chunk boundary", async () => {
  const controller = new AbortController();
  const runner = new SimulationRunner({ yieldControl: async () => controller.abort() });
  const b = broker();
  await expect(runner.run({
    spec: spec(),
    barSource: source(4),
    strategy: { async evaluateBar() { return null; } },
    broker: b,
    signal: controller.signal,
    progress() {}
  })).rejects.toMatchObject({ code: "CANCELLED" });
  expect(b.lastBar).toBe(2);
});

test("enforces maxBars before processing an extra bar", async () => {
  const runner = new SimulationRunner({ yieldControl: async () => {} });
  await expect(runner.run({
    spec: spec({ limits: { maxBars: 2, maxBytes: 10000, batchSize: 10, barBudgetMs: 10, barBudgetStrikes: 2 } }),
    barSource: source(3),
    strategy: { async evaluateBar() { return null; } },
    broker: broker(),
    progress() {}
  })).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
});

test("enforces consecutive per-bar execution budget strikes", async () => {
  let clock = 0;
  const runner = new SimulationRunner({ now: () => { clock += 20; return clock; }, yieldControl: async () => {} });
  await expect(runner.run({
    spec: spec(),
    barSource: source(4),
    strategy: { async evaluateBar() { return null; } },
    broker: broker(),
    progress() {}
  })).rejects.toMatchObject({ code: "LIMIT_EXCEEDED" });
});
