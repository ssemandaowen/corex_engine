"use strict";

const METRIC_CONTRACT_VERSION = 2;

/**
 * Rates, returns and drawdown are fractions (0–1).
 * Currency values use the account currency declared by the resolved spec or runtime.
 * Sharpe is annualised only when an explicit barsPerYear assumption is available.
 */
const METRIC_DEFINITIONS = Object.freeze({
  initialCapital: "Starting account capital, in account currency.",
  endingEquity: "Current/final mark-to-market account equity, in account currency.",
  totalReturn: "Ending equity / initial capital - 1; fraction.",
  maxDrawdown: "Maximum peak-to-trough decline in the mark-to-market equity curve; fraction.",
  sharpe: "Annualised arithmetic-return Sharpe ratio; null when volatility is zero or annualisation is unavailable.",
  barsPerYear: "Explicit annualisation assumption; null when the runtime instrument/calendar cannot be resolved.",
  barsProcessed: "Number of validated bars processed.",
  tradeCount: "Number of closed trade records supplied by the execution adapter; partial-close aggregation policy must be declared by that adapter.",
  winningTrades: "Closed trade records with netProfit > 0.",
  losingTrades: "Closed trade records with netProfit < 0.",
  winRate: "Winning closed trade records / all closed trade records; fraction.",
  grossProfit: "Sum of positive closed-trade netProfit values, in account currency.",
  grossLoss: "Absolute sum of negative closed-trade netProfit values, in account currency.",
  realizedPnl: "Cumulative net P&L from closed trade records, in account currency.",
  unrealizedPnl: "Current mark-to-market P&L from open positions, in account currency.",
  totalCommission: "Commission amount supplied by closed trade records, in account currency.",
  totalFees: "Total classified fees supplied by closed trade records, in account currency."
});

function assertMetricSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") throw new TypeError("Metrics snapshot must be an object");
  if (snapshot.metricsVersion !== METRIC_CONTRACT_VERSION) throw new TypeError("Unsupported metrics contract version");
  const required = [
    "initialCapital", "endingEquity", "totalReturn", "maxDrawdown", "sharpe",
    "barsProcessed", "tradeCount", "winningTrades", "losingTrades", "winRate",
    "grossProfit", "grossLoss", "realizedPnl", "unrealizedPnl",
    "totalCommission", "totalFees", "barsPerYear"
  ];
  for (const key of required) {
    if (snapshot[key] !== null && !Number.isFinite(snapshot[key])) {
      throw new TypeError(`Metric ${key} must be finite or null`);
    }
  }
  if (!snapshot.units || snapshot.units.rates !== "fraction" || snapshot.units.returns !== "fraction" || snapshot.units.drawdown !== "fraction") {
    throw new TypeError("Metrics snapshot must declare fractional units");
  }
  return snapshot;
}

module.exports = { METRIC_CONTRACT_VERSION, METRIC_DEFINITIONS, assertMetricSnapshot };
