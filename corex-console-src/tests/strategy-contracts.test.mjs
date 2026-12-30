import test from "node:test";
import assert from "node:assert/strict";
import { StrategyListSchema } from "../src/core/contracts/strategies.ts";

test("accepts the observed strategy-list envelope and declared metadata", () => {
  const result = StrategyListSchema.parse({
    success: true,
    payload: [{
      id: "Momentum",
      name: "Momentum",
      symbols: ["EURUSD", "BTCUSD"],
      schema: { period: { type: "number" } },
      schemaStatus: "OK",
      params: { period: 14 },
      lastModified: 1795680000000,
      status: "STOPPED",
    }],
  });
  assert.equal(result.payload[0].symbols[1], "BTCUSD");
  assert.equal(result.payload[0].status, "STOPPED");
});

test("rejects malformed strategy identity instead of rendering it", () => {
  assert.throws(() => StrategyListSchema.parse({
    success: true,
    payload: [{ name: "Missing ID" }],
  }));
});
