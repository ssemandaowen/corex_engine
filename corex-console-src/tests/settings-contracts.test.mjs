import test from "node:test";
import assert from "node:assert/strict";
import { EngineSettingsResponseSchema } from "../src/core/contracts/settings.ts";

test("accepts persisted user engine defaults and optional risk limits", () => {
  const result = EngineSettingsResponseSchema.parse({
    success: true,
    payload: {
      userId: "user-1",
      maxConcurrentStrategies: 4,
      defaultPaperBalance: 50000,
      defaultTimeframe: "5m",
      defaultMode: "PAPER",
      riskMaxDailyLossPct: 3,
      riskMaxPositionPct: null,
      notifications: { email: false, browser: true },
    },
  });
  assert.equal(result.payload.defaultPaperBalance, 50000);
  assert.equal(result.payload.riskMaxPositionPct, null);
  assert.equal(result.payload.notifications.browser, true);
});

test("rejects invalid engine setting values", () => {
  assert.throws(() => EngineSettingsResponseSchema.parse({
    success: true,
    payload: {
      maxConcurrentStrategies: 0,
      defaultPaperBalance: -1,
      defaultTimeframe: "",
      defaultMode: "PAPER",
      riskMaxDailyLossPct: null,
      riskMaxPositionPct: null,
      notifications: {},
    },
  }));
});
