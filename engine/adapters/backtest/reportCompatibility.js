"use strict";

/**
 * Legacy report shape for the package backtest runner.
 *
 * The package owns the authoritative metrics (`summary`). This module only
 * projects them, plus the closed-trade list, onto the report structure the
 * CoreX UI, stored reports and existing frontend consumers already read
 * (`meta`, `performance`, `equityCurve`, `trades`, `logs`, ...).
 *
 * It does not compute a second set of performance numbers: series/risk/rolling
 * shape still comes from the shared `@utils/analytics` formatter, while the
 * summary block is overwritten with the package metrics so the two can never
 * disagree.
 */

const DEFAULT_TRUNCATION_LIMIT = 20;

function finite(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function toLegacyTrade(trade, index = 0) {
    const source = trade && typeof trade === "object" ? trade : {};
    const side = String(source.direction || source.side || "long").toLowerCase();
    const profit = finite(source.profit ?? source.netProfit);
    const entryPrice = finite(source.entryPrice);
    const quantity = finite(source.quantity);
    const commission = finite(source.commission ?? source.commissionPaid);
    const profitPct = Number.isFinite(Number(source.profitPct))
        ? Number(source.profitPct)
        : (entryPrice > 0 && quantity > 0 ? (profit / (entryPrice * quantity)) * 100 : 0);
    return {
        ...source,
        id: source.id || `${source.symbol || "trade"}:${source.entryTime || 0}:${index}`,
        direction: side,
        side,
        profit,
        netProfit: profit,
        profitPct,
        entryPrice,
        exitPrice: finite(source.exitPrice),
        quantity,
        entryTime: source.entryTime ?? null,
        exitTime: source.exitTime ?? null,
        commission,
        symbol: source.symbol || null
    };
}

function toLegacyTrades(trades) {
    return (Array.isArray(trades) ? trades : []).map(toLegacyTrade);
}

function computeStreaks(trades) {
    let maxWin = 0;
    let maxLoss = 0;
    let current = 0;
    let type = "none";
    for (const trade of trades) {
        const isWin = finite(trade.profit) > 0;
        if (current === 0) {
            current = 1;
            type = isWin ? "win" : "loss";
        } else if ((isWin && type === "win") || (!isWin && type === "loss")) {
            current += 1;
        } else {
            if (type === "win") maxWin = Math.max(maxWin, current);
            if (type === "loss") maxLoss = Math.max(maxLoss, current);
            current = 1;
            type = isWin ? "win" : "loss";
        }
    }
    if (type === "win") maxWin = Math.max(maxWin, current);
    if (type === "loss") maxLoss = Math.max(maxLoss, current);
    return { maxWinStreak: maxWin, maxLossStreak: maxLoss };
}

function averageHoldMs(trades) {
    const durations = trades
        .map((trade) => finite(trade.exitTime) - finite(trade.entryTime))
        .filter((duration) => Number.isFinite(duration) && duration >= 0);
    if (!durations.length) return 0;
    return durations.reduce((sum, value) => sum + value, 0) / durations.length;
}

function supplementFromSummary(summary, trades) {
    const initialCapital = finite(summary.initialCapital);
    const endingEquity = finite(summary.endingEquity, initialCapital);
    const streaks = computeStreaks(trades);
    return {
        profit: endingEquity - initialCapital,
        maxDrawdownPct: finite(summary.maxDrawdown) * 100,
        sharpeRatio: finite(summary.sharpe),
        totalCommission: finite(summary.totalCommission),
        maxConsecWins: streaks.maxWinStreak,
        maxConsecLosses: streaks.maxLossStreak,
        avgHoldDuration: averageHoldMs(trades)
    };
}

/**
 * Overwrite the formatter's trade-derived performance block with the package
 * metrics. This keeps `netProfit`, ROI, drawdown and Sharpe tied to the same
 * authoritative accumulator that produced the package result.
 */
function applySummary(report, summary) {
    const initialCapital = finite(summary.initialCapital);
    const endingEquity = finite(summary.endingEquity, initialCapital);
    const netProfit = endingEquity - initialCapital;
    const totalReturn = Number.isFinite(Number(summary.totalReturn))
        ? Number(summary.totalReturn)
        : (initialCapital > 0 ? netProfit / initialCapital : 0);
    const tradeCount = Number.isFinite(Number(summary.tradeCount)) ? Number(summary.tradeCount) : 0;
    const winningTrades = finite(summary.winningTrades);
    const losingTrades = finite(summary.losingTrades);
    const winRate = Number.isFinite(Number(summary.winRate))
        ? Number(summary.winRate)
        : (tradeCount > 0 ? winningTrades / tradeCount : 0);
    const grossProfit = finite(summary.grossProfit);
    const grossLoss = finite(summary.grossLoss);
    const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
    const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
    const expectancy = (winRate * avgWin) - ((1 - winRate) * avgLoss);
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0);

    const performance = {
        netProfit,
        roiPercent: totalReturn * 100,
        maxDrawdownPercent: finite(summary.maxDrawdown) * 100,
        totalTrades: tradeCount,
        winRate: winRate * 100,
        sharpeRatio: finite(summary.sharpe),
        profitFactor,
        grossProfit,
        grossLoss,
        avgWin,
        avgLoss,
        expectancy,
        totalCommission: finite(summary.totalCommission)
    };

    report.performance = { ...(report.performance || {}), ...performance };
    report.performanceRaw = { ...(report.performanceRaw || {}), ...performance };
    return report;
}

function strategyMeta(spec, context) {
    return {
        strategyId: spec.strategy.id,
        strategyName: context.strategyName || spec.strategy.name || String(spec.strategy.id),
        strategyVersion: context.strategyVersion ?? null,
        runtimeParams: context.runtimeParams || spec.strategy.params || {}
    };
}

function createLegacyReportBuilder({ format, truncationLimit = DEFAULT_TRUNCATION_LIMIT, packageVersion = null } = {}) {
    if (!format || typeof format.buildReport !== "function") {
        throw new TypeError("createLegacyReportBuilder requires the shared analytics format.buildReport()");
    }
    const limit = Number.isInteger(truncationLimit) && truncationLimit > 0
        ? truncationLimit
        : DEFAULT_TRUNCATION_LIMIT;

    return function buildLegacyReport({ spec, summary, trades, context = {}, userId, reportId }) {
        const legacyTrades = toLegacyTrades(trades);
        const startedAt = finite(context.startedAt, Date.now());
        const firstBarTime = Number.isFinite(Number(context.firstBarTime))
            ? Number(context.firstBarTime)
            : (legacyTrades.find((trade) => Number.isFinite(Number(trade.entryTime)))?.entryTime ?? startedAt);

        const meta = {
            id: reportId,
            userId,
            ...strategyMeta(spec, context),
            symbol: spec.market.symbol,
            timeframe: spec.market.timeframe,
            timestamp: new Date().toISOString(),
            executionTime: `${Math.max(0, (Date.now() - startedAt) / 1000).toFixed(2)}s`,
            // Provenance for the single production path.
            specHash: spec.idempotencyKey,
            dataMode: context.dataMode || spec.data.kind,
            provider: context.provider || null,
            marketCalendar: context.marketCalendar || null,
            barsPerYear: spec.market.barsPerYear,
            packageVersion: packageVersion || context.packageVersion || null
        };

        const report = format.buildReport(
            meta,
            legacyTrades,
            finite(spec.account.initialCapital),
            supplementFromSummary(summary, legacyTrades),
            {
                rollingWindow: 20,
                periodsPerYear: finite(spec.market.barsPerYear, 252),
                fallbackTs: firstBarTime,
                includeTrades: context.includeTrades !== false
            }
        );

        report.meta = { ...(report.meta || {}), ...meta };
        applySummary(report, summary);

        // The package snapshot remains the authoritative machine-readable block
        // for new consumers; legacy fields above stay compatible for old ones.
        report.metrics = { ...summary };
        report.metricsVersion = summary.metricsVersion || null;
        if (summary.accountingSnapshot) report.accounting = summary.accountingSnapshot;

        if (context.logs && context.logs.length) {
            report.logs = context.logs.slice();
        }

        const fullTrades = Array.isArray(report.trades) ? report.trades : [];
        if (fullTrades.length > limit) {
            report.totalTradesCount = fullTrades.length;
            report.tradesTruncated = true;
            report.trades = fullTrades.slice(0, limit);
        }

        if (legacyTrades.length > 0) {
            report.meta.csvUrl = `/api/backtest/${report.meta.id}/csv`;
        }

        return report;
    };
}

module.exports = {
    DEFAULT_TRUNCATION_LIMIT,
    toLegacyTrade,
    toLegacyTrades,
    computeStreaks,
    averageHoldMs,
    supplementFromSummary,
    applySummary,
    createLegacyReportBuilder
};
