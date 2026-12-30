"use strict";

/**
 * BT-2 S4 — execution adapter port.
 *
 * Creates one BacktestDriver per package run. Every strategy fill and every
 * package-owned protection exit is awaited through the run-scoped accounting
 * adapter before the simulation advances to the next bar.
 */

const { BacktestDriver } = require("corex-broker-contract");
const { ExecutionAdapter } = require("corex-backtest");

function percentFromFraction(fraction) {
    return Number((Number(fraction) * 100).toFixed(10));
}

function createEngineBrokerPort({ createDriver = null, accountingAdapter = null } = {}) {
    if (createDriver !== null && typeof createDriver !== "function") {
        throw new TypeError("createDriver must be a function when supplied");
    }
    if (accountingAdapter !== null && typeof accountingAdapter.handleFill !== "function") {
        throw new TypeError("accountingAdapter.handleFill must be a function when supplied");
    }

    let lastAdapter = null;
    return Object.freeze({
        async create(spec, context = {}) {
            if (!spec || !spec.market || !spec.account || !spec.costs) {
                throw new TypeError("A resolved backtest spec is required to create the execution adapter");
            }
            const symbol = String(spec.market.symbol || "").trim();
            if (!symbol) throw new TypeError("A canonical backtest symbol is required");

            const runtimeId = String(context.runtimeId || `${spec.strategy?.id || "backtest"}::${symbol}::BACKTEST`);
            const backtestRunId = String(context.backtestRunId || context.runId || runtimeId);
            const initialCash = Number(spec.account.initialCapital);
            if (accountingAdapter && typeof accountingAdapter.ensureRun === "function") {
                await accountingAdapter.ensureRun({
                    userId: context.userId,
                    backtestRunId,
                    initialCash: String(initialCash),
                    currency: spec.account.currency || "USD"
                });
            }
            const brokerConfig = {
                commissionPct: percentFromFraction(spec.costs.commissionPct),
                slippageBps: Number(spec.costs.slippageBps),
                spread: Number(spec.costs.spread),
                partialExits: true
            };
            const driverConfig = {
                runtimeId,
                symbol,
                initialCash,
                mode: "BACKTEST",
                userId: context.userId || null,
                brokerConfig
            };

            const driver = createDriver
                ? await createDriver(driverConfig, spec)
                : new BacktestDriver(driverConfig);
            if (!driver || typeof driver.execute !== "function" || typeof driver.onBar !== "function") {
                throw new TypeError("The execution driver must implement execute() and onBar()");
            }

            if (typeof driver.initialize === "function") {
                await driver.initialize({ mode: "BACKTEST", runtimeId, initialCash });
            } else {
                driver._ready = true;
            }

            const protections = spec.protections && typeof spec.protections === "object"
                ? spec.protections
                : {};
            let fillSequence = 0;
            const onFill = accountingAdapter
                ? async (fill) => {
                    fillSequence += 1;
                    const executionId = `${backtestRunId}:${fillSequence}`;
                    const result = await accountingAdapter.handleFill({
                        userId: context.userId,
                        backtestRunId,
                        executionId,
                        orderId: fill.orderId || executionId,
                        runtimeId,
                        kind: fill.kind,
                        symbol: fill.symbol || symbol,
                        side: fill.side,
                        quantity: fill.quantity,
                        price: fill.price,
                        commission: fill.commission || "0",
                        accountCurrency: spec.account.currency || "USD",
                        reportingCurrency: spec.account.currency || "USD",
                        timestamp: fill.timestamp
                    });
                    if (!result?.accepted || result.status !== "POSTED") {
                        const error = new Error("BACKTEST_ACCOUNTING_FILL_NOT_POSTED");
                        error.code = "BACKTEST_ACCOUNTING_FILL_NOT_POSTED";
                        error.retryable = true;
                        error.details = { backtestRunId, executionId, status: result?.status || "UNKNOWN" };
                        throw error;
                    }
                    return result;
                }
                : null;

            const adapter = new ExecutionAdapter(driver, {
                symbol,
                stopLossPct: Number(protections.stopLossPct || 0),
                takeProfitPct: Number(protections.takeProfitPct || 0),
                preservePartialExits: true,
                onFill
            });

            Object.defineProperties(adapter, {
                driver: { value: driver, enumerable: false, configurable: false },
                strategyRuntime: { value: driver, enumerable: false, configurable: false },
                backtestRunId: { value: backtestRunId, enumerable: false, configurable: false },
                backtestUserId: { value: context.userId || null, enumerable: false, configurable: false }
            });
            lastAdapter = adapter;
            return adapter;
        },
        async getAccountingSnapshot() {
            if (!accountingAdapter || !lastAdapter || typeof accountingAdapter.getSnapshot !== "function") return null;
            const bar = lastAdapter.lastBar;
            if (bar && typeof accountingAdapter.updateMark === "function") {
                const price = bar.close ?? bar.price;
                if (price != null) {
                    await accountingAdapter.updateMark({
                        userId: lastAdapter.backtestUserId,
                        backtestRunId: lastAdapter.backtestRunId,
                        symbol: lastAdapter.symbol,
                        price: String(price),
                        observedAt: bar.time
                    });
                }
            }
            return accountingAdapter.getSnapshot({
                userId: lastAdapter.backtestUserId,
                backtestRunId: lastAdapter.backtestRunId
            });
        }
    });
}

module.exports = { createEngineBrokerPort, percentFromFraction };
