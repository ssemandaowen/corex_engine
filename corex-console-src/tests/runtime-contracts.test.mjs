import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeListSchema } from "../src/core/contracts/runtimes.ts";

test("accepts account-scoped runtime telemetry", () => {
  const result = RuntimeListSchema.parse({
    success: true,
    payload: [{
      runtimeId: "user::Momentum::EURUSD::PAPER::ACCOUNT::paper-1",
      strategyId: "Momentum",
      strategyName: "Momentum",
      accountId: "paper-1",
      symbol: "EURUSD",
      mode: "PAPER",
      state: "ACTIVE",
      status: "ACTIVE",
      startedAt: 1795700000000,
      uptimeSeconds: 120,
      dataDelivery: { receivedTicks: 14, processedTicks: 14, failedTicks: 0, lastTickAt: 1795700120000 },
    }],
  });
  assert.equal(result.payload[0].dataDelivery.processedTicks, 14);
  assert.equal(result.payload[0].accountId, "paper-1");
});

test("rejects runtime rows without an exact runtime identity", () => {
  assert.throws(() => RuntimeListSchema.parse({ success: true, payload: [{ strategyId: "Momentum" }] }));
});
