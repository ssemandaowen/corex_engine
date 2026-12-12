"use strict";

const { BacktestError } = require("../../src/contracts/BacktestError");
const { createProgressEvent } = require("../../src/contracts/ProgressEvent");
const { createBacktestResult } = require("../../src/contracts/BacktestResult");
const { assertPorts } = require("../../src/contracts/ports");

test("BacktestError exposes stable code and retryable", () => {
  const error = new BacktestError("DATA_INVALID", "bad row", { retryable: false });
  expect(error.code).toBe("DATA_INVALID");
  expect(error.retryable).toBe(false);
});
test("progress status is explicit and pct bounded", () => {
  expect(createProgressEvent({ stage: "SIMULATING", status: "FAILED", pct: 150 }).pct).toBe(100);
});
test("result requires status and spec hash", () => {
  expect(() => createBacktestResult({ status: "SUCCEEDED" })).toThrow(/specHash/);
  expect(createBacktestResult({ status: "SUCCEEDED", specHash: "x" }).resultVersion).toBe(1);
});
test("ports are injected and validated", () => {
  expect(() => assertPorts({})).toThrow(/Missing backtest ports/);
  expect(() => assertPorts({ dataset: { open() {} }, strategy: { load() {} }, broker: { create() {} }, report: { begin() {} }, progress: { emit() {} } })).not.toThrow();
});
