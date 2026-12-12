"use strict";

const { resolveSpec } = require("../../src/spec/resolveSpec");

const valid = () => ({
  strategy: { id: "strategy-1", sourceHash: "a".repeat(64), params: { period: 14 } },
  market: { symbol: "EURUSD", timeframe: "1h", barsPerYear: 6048 },
  data: { kind: "dataset", datasetRef: { id: "dataset-1", contentHash: "b".repeat(64) } },
  account: { initialCapital: 10000 },
  costs: { commissionPct: 0.001, slippageBps: 2, spread: 0.0001 },
  limits: { maxBars: 100000, maxBytes: 50000000, batchSize: 2048, barBudgetMs: 25, barBudgetStrikes: 3 }
});

describe("resolveSpec", () => {
  test("creates a frozen JSON-serialisable spec with deterministic idempotency key", () => {
    const a = resolveSpec(valid());
    const b = resolveSpec(valid());
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a.strategy)).toBe(true);
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });
  test("hash is independent of object key order", () => {
    const input = valid();
    const reversed = Object.fromEntries(Object.entries(input).reverse());
    expect(resolveSpec(input).idempotencyKey).toBe(resolveSpec(reversed).idempotencyKey);
  });
  test("requires immutable strategy pin", () => {
    const input = valid();
    delete input.strategy.sourceHash;
    expect(() => resolveSpec(input)).toThrow(/pinned strategy/);
  });
  test("rejects invalid costs", () => {
    const input = valid();
    input.costs.commissionPct = -1;
    expect(() => resolveSpec(input)).toThrow(/costs/);
  });
});
