"use strict";

/**
 * BT-2 S4 — execution adapter port.
 *
 * Creates one BacktestDriver per package run and wraps it in the package's
 * authoritative ExecutionAdapter:
 *
 *  - spec costs use fractions/basis points and are converted to the driver's
 *    percent contract at this boundary (legacy API unit conversion);
 *  - fills, commissions, spread, slippage and cash accounting remain in the
 *    driver;
 *  - position state, SL/TP/trailing, partial exits and mark-to-market equity
 *    snapshots are package-owned (`corex-backtest` ExecutionAdapter);
 *  - the strategy runtime sees the driver, matching the live attach point.
 */

const { BacktestDriver } = require("corex-broker-contract");
const { ExecutionAdapter } = require("corex-backtest");

function percentFromFraction(fraction) {
    // 0.001 -> 0.1; round away binary float noise at the percent boundary.
    return Number((Number(fraction) * 100).toFixed(10));
}

function createEngineBrokerPort({ createDriver = null } = {}) {
    if (createDriver !== null && typeof createDriver !== "function") {
        throw new TypeError("createDriver must be a function when supplied");
    }

    return Object.freeze({
        async create(spec, context = {}) {
            if (!spec || !spec.market || !spec.account || !spec.costs) {
                throw new TypeError("A resolved backtest spec is required to create the execution adapter");
            }
            const symbol = String(spec.market.symbol || "").trim();
            if (!symbol) throw new TypeError("A canonical backtest symbol is required");

            const runtimeId = String(
                context.runtimeId ||
                `${spec.strategy?.id || "backtest"}::${symbol}::BACKTEST`
            );
            const initialCash = Number(spec.account.initialCapital);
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
            const adapter = new ExecutionAdapter(driver, {
                symbol,
                stopLossPct: Number(protections.stopLossPct || 0),
                takeProfitPct: Number(protections.takeProfitPct || 0),
                preservePartialExits: true
            });

            // Package composition passes `brokerRuntime` to strategy.load so the
            // strategy attaches the driver (the legacy attach point), not the
            // adapter. Keep both handles non-enumerable so they never serialize.
            Object.defineProperties(adapter, {
                driver: { value: driver, enumerable: false, configurable: false },
                strategyRuntime: { value: driver, enumerable: false, configurable: false }
            });

            return adapter;
        }
    });
}

module.exports = { createEngineBrokerPort, percentFromFraction };