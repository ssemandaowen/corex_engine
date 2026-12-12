import test from "node:test";
import assert from "node:assert/strict";
import { FeedMetricsSchema, SystemHeartbeatSchema } from "../src/core/contracts/overview.ts";

test("validates the system heartbeat response shape", () => {
  const result = SystemHeartbeatSchema.parse({
    status: "OPERATIONAL",
    uptime: "2h 14m",
    uptimeSeconds: 8040,
    db: "CONNECTED",
    worker: "CONNECTED",
    resources: { cpu: "0.10", cpuPct: "2.1", ram: "82.5 MB", ramUsedMb: "4096", ramTotalMb: "8192", ramPct: "50.0" },
    connectivity: { marketData: "CONNECTED", marketDataDetail: { connected: true }, latency: 14 },
  });
  assert.equal(result.db, "CONNECTED");
  assert.equal(result.connectivity.latency, 14);
});

test("validates provider feed metrics without assuming provider-specific engine fields", () => {
  const result = FeedMetricsSchema.parse({
    broker: {
      connected: true,
      websocketEnabled: true,
      state: "CONNECTED",
      lastLatency: 12,
      reconnectAttempts: 0,
      nextReconnectAt: 0,
      lastDisconnectAt: 0,
      lastDisconnectReason: null,
      symbols: ["EURUSD"],
    },
    engine: { eventsPerSecond: 0, subscribers: 1 },
  });
  assert.equal(result.broker.symbols[0], "EURUSD");
  assert.equal(result.broker.connected, true);
});

test("rejects incomplete health snapshots rather than rendering invented status", () => {
  assert.throws(() => SystemHeartbeatSchema.parse({ status: "OPERATIONAL" }));
});
