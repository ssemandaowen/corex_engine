"use strict";

/**
 * Backtesting-domain strategy lifecycle adapter.
 *
 * The engine resolves and compiles pinned source, applies parameters and binds
 * the requested symbol; it passes the resulting instance through
 * `loadStrategy()`. This package adapter owns everything after that:
 *
 *  - attach the execution runtime before the first bar;
 *  - adapt the strategy callback into normalized execution intents;
 *  - preserve the deferred same-bar flip ordering (explicit signal first, the
 *    deferred flip second, and only while flat);
 *  - capture/relay strategy logs without changing their console output;
 *  - tear the instance down exactly once across success, failure and
 *    cancellation, restoring the shared logger reference.
 */

const { BacktestError } = require("../contracts/BacktestError");
const { normalizeSignal } = require("./SignalNormalization");

const LOG_LEVELS = Object.freeze(["debug", "info", "warn", "error"]);

function strategyError(code, message, details) {
    return new BacktestError(code, message, { retryable: false, details });
}

/**
 * Wrap a loader result in the package strategy port.
 *
 * @param {{ loadStrategy: Function, relayLog?: Function }} options
 */
function createStrategyAdapter({ loadStrategy, relayLog = null } = {}) {
    if (typeof loadStrategy !== "function") {
        throw new TypeError("createStrategyAdapter requires a loadStrategy() function");
    }

    return Object.freeze({
        async load(strategyRef, context = {}) {
            const loaded = await loadStrategy(strategyRef, context);
            const instance = loaded?.instance;
            if (!instance || typeof instance.onBar !== "function") {
                throw strategyError("STRATEGY_ERROR", "Strategy loader did not return a CoreX Strategy instance");
            }

            if (strategyRef?.sourceHash) {
                const expected = String(strategyRef.sourceHash).trim().toLowerCase();
                const actual = String(loaded.sourceHash || "").trim().toLowerCase();
                if (!actual || actual !== expected) {
                    throw strategyError(
                        "STRATEGY_PIN_MISMATCH",
                        `Strategy "${strategyRef.id}" resolved to a different source than the pin`,
                        { strategyId: strategyRef.id || null, expectedHash: expected, actualHash: actual || null }
                    );
                }
            }

            const symbol = String(
                context.market?.symbol || loaded.symbol || instance.symbols?.[0] || ""
            ).trim();
            if (!symbol) {
                throw strategyError("STRATEGY_ERROR", "A canonical backtest symbol is required");
            }

            const runtimeBroker = context.brokerRuntime || context.broker?.driver || context.broker || null;
            const runtimeId = String(context.runtimeId || instance.runtimeId || "").trim() || undefined;
            const accountSnapshot = typeof runtimeBroker?.getStrategyAccountSnapshot === "function"
                ? runtimeBroker.getStrategyAccountSnapshot()
                : null;
            const positionSnapshot = typeof runtimeBroker?.getPositionSnapshot === "function"
                ? runtimeBroker.getPositionSnapshot()
                : null;

            try {
                if (typeof instance._attachRuntime === "function") {
                    instance._attachRuntime({
                        accountSnapshot,
                        positionSnapshot,
                        mode: "BACKTEST",
                        runtimeId,
                        symbol,
                        instrument: context.instrument || loaded.binding || undefined
                    });
                } else if (accountSnapshot) {
                    instance._accountSnapshot = accountSnapshot;
                }
            } catch (cause) {
                throw strategyError("STRATEGY_ERROR", "Unable to attach the strategy runtime", {
                    strategyId: strategyRef?.id || null,
                    cause: cause?.message || String(cause)
                });
            }

            const originalLog = instance.log;
            const logs = [];
            const relay = (level, message, meta) => {
                const entry = {
                    level,
                    message: message == null ? "" : String(message),
                    ts: Date.now(),
                    ...(meta && typeof meta === "object" ? { meta } : {})
                };
                logs.push(entry);
                if (typeof relayLog === "function") {
                    try {
                        relayLog(entry, { runtimeId: runtimeId || null, symbol });
                    } catch {
                        // Log relay is best-effort and must never abort a run.
                    }
                }
            };

            if (originalLog && LOG_LEVELS.some((level) => typeof originalLog[level] === "function")) {
                const proxy = Object.create(originalLog);
                for (const level of LOG_LEVELS) {
                    if (typeof originalLog[level] !== "function") continue;
                    proxy[level] = (message, meta) => {
                        try {
                            originalLog[level].call(originalLog, message, meta);
                        } catch {
                            // Preserve the legacy logger behavior: never fail a bar.
                        }
                        relay(level, message, meta);
                    };
                }
                instance.log = proxy;
            }

            let destroyPromise = null;
            const adapter = {
                get strategy() {
                    return instance;
                },
                getLogs() {
                    return logs.slice();
                },
                evaluateBar(bar) {
                    if (typeof runtimeBroker?.getStrategyAccountSnapshot === "function" &&
                        typeof instance._syncAccountSnapshot === "function") {
                        instance._syncAccountSnapshot(runtimeBroker.getStrategyAccountSnapshot());
                    }
                    if (typeof runtimeBroker?.getPositionSnapshot === "function" &&
                        typeof instance._syncPositionSnapshot === "function") {
                        instance._syncPositionSnapshot(runtimeBroker.getPositionSnapshot());
                    }
                    const packet = { ...bar, symbol };
                    const rawSignal = instance.onBar(packet);
                    const signal = normalizeSignal(rawSignal);

                    // The explicit signal executes first and the deferred
                    // _flipNext entry second, on the same bar.
                    //
                    // A deferred flip is only consumed while flat. The adapter
                    // tags it `flatOnly` so the execution port can enforce the
                    // same rule even when the explicit signal just opened or
                    // kept a position open.
                    const intents = [];
                    if (signal) intents.push(signal);
                    if (instance._flipNext) {
                        const flip = normalizeSignal(instance.applyFlip(symbol));
                        if (flip) intents.push({ ...flip, flatOnly: true });
                    }
                    if (intents.length === 0) return null;
                    return intents.length === 1 ? intents[0] : intents;
                },
                destroy() {
                    if (!destroyPromise) {
                        destroyPromise = (async () => {
                            try {
                                if (typeof instance.destroy === "function") {
                                    await instance.destroy();
                                }
                            } finally {
                                // Always restore the shared logger reference, even
                                // when onStop throws, to avoid leaking the capture.
                                if (originalLog && instance.log !== originalLog) {
                                    instance.log = originalLog;
                                }
                            }
                        })();
                    }
                    return destroyPromise;
                }
            };

            return Object.freeze(adapter);
        }
    });
}

module.exports = { createStrategyAdapter, LOG_LEVELS };