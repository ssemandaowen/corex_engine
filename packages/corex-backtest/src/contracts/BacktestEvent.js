"use strict";

const { randomUUID } = require("node:crypto");

const EVENT_TYPES = Object.freeze([
  "BACKTEST.ACCEPTED",
  "BACKTEST.VALIDATING",
  "BACKTEST.PROVIDER_RESOLVED",
  "BACKTEST.DATA_LOADING",
  "BACKTEST.DATA_READY",
  "BACKTEST.SIMULATION_STARTED",
  "BACKTEST.PROGRESS",
  "BACKTEST.METRICS_UPDATED",
  "BACKTEST.COMPLETED",
  "BACKTEST.FAILED",
  "BACKTEST.CANCELLED"
]);
const SECRET_KEY = /(?:api.?key|access.?token|refresh.?token|password|passwd|secret|credential|private.?key|client.?secret|authorization|auth.?header|bearer|cookie|session.?token)/i;

function assertSafePayload(value, path = "payload") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafePayload(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) throw new TypeError(`Sensitive field is forbidden in backtest events: ${path}.${key}`);
    assertSafePayload(child, `${path}.${key}`);
  }
}

function createBacktestEvent(input = {}) {
  if (!EVENT_TYPES.includes(input.eventType)) throw new TypeError(`Invalid backtest event type: ${input.eventType}`);
  if (!input.requestId || !input.runtimeId) throw new TypeError("Backtest events require requestId and runtimeId");
  if (!Number.isInteger(input.sequence) || input.sequence < 0) throw new TypeError("Backtest event sequence must be a non-negative integer");
  const payload = input.payload === undefined ? {} : input.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Backtest event payload must be an object");
  assertSafePayload(payload);
  const occurredAt = input.occurredAt === undefined ? Date.now() : input.occurredAt;
  if (!Number.isFinite(occurredAt)) throw new TypeError("Backtest event occurredAt must be epoch milliseconds");
  return Object.freeze({
    eventId: input.eventId || randomUUID(),
    eventType: input.eventType,
    eventVersion: 1,
    requestId: String(input.requestId),
    runtimeId: String(input.runtimeId),
    sequence: input.sequence,
    occurredAt,
    payload: deepFreeze({ ...payload })
  });
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

module.exports = { createBacktestEvent, BACKTEST_EVENT_TYPES: EVENT_TYPES };
