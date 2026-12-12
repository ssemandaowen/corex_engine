"use strict";

const { resolveSpec } = require("../../src/spec/resolveSpec");

function spec() {
  return {
    strategy: { id: "s1", sourceHash: "a".repeat(64) },
    market: { symbol: "EURUSD", timeframe: "1h", barsPerYear: 6048 },
    data: { kind: "provider", provider: { providerId: "twelvedata", connectionId: "conn-1", settingsVersion: "v3", options: { interval: "1h", adjustment: "raw" } }, range: { start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" } },
    account: { initialCapital: 5000 },
    costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
    limits: { maxBars: 50000, maxBytes: 10000000, batchSize: 1024, barBudgetMs: 20, barBudgetStrikes: 2 }
  };
}

test("rejects invalid date range", () => {
  const input = spec();
  input.data.range.start = "not-a-date";
  expect(() => resolveSpec(input)).toThrow(/valid start before end/);
});

test("requires execution budget limits", () => {
  const input = spec();
  delete input.limits.barBudgetMs;
  expect(() => resolveSpec(input)).toThrow(/barBudgetMs/);
});

test("provider spec can include a valid range", () => {
  expect(resolveSpec(spec()).data.kind).toBe("provider");
});
