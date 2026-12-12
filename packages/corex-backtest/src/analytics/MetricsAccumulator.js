"use strict";

const { BacktestError } = require("../contracts/BacktestError");

class MetricsAccumulator {
  constructor(options = {}) {
    if (!Number.isFinite(options.initialCapital) || options.initialCapital <= 0) {
      throw new TypeError("initialCapital must be positive");
    }
    if (options.barsPerYear !== null && options.barsPerYear !== undefined &&
        (!Number.isFinite(options.barsPerYear) || options.barsPerYear <= 0)) {
      throw new TypeError("barsPerYear must be positive when supplied");
    }
    this.initialCapital = options.initialCapital;
    this.barsPerYear = options.barsPerYear ?? null;
    this.reset();
  }

  reset(initialCapital = this.initialCapital) {
    if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
      throw new TypeError("initialCapital must be positive");
    }
    this.initialCapital = initialCapital;
    this.equity = initialCapital;
    this.peakEquity = initialCapital;
    this.maxDrawdown = 0;
    this.previousEquity = initialCapital;
    this.previousTime = -Infinity;
    this.barCount = 0;
    this.returnCount = 0;
    this.returnSum = 0;
    this.returnSquaredSum = 0;
    this.tradeCount = 0;
    this.winningTrades = 0;
    this.losingTrades = 0;
    this.grossProfit = 0;
    this.grossLoss = 0;
    this.realizedPnl = 0;
    this.unrealizedPnl = 0;
    this.totalCommission = 0;
    this.totalFees = 0;
  }

  updateMarkToMarket(mark) {
    if (!mark || !Number.isFinite(mark.equity) || mark.equity < 0) {
      throw new BacktestError("DATA_INVALID", "Mark-to-market equity must be finite and non-negative", { retryable: false });
    }
    if (mark.unrealizedPnl !== undefined && !Number.isFinite(mark.unrealizedPnl)) {
      throw new BacktestError("DATA_INVALID", "Unrealized P&L must be finite", { retryable: false });
    }

    this.equity = mark.equity;
    if (mark.unrealizedPnl !== undefined) this.unrealizedPnl = mark.unrealizedPnl;
    if (this.equity > this.peakEquity) this.peakEquity = this.equity;
    const drawdown = this.peakEquity === 0 ? 0 : (this.peakEquity - this.equity) / this.peakEquity;
    if (drawdown > this.maxDrawdown) this.maxDrawdown = drawdown;
    return this.equity;
  }

  updateBar(bar) {
    if (!bar || !Number.isFinite(bar.equity) || bar.equity < 0) {
      throw new BacktestError("DATA_INVALID", "Mark-to-market equity must be finite and non-negative", { retryable: false });
    }
    if (!Number.isFinite(bar.time) || bar.time <= this.previousTime) {
      throw new BacktestError("DATA_INVALID", "Equity bar timestamps must be strictly increasing", { retryable: false });
    }

    const nextEquity = bar.equity;
    const barReturn = this.previousEquity === 0 ? 0 : (nextEquity - this.previousEquity) / this.previousEquity;
    this.returnCount += 1;
    this.returnSum += barReturn;
    this.returnSquaredSum += barReturn * barReturn;
    this.barCount += 1;
    this.previousTime = bar.time;
    this.previousEquity = nextEquity;
    this.updateMarkToMarket(bar);
    return barReturn;
  }

  updateTrade(trade) {
    if (!trade || !Number.isFinite(trade.netProfit)) {
      throw new BacktestError("DATA_INVALID", "Trade requires finite netProfit", { retryable: false });
    }
    const commission = trade.commission === undefined ? 0 : trade.commission;
    const fees = trade.fees === undefined ? commission : trade.fees;
    if (!Number.isFinite(commission) || commission < 0 || !Number.isFinite(fees) || fees < 0) {
      throw new BacktestError("DATA_INVALID", "Trade commission and fees must be finite and non-negative", { retryable: false });
    }
    this.tradeCount += 1;
    this.realizedPnl += trade.netProfit;
    this.totalCommission += commission;
    this.totalFees += fees;
    if (trade.netProfit > 0) {
      this.winningTrades += 1;
      this.grossProfit += trade.netProfit;
    } else if (trade.netProfit < 0) {
      this.losingTrades += 1;
      this.grossLoss += Math.abs(trade.netProfit);
    }
  }

  snapshot() {
    const mean = this.returnCount ? this.returnSum / this.returnCount : 0;
    const variance = this.returnCount
      ? Math.max(0, this.returnSquaredSum / this.returnCount - mean * mean)
      : 0;
    const deviation = Math.sqrt(variance);
    const sharpe = this.barsPerYear && deviation > 0
      ? (mean / deviation) * Math.sqrt(this.barsPerYear)
      : null;
    return Object.freeze({
      metricsVersion: 2,
      units: Object.freeze({
        rates: "fraction",
        returns: "fraction",
        drawdown: "fraction",
        sharpe: "annualized_ratio",
        currency: "account_currency"
      }),
      barsPerYear: this.barsPerYear,
      initialCapital: this.initialCapital,
      endingEquity: this.equity,
      totalReturn: (this.equity - this.initialCapital) / this.initialCapital,
      maxDrawdown: this.maxDrawdown,
      sharpe,
      barsProcessed: this.barCount,
      tradeCount: this.tradeCount,
      winningTrades: this.winningTrades,
      losingTrades: this.losingTrades,
      winRate: this.tradeCount ? this.winningTrades / this.tradeCount : 0,
      grossProfit: this.grossProfit,
      grossLoss: this.grossLoss,
      realizedPnl: this.realizedPnl,
      unrealizedPnl: this.unrealizedPnl,
      totalCommission: this.totalCommission,
      totalFees: this.totalFees
    });
  }
}

module.exports = { MetricsAccumulator };
