"use strict";

const { MetricsAccumulator } = require("../../src/analytics/MetricsAccumulator");
const { assertMetricSnapshot, METRIC_CONTRACT_VERSION, METRIC_DEFINITIONS } = require("../../src/analytics/MetricContract");

test("metrics snapshot declares version, units and annualisation assumptions", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: 252 }).snapshot();
  expect(assertMetricSnapshot(metrics)).toBe(metrics);
  expect(metrics.metricsVersion).toBe(METRIC_CONTRACT_VERSION);
  expect(metrics.units.drawdown).toBe("fraction");
  expect(metrics.barsPerYear).toBe(252);
  expect(METRIC_DEFINITIONS.maxDrawdown).toMatch(/peak-to-trough/);
});

test("metrics contract rejects missing units", () => {
  const { units, ...snapshot } = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: 252 }).snapshot();
  expect(units).toBeDefined();
  expect(() => assertMetricSnapshot(snapshot)).toThrow(/fractional units/);
});
