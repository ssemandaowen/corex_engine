"use strict";

const { BacktestRunner } = require("./BacktestRunner");
const { BacktestContractError } = require("./errors");
const {
    validateBacktestRunRequest,
    validateBars,
    validateStrategyPort,
    validateExecutionPort,
} = require("./contracts");
const { buildBacktestAnalytics } = require("./analytics");

const DEFAULT_BAR_BUDGET_MS = 100;
const DEFAULT_BAR_BUDGET_STRIKES = 5;
const YIELD_EVERY_BARS = 500;

function fail(code, message, field = null) {
    throw new BacktestContractError(code, message, field);
}

function isThenable(value) {
    return value && (typeof value === "object" || typeof value === "function") &&
        typeof value.then === "function";
}

function normalizeSignal(rawSignal, defaultSymbol) {
    if (!rawSignal || typeof rawSignal !== "object" || Array.isArray(rawSignal)) return null;
    const rawIntent = String(rawSignal.intent || rawSignal.action || rawSignal.type || "").toUpperCase();
    let intent = rawIntent;
    let side = String(rawSignal.side || rawSignal.direction || rawSignal.orderSide || "").toLowerCase();

    if (!side && (intent === "BUY" || intent === "LONG")) side = "long";
    if (!side && (intent === "SELL" || intent === "SHORT")) side = "short";
    if (side === "buy") side = "long";
    if (side === "sell") side = "short";
    if (intent !== "ENTER" && intent !== "EXIT") return null;
    if (intent === "ENTER" && side !== "long" && side !== "short") return null;

    const quantity = rawSignal.quantity === undefined ? undefined : Number(rawSignal.quantity);
    if (quantity !== undefined && (!Number.isFinite(quantity) || quantity <= 0)) return null;

    return {
        intent,
        side,
        symbol: rawSignal.symbol || defaultSymbol,
        price: Number(rawSignal.price),
        quantity,
        sl: Number.isFinite(Number(rawSignal.sl)) ? Number(rawSignal.sl) : undefined,
        tp: Number.isFinite(Number(rawSignal.tp)) ? Number(rawSignal.tp) : undefined,
        trailPct: Number.isFinite(Number(rawSignal.trailPct)) ? Number(rawSignal.trailPct) : 0,
        raw: rawSignal,
    };
}

function checkProtections(position, bar, request) {
    const side = String(position.side || "").toLowerCase();
    const entry = Number(position.entryPrice);

    if (position.trailPct > 0) {
        if (side === "long") position.hwm = Math.max(Number(position.hwm ?? entry), bar.high);
        else position.lwm = Math.min(Number(position.lwm ?? entry), bar.low);
    }

    const stop = Number(position.sl ?? 0);
    if (stop > 0 && ((side === "long" && bar.low <= stop) || (side === "short" && bar.high >= stop))) {
        return stop;
    }

    const target = Number(position.tp ?? 0);
    if (target > 0 && ((side === "long" && bar.high >= target) || (side === "short" && bar.low <= target))) {
        return target;
    }

    const stopLossPct = Number(request.risk?.stopLossPct ?? 0);
    if (stopLossPct > 0 && stop === 0) {
        const price = side === "long" ? entry * (1 - stopLossPct / 100) : entry * (1 + stopLossPct / 100);
        if ((side === "long" && bar.low <= price) || (side === "short" && bar.high >= price)) return price;
    }

    const takeProfitPct = Number(request.risk?.takeProfitPct ?? 0);
    if (takeProfitPct > 0 && target === 0) {
        const price = side === "long" ? entry * (1 + takeProfitPct / 100) : entry * (1 - takeProfitPct / 100);
        if ((side === "long" && bar.high >= price) || (side === "short" && bar.low <= price)) return price;
    }

    if (position.trailPct > 0) {
        if (side === "long") {
            const trailingPrice = Number(position.hwm) * (1 - position.trailPct / 100);
            if (bar.low <= trailingPrice) return trailingPrice;
        } else {
            const trailingPrice = Number(position.lwm) * (1 + position.trailPct / 100);
            if (bar.high >= trailingPrice) return trailingPrice;
        }
    }

    return null;
}

class SimulationRunner extends BacktestRunner {
    constructor(ports) {
        super(ports);
    }

    async run(input = {}) {
        if (!input || typeof input !== "object" || Array.isArray(input)) {
            fail("INVALID_RUN_INPUT", "run() expects an object containing request, strategy and optional signal.", "input");
        }

        const { request, strategy, signal } = input;
        validateBacktestRunRequest(request);
        validateStrategyPort(strategy);
        if (signal !== undefined && (
            !signal || typeof signal !== "object" ||
            typeof signal.aborted !== "boolean" ||
            typeof signal.addEventListener !== "function"
        )) {
            fail("INVALID_ABORT_SIGNAL", "signal must be an AbortSignal when supplied.", "signal");
        }

        const startedAt = this._now();
        let execution = null;
        let barsProcessed = 0;
        let primaryError = null;
        let cleanupError = null;
        let strategyStarted = false;
        let runStatus = "COMPLETED";
        let trades = [];

        const publish = (stage, progress, message) => {
            if (!this.ports.progress) return;
            const event = {
                runId: request.runId,
                stage,
                progress,
                timestamp: this._now(),
                ...(message ? { message } : {}),
            };
            try {
                this.ports.progress.publish(event);
            } catch {
                // Progress delivery must not alter simulation outcome.
            }
        };

        const abortIfRequested = () => {
            if (signal?.aborted) {
                const error = new BacktestContractError("JOB_CANCELLED", "Backtest cancelled.", "signal");
                throw error;
            }
        };

        try {
            abortIfRequested();
            publish("LOADING_DATA", 2, "Loading normalized bars.");
            const loadedBars = await this.ports.barSource.loadBars({
                symbol: request.symbol,
                timeframe: request.timeframe,
                range: request.range,
                signal,
            });
            validateBars(loadedBars);
            const bars = loadedBars
                .map((bar, index) => ({ bar, index }))
                .sort((left, right) => {
                    const delta = left.bar.time - right.bar.time;
                    return delta === 0 ? left.index - right.index : delta;
                })
                .map(({ bar }) => ({ ...bar }));
            for (let index = 0; index < bars.length; index += 1) {
                if (bars[index].symbol && bars[index].symbol.toUpperCase() !== request.symbol.toUpperCase()) {
                    fail("BAR_SYMBOL_MISMATCH", `bars[${index}] belongs to a different symbol.`, `bars[${index}].symbol`);
                }
            }

            abortIfRequested();
            execution = await this.ports.executionFactory.create({ request, signal });
            validateExecutionPort(execution);
            if (typeof strategy.onStart === "function") {
                await strategy.onStart({ request, barsCount: bars.length, signal });
            }
            strategyStarted = true;

            publish("SIMULATING", 5, `Processing ${bars.length} bars.`);
            let lastPublished = 5;
            let slowStreak = 0;
            let openPosition = null;
            const budgetMs = request.limits?.barBudgetMs ?? DEFAULT_BAR_BUDGET_MS;
            const budgetStrikes = request.limits?.barBudgetStrikes ?? DEFAULT_BAR_BUDGET_STRIKES;

            for (let index = 0; index < bars.length; index += 1) {
                abortIfRequested();
                const bar = bars[index];
                await execution.onBar(bar);

                if (openPosition) {
                    const protectionPrice = checkProtections(openPosition, bar, request);
                    if (protectionPrice !== null) {
                        await execution.execute(
                            { intent: "EXIT", symbol: request.symbol, quantity: openPosition.quantity },
                            { ...bar, close: protectionPrice }
                        );
                        openPosition = null;
                    }
                }

                const strategyStartedAt = this._now();
                const rawSignal = strategy.onBar({ ...bar, symbol: request.symbol });
                if (isThenable(rawSignal)) {
                    if (typeof rawSignal.catch === "function") rawSignal.catch(() => undefined);
                    fail("ASYNC_STRATEGY_ON_BAR", "StrategyPort.onBar() must return synchronously.", "strategy.onBar");
                }
                const elapsed = this._now() - strategyStartedAt;
                if (budgetMs !== undefined && budgetStrikes !== undefined) {
                    if (elapsed > budgetMs) {
                        slowStreak += 1;
                        if (slowStreak >= budgetStrikes) {
                            fail("STRATEGY_QUOTA_EXCEEDED", `Strategy exceeded the ${budgetMs}ms bar budget for ${slowStreak} consecutive bars.`, "strategy.onBar");
                        }
                    } else {
                        slowStreak = 0;
                    }
                }

                const normalized = normalizeSignal(rawSignal, request.symbol);
                if (normalized?.intent === "ENTER") {
                    if (openPosition && openPosition.side !== normalized.side) {
                        await execution.execute({ intent: "EXIT", symbol: request.symbol }, bar);
                        openPosition = null;
                    }
                    if (!openPosition) {
                        const entry = await execution.execute(normalized, bar);
                        if (entry) {
                            openPosition = {
                                ...entry,
                                side: normalized.side,
                                quantity: Number(entry.quantity ?? normalized.quantity ?? 0),
                                sl: normalized.sl ?? entry.sl ?? 0,
                                tp: normalized.tp ?? entry.tp ?? 0,
                                trailPct: Number(normalized.raw?.trailPct ?? normalized.trailPct ?? 0),
                                hwm: Number(entry.entryPrice),
                                lwm: Number(entry.entryPrice),
                            };
                        }
                    }
                } else if (normalized?.intent === "EXIT" && openPosition) {
                    await execution.execute(normalized, bar);
                    openPosition = null;
                }

                if (!openPosition && typeof strategy.consumeDeferredSignal === "function") {
                    const deferred = normalizeSignal(strategy.consumeDeferredSignal(request.symbol), request.symbol);
                    if (deferred?.intent === "ENTER") {
                        const entry = await execution.execute(deferred, bar);
                        if (entry) {
                            openPosition = {
                                ...entry,
                                side: deferred.side,
                                quantity: Number(entry.quantity ?? deferred.quantity ?? 0),
                                sl: deferred.sl ?? entry.sl ?? 0,
                                tp: deferred.tp ?? entry.tp ?? 0,
                                trailPct: Number(deferred.raw?.trailPct ?? deferred.trailPct ?? 0),
                                hwm: Number(entry.entryPrice),
                                lwm: Number(entry.entryPrice),
                            };
                        }
                    }
                }

                barsProcessed = index + 1;
                const progress = 5 + Math.floor((barsProcessed / bars.length) * 75);
                if (progress >= lastPublished + 2 || barsProcessed === bars.length) {
                    publish("SIMULATING", progress, `Processed ${barsProcessed} of ${bars.length} bars.`);
                    lastPublished = progress;
                }

                const batchSize = request.limits?.batchSize || YIELD_EVERY_BARS;
                if (barsProcessed % batchSize === 0 && barsProcessed < bars.length) {
                    await new Promise((resolve) => setImmediate(resolve));
                    abortIfRequested();
                }
            }

            const metrics = execution.getPerformanceMetrics();
            if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) {
                fail("INVALID_EXECUTION_METRICS", "ExecutionPort.getPerformanceMetrics() must return an object.", "execution.getPerformanceMetrics");
            }
            trades = Array.isArray(metrics.trades) ? metrics.trades : [];
            const account = execution.getAccount();
            if (!account || typeof account !== "object" || Array.isArray(account)) {
                fail("INVALID_EXECUTION_ACCOUNT", "ExecutionPort.getAccount() must return an object.", "execution.getAccount");
            }

            publish("ANALYZING_RESULTS", 90, "Building deterministic performance analytics.");
            const completedAt = this._now();
            const report = buildBacktestAnalytics({
                meta: {
                    id: request.runId,
                    strategyId: request.strategyId ?? strategy.id ?? null,
                    strategyName: strategy.name ?? null,
                    strategyVersion: request.strategyVersion ?? strategy.version ?? null,
                    runtimeParams: request.parameters ?? strategy.params ?? {},
                    symbol: request.symbol,
                    timeframe: request.timeframe,
                    timestamp: new Date(completedAt).toISOString(),
                    executionTime: `${((completedAt - startedAt) / 1000).toFixed(2)}s`,
                },
                trades,
                initialCapital: request.initialCapital,
                executionMetrics: metrics,
                fallbackTimestamp: bars[0].time,
                includeTrades: request.includeTrades !== false,
            });
            report.account = account;
            report.meta.barsProcessed = barsProcessed;
            publish("BACKTEST_COMPLETE", 100, "Backtest completed.");
            return report;
        } catch (error) {
            primaryError = error;
            runStatus = error?.code === "JOB_CANCELLED" ? "CANCELLED" : "FAILED";
            throw error;
        } finally {
            if (execution) {
                if (strategyStarted && typeof strategy.onStop === "function") {
                    try {
                        await strategy.onStop({ request, status: runStatus, barsProcessed, tradesCount: trades.length });
                    } catch (error) {
                        cleanupError = new BacktestContractError("STRATEGY_STOP_FAILED", error.message || "Strategy onStop failed.");
                    }
                }
                if (typeof execution.destroy === "function") {
                    try {
                        await execution.destroy();
                    } catch (error) {
                        if (!cleanupError) {
                            cleanupError = new BacktestContractError("EXECUTION_DESTROY_FAILED", error.message || "Execution cleanup failed.");
                        }
                    }
                }
            }
            if (!primaryError && cleanupError) throw cleanupError;
        }
    }

    _now() {
        const timestamp = this.ports.clock.now();
        if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp < 0) {
            fail("INVALID_CLOCK", "Clock.now() must return a finite non-negative epoch timestamp.", "clock.now");
        }
        return timestamp;
    }
}

module.exports = { SimulationRunner };
