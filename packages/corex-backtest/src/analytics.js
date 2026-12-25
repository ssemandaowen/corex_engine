"use strict";

const { BacktestContractError } = require("./errors");

const DEFAULT_PERIODS_PER_YEAR = 252;
const DEFAULT_ROLLING_WINDOW = 20;

function finite(value, fallback = 0) {
    if (value === null || value === undefined || value === "") return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function assertFiniteNumbers(value, field = "report") {
    if (typeof value === "number" && !Number.isFinite(value)) {
        throw new BacktestContractError("NON_FINITE_ANALYTICS", `${field} must contain only finite numbers or null.`, field);
    }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
        assertFiniteNumbers(child, `${field}.${key}`);
    }
}

function meanAndStd(values) {
    if (!values.length) return { mean: 0, std: 0 };
    let sum = 0;
    let sumSq = 0;
    for (const value of values) {
        sum += value;
        sumSq += value * value;
    }
    const mean = sum / values.length;
    const variance = Math.max(0, (sumSq / values.length) - (mean * mean));
    return { mean, std: Math.sqrt(variance) };
}

function buildEquityCurve(initialCapital, trades, fallbackTimestamp) {
    const ordered = trades.map((trade, index) => ({
        index,
        time: finite(trade.exitTime, finite(trade.entryTime, fallbackTimestamp)),
        profit: finite(trade.profit),
    })).sort((a, b) => a.time - b.time || a.index - b.index);

    let equity = initialCapital;
    const curve = [{ time: fallbackTimestamp, equity }];
    for (const trade of ordered) {
        equity += trade.profit;
        curve.push({ time: trade.time, equity });
    }
    return curve;
}

function buildReturns(equityCurve) {
    const result = [];
    for (let index = 1; index < equityCurve.length; index += 1) {
        const previous = equityCurve[index - 1].equity;
        if (previous !== 0) {
            result.push({
                time: equityCurve[index].time,
                value: (equityCurve[index].equity / previous) - 1,
            });
        }
    }
    return result;
}

function buildDrawdown(equityCurve) {
    let peak = equityCurve[0]?.equity ?? 0;
    let maxDrawdownPercent = 0;
    const drawdownCurve = [];
    const underwaterCurve = [];

    for (const point of equityCurve) {
        if (point.equity > peak) peak = point.equity;
        const drawdown = peak > 0 ? ((point.equity / peak) - 1) * 100 : 0;
        maxDrawdownPercent = Math.max(maxDrawdownPercent, Math.abs(drawdown));
        drawdownCurve.push({ time: point.time, drawdown });
        underwaterCurve.push({ time: point.time, underwater: point.equity - peak });
    }

    return { drawdownCurve, underwaterCurve, maxDrawdownPercent };
}

function buildStreaks(trades) {
    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let currentStreak = 0;
    let currentStreakType = "none";

    for (const trade of trades) {
        const type = finite(trade.profit) > 0 ? "win" : "loss";
        if (currentStreak === 0 || currentStreakType === type) {
            currentStreak += 1;
            currentStreakType = type;
        } else {
            if (currentStreakType === "win") maxWinStreak = Math.max(maxWinStreak, currentStreak);
            else maxLossStreak = Math.max(maxLossStreak, currentStreak);
            currentStreak = 1;
            currentStreakType = type;
        }
    }

    if (currentStreakType === "win") maxWinStreak = Math.max(maxWinStreak, currentStreak);
    if (currentStreakType === "loss") maxLossStreak = Math.max(maxLossStreak, currentStreak);
    return { maxWinStreak, maxLossStreak, currentStreak, currentStreakType };
}

function buildHoldTime(trades) {
    const durations = trades
        .filter((trade) => trade.entryTime && trade.exitTime && Number.isFinite(Number(trade.entryTime)) && Number.isFinite(Number(trade.exitTime)))
        .map((trade) => Number(trade.exitTime) - Number(trade.entryTime));
    const avgMs = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 0;
    return { avgMs, avgMinutes: avgMs / 60000, avgHours: avgMs / 3600000 };
}

function buildHistogram(values, bins = 20) {
    if (!values.length) return [];
    let min = Infinity;
    let max = -Infinity;
    for (const value of values) {
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    if (min === max) return [{ label: `${(min * 100).toFixed(1)}%`, count: values.length }];
    const width = (max - min) / bins;
    const buckets = Array.from({ length: bins }, (_, index) => ({
        min: min + index * width,
        count: 0,
    }));
    for (const value of values) {
        const index = Math.min(bins - 1, Math.floor((value - min) / width));
        buckets[index].count += 1;
    }
    return buckets.map((bucket) => ({ label: `${(bucket.min * 100).toFixed(1)}%`, count: bucket.count }));
}

function buildHeatmap(trades, mode) {
    const groups = new Map();
    for (const trade of trades) {
        const timestamp = finite(trade.exitTime, finite(trade.entryTime, NaN));
        if (!Number.isFinite(timestamp)) continue;
        const date = new Date(timestamp);
        let key;
        if (mode === "month") {
            key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
        } else {
            const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
            const dayNumber = day.getUTCDay() || 7;
            day.setUTCDate(day.getUTCDate() + 4 - dayNumber);
            const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
            const week = Math.ceil((((day - yearStart) / 86400000) + 1) / 7);
            key = `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
        }
        groups.set(key, (groups.get(key) || 0) + finite(trade.profit));
    }
    return Array.from(groups, ([key, value]) => ({ key, value })).sort((a, b) => a.key.localeCompare(b.key));
}

function buildRolling(returns, equityCurve, window = DEFAULT_ROLLING_WINDOW) {
    const sharpe = [];
    const volatility = [];
    const maxDrawdown = [];
    let sum = 0;
    let sumSq = 0;

    for (let index = 0; index < returns.length; index += 1) {
        const value = finite(returns[index]?.value);
        sum += value;
        sumSq += value * value;
        if (index >= window) {
            const old = finite(returns[index - window]?.value);
            sum -= old;
            sumSq -= old * old;
        }
        if (index >= window - 1) {
            const mean = sum / window;
            const variance = Math.max(0, (sumSq / window) - (mean * mean));
            const std = Math.sqrt(variance);
            sharpe.push({
                time: returns[index].time,
                sharpe: std === 0 ? 0 : (mean / std) * Math.sqrt(DEFAULT_PERIODS_PER_YEAR),
            });
            volatility.push({ time: returns[index].time, vol: std });
        }
    }

    for (let index = window - 1; index < equityCurve.length; index += 1) {
        const slice = equityCurve.slice(index - window + 1, index + 1);
        let peak = slice[0].equity;
        let maxDD = 0;
        for (const point of slice) {
            if (point.equity > peak) peak = point.equity;
            const drawdown = peak > 0 ? ((point.equity / peak) - 1) * 100 : 0;
            if (drawdown < maxDD) maxDD = drawdown;
        }
        maxDrawdown.push({ time: equityCurve[index].time, maxDD });
    }
    return { sharpe, volatility, maxDrawdown };
}

function buildBacktestAnalytics({
    meta,
    trades: inputTrades,
    initialCapital,
    executionMetrics = {},
    fallbackTimestamp,
    includeTrades = true,
}) {
    if (!Array.isArray(inputTrades)) {
        throw new BacktestContractError("INVALID_ANALYTICS_TRADES", "trades must be an array.", "trades");
    }
    if (typeof initialCapital !== "number" || !Number.isFinite(initialCapital) || initialCapital <= 0) {
        throw new BacktestContractError("INVALID_ANALYTICS_CAPITAL", "initialCapital must be positive and finite.", "initialCapital");
    }
    if (!Number.isFinite(fallbackTimestamp) || fallbackTimestamp < 0) {
        throw new BacktestContractError("INVALID_ANALYTICS_TIMESTAMP", "fallbackTimestamp must be a finite non-negative timestamp.", "fallbackTimestamp");
    }

    const trades = inputTrades.map((trade, index) => {
        if (!trade || typeof trade !== "object" || Array.isArray(trade)) {
            throw new BacktestContractError("INVALID_ANALYTICS_TRADE", `trades[${index}] must be an object.`, `trades[${index}]`);
        }
        if (typeof trade.profit !== "number" || !Number.isFinite(trade.profit)) {
            throw new BacktestContractError("INVALID_ANALYTICS_TRADE", `trades[${index}].profit must be finite.`, `trades[${index}].profit`);
        }
        return { ...trade };
    });

    const wins = trades.filter((trade) => trade.profit > 0);
    const losses = trades.filter((trade) => trade.profit < 0);
    const grossProfit = wins.reduce((sum, trade) => sum + trade.profit, 0);
    const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(trade.profit), 0);
    const winRateFraction = trades.length ? wins.length / trades.length : 0;
    const avgWin = wins.length ? grossProfit / wins.length : 0;
    const avgLoss = losses.length ? grossLoss / losses.length : 0;
    const expectancy = (winRateFraction * avgWin) - ((1 - winRateFraction) * avgLoss);
    const netProfit = typeof executionMetrics.netProfit === "number" && Number.isFinite(executionMetrics.netProfit)
        ? executionMetrics.netProfit
        : trades.reduce((sum, trade) => sum + trade.profit, 0);
    const roiPercent = (netProfit / initialCapital) * 100;

    const equityCurve = buildEquityCurve(initialCapital, trades, fallbackTimestamp);
    const returns = buildReturns(equityCurve);
    const drawdown = buildDrawdown(equityCurve);
    const { mean: returnMean, std: returnStd } = meanAndStd(returns.map((point) => point.value));
    const downside = returns.map((point) => point.value).filter((value) => value < 0);
    const downsideStd = downside.length
        ? Math.sqrt(downside.reduce((sum, value) => sum + (value ** 2), 0) / returns.length)
        : 0;
    const maxDrawdownPercent = typeof executionMetrics.maxDrawdownPercent === "number" && Number.isFinite(executionMetrics.maxDrawdownPercent)
        ? executionMetrics.maxDrawdownPercent
        : drawdown.maxDrawdownPercent;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : null;
    const sharpeRatio = typeof executionMetrics.sharpeRatio === "number" && Number.isFinite(executionMetrics.sharpeRatio)
        ? executionMetrics.sharpeRatio
        : (returnStd > 0 ? (returnMean / returnStd) * Math.sqrt(DEFAULT_PERIODS_PER_YEAR) : 0);
    const totalCommission = finite(executionMetrics.totalCommission);
    const holdTime = buildHoldTime(trades);
    const avgHoldDuration = holdTime.avgMs;
    const returnsValues = returns.map((point) => point.value).sort((a, b) => a - b);
    const varIndex = Math.max(0, Math.floor((1 - 0.95) * returnsValues.length));
    const var95 = returnsValues.length ? Math.abs(returnsValues[varIndex]) : 0;
    const cvarTail = returnsValues.slice(0, Math.max(1, Math.floor(0.05 * returnsValues.length)));
    const cvar95 = cvarTail.length ? Math.abs(cvarTail.reduce((sum, value) => sum + value, 0) / cvarTail.length) : 0;
    const annualisedVolatility = returnStd * Math.sqrt(DEFAULT_PERIODS_PER_YEAR);
    const sortino = downsideStd > 0 ? (returnMean / downsideStd) * Math.sqrt(DEFAULT_PERIODS_PER_YEAR) : 0;
    const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : 0;
    const kelly = payoffRatio > 0
        ? Math.min(1, Math.max(0, (winRateFraction - ((1 - winRateFraction) / payoffRatio)) * 0.5))
        : 0;
    const rolling = buildRolling(returns, equityCurve);
    const streaks = buildStreaks(trades);
    const rawPerformance = {
        netProfit,
        roiPercent,
        maxDrawdownPercent,
        totalTrades: trades.length,
        winRate: winRateFraction * 100,
        sharpeRatio,
        profitFactor,
        grossProfit,
        grossLoss,
        avgWin,
        avgLoss,
        expectancy,
    };
    const reportMeta = { ...(meta || {}) };

    const performance = {
        netProfit,
        roiPercent,
        maxDrawdownPercent,
        totalTrades: trades.length,
        winRate: winRateFraction * 100,
        sharpeRatio,
        profitFactor,
        grossProfit,
        grossLoss,
        avgWin,
        avgLoss,
        expectancy,
        totalCommission,
        maxConsecWins: streaks.maxWinStreak,
        maxConsecLosses: streaks.maxLossStreak,
        avgHoldDuration,
        raw: rawPerformance,
    };

    const report = {
        meta: reportMeta,
        performance,
        performanceRaw: { ...rawPerformance },
        risk: {
            var95,
            cvar95,
            annVol: annualisedVolatility,
            sharpe: returnStd > 0 ? (returnMean / returnStd) * Math.sqrt(DEFAULT_PERIODS_PER_YEAR) : 0,
            sortino,
            calmar: maxDrawdownPercent > 0 ? (roiPercent / 100) / (maxDrawdownPercent / 100) : 0,
            kelly,
        },
        streaks,
        holdTime,
        equityCurve,
        analytics: {
            drawdownCurve: drawdown.drawdownCurve,
            underwaterCurve: drawdown.underwaterCurve,
            returns,
            rollingSharpe: rolling.sharpe,
            rolling,
            histogram: buildHistogram(returns.map((point) => point.value)),
            monthly: buildHeatmap(trades, "month"),
            weekly: buildHeatmap(trades, "week"),
            expectancy,
        },
        trades: includeTrades ? trades : [],
        totalTradesCount: trades.length,
    };
    assertFiniteNumbers(report);
    return report;
}

module.exports = { buildBacktestAnalytics };
