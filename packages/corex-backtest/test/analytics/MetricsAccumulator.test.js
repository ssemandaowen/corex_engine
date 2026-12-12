"use strict";

const { MetricsAccumulator } = require("../../src/analytics/MetricsAccumulator");

test("calculates mark-to-market drawdown and per-bar annualised Sharpe", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: 4 });
  metrics.updateBar({ time: 1, equity: 1100 });
  metrics.updateBar({ time: 2, equity: 990 });
  metrics.updateBar({ time: 3, equity: 1089 });
  const result = metrics.snapshot();
  expect(result.maxDrawdown).toBeCloseTo(0.1, 12);
  expect(result.totalReturn).toBeCloseTo(0.089, 12);
  expect(result.sharpe).toBeCloseTo(0.7071067811865475, 12);
  expect(result.barsPerYear).toBe(4);
});

test("rates stay fractions and commissions are accumulated", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 10000, barsPerYear: 252 });
  metrics.updateTrade({ netProfit: 100, commission: 1.25 });
  metrics.updateTrade({ netProfit: -100, commission: 0.75 });
  const result = metrics.snapshot();
  expect(result.winRate).toBe(0.5);
  expect(result.totalCommission).toBe(2);
  expect(result.totalFees).toBe(2);
  expect(result.realizedPnl).toBe(0);
  expect(result.units.rates).toBe("fraction");
});

test("mark-to-market updates equity and drawdown without counting an open trade as closed", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: 252 });
  metrics.updateMarkToMarket({ time: 1, equity: 950, unrealizedPnl: -50 });
  const result = metrics.snapshot();
  expect(result.endingEquity).toBe(950);
  expect(result.unrealizedPnl).toBe(-50);
  expect(result.maxDrawdown).toBeCloseTo(0.05, 12);
  expect(result.tradeCount).toBe(0);
  expect(result.winningTrades).toBe(0);
  expect(result.losingTrades).toBe(0);
});

test("runtime metrics can omit Sharpe when annualisation is unavailable", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: null });
  metrics.updateMarkToMarket({ equity: 1010, unrealizedPnl: 10 });
  const result = metrics.snapshot();
  expect(result.barsPerYear).toBeNull();
  expect(result.sharpe).toBeNull();
  expect(result.endingEquity).toBe(1010);
});

test("reset clears runtime samples and may replace initial capital", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 1000, barsPerYear: 252 });
  metrics.updateBar({ time: 1, equity: 1100 });
  metrics.updateTrade({ netProfit: 50, commission: 1 });
  metrics.reset(2000);
  const result = metrics.snapshot();
  expect(result.initialCapital).toBe(2000);
  expect(result.endingEquity).toBe(2000);
  expect(result.tradeCount).toBe(0);
  expect(result.barsProcessed).toBe(0);
  expect(result.realizedPnl).toBe(0);
  expect(result.totalFees).toBe(0);
});

test("rejects non-monotonic equity timestamps", () => {
  const metrics = new MetricsAccumulator({ initialCapital: 100, barsPerYear: 252 });
  metrics.updateBar({ time: 2, equity: 100 });
  expect(() => metrics.updateBar({ time: 2, equity: 101 })).toThrow(/strictly increasing/);
});
