"use strict";

const { createBacktestEvent } = require("../../src/contracts/BacktestEvent");

test("backtest event has a versioned envelope and immutable payload", () => {
  const event = createBacktestEvent({
    eventId: "event-1",
    eventType: "BACKTEST.PROVIDER_RESOLVED",
    requestId: "request-1",
    runtimeId: "runtime-1",
    sequence: 4,
    occurredAt: 1000,
    payload: { providerId: "twelvedata", settingsVersion: "v2" }
  });
  expect(event).toMatchObject({ eventId: "event-1", eventVersion: 1, sequence: 4, occurredAt: 1000 });
  expect(Object.isFrozen(event.payload)).toBe(true);
});

test("backtest events reject credential-bearing payload fields", () => {
  expect(() => createBacktestEvent({
    eventType: "BACKTEST.PROVIDER_RESOLVED",
    requestId: "r1",
    runtimeId: "rt1",
    sequence: 0,
    payload: { credentials: { token: "secret" } }
  })).toThrow(/Sensitive field/);
});

test("backtest events reject nested authorization and cookie fields", () => {
  expect(() => createBacktestEvent({
    eventType: "BACKTEST.PROVIDER_RESOLVED",
    requestId: "r1",
    runtimeId: "rt1",
    sequence: 0,
    payload: { providerId: "twelvedata", headers: { Authorization: "Bearer hidden" } }
  })).toThrow(/Sensitive field/);
  expect(() => createBacktestEvent({
    eventType: "BACKTEST.PROVIDER_RESOLVED",
    requestId: "r1",
    runtimeId: "rt1",
    sequence: 0,
    payload: { cookie: "session-secret" }
  })).toThrow(/Sensitive field/);
});

test("backtest events require a known event type and identity", () => {
  expect(() => createBacktestEvent({ eventType: "UNKNOWN" })).toThrow(/Invalid backtest event type/);
});
