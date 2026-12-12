"use strict";

/**
 * BT-2 S3 — strategy composition port (engine boundary).
 *
 * The engine owns only the infrastructure half of strategy loading:
 *  - resolve the pinned source (id + SHA-256 script hash) from the database;
 *  - fail closed when the stored script no longer matches the queued job;
 *  - instantiate through the existing engine loader, apply resolved params and
 *    bind the requested symbol with the same SymbolBinder contract as live.
 *
 * The package owns the backtesting-domain half (runtime attachment, callback
 * adaptation, signal normalization, deferred flip ordering, logging capture and
 * exactly-once teardown). This module delegates to
 * `corex-backtest`'s `createStrategyAdapter()`; it must not reimplement it.
 */

const crypto = require("node:crypto");
const { BacktestError, createStrategyAdapter } = require("corex-backtest");

const SHA256_RE = /^[a-f0-9]{64}$/i;

function sha256Hex(source) {
    return crypto.createHash("sha256").update(String(source), "utf8").digest("hex");
}

function strategyError(code, message, details) {
    return new BacktestError(code, message, { retryable: false, details });
}

function normalizeExpectedHash(value) {
    const hash = String(value || "").trim().toLowerCase();
    if (!SHA256_RE.test(hash)) {
        throw strategyError("STRATEGY_PIN_REQUIRED", "A pinned strategy sourceHash is required", {
            sourceHash: value || null
        });
    }
    return hash;
}

/**
 * Engine-backed strategy loader.
 *
 * The default dependencies are resolved lazily so unit tests can inject a fake
 * database/loader without initialising the engine's module aliases or DB pool.
 *
 * @returns {(strategyRef: object, context?: object) => Promise<object>}
 */
function createDbStrategyLoader(overrides = {}) {
    const deps = {
        db: overrides.db || null,
        instantiateFromSource: overrides.instantiateFromSource || null,
        resolveParams: overrides.resolveParams || null,
        bindSymbol: overrides.bindSymbol || null,
        rescopeStrategy: overrides.rescopeStrategy || null
    };

    function database() {
        return deps.db || (deps.db = require("@core/services/postgres"));
    }
    function instantiate(source, id) {
        if (!deps.instantiateFromSource) {
            deps.instantiateFromSource = require("@core/core/loader/StrategyLoader")
                .instantiateFromSource.bind(require("@core/core/loader/StrategyLoader"));
        }
        return deps.instantiateFromSource(source, id);
    }
    function resolveParams(schema, saved, overridesParams) {
        if (!deps.resolveParams) {
            deps.resolveParams = require("corex-strategy-engine").resolveParams;
        }
        return deps.resolveParams(schema, saved, overridesParams);
    }
    function symbols() {
        if (!deps.bindSymbol || !deps.rescopeStrategy) {
            const binder = require("@core/core/runtime/SymbolBinder");
            deps.bindSymbol = deps.bindSymbol || binder.bindSymbol;
            deps.rescopeStrategy = deps.rescopeStrategy || binder.rescopeStrategy;
        }
        return deps;
    }

    return async function loadStrategy(strategyRef, context = {}) {
        const id = String(strategyRef?.id || "").trim();
        if (!id) throw strategyError("STRATEGY_ERROR", "strategy.id is required");
        const expectedHash = normalizeExpectedHash(strategyRef.sourceHash);

        const { rows } = await database().query(
            "SELECT name, script_body, script_hash, runtime_params FROM strategies WHERE name = $1 LIMIT 1",
            [id]
        );
        const record = rows?.[0];
        if (!record || !record.script_body) {
            throw strategyError("STRATEGY_NOT_FOUND", `Strategy "${id}" was not found`, { strategyId: id });
        }

        const source = String(record.script_body);
        const computedHash = sha256Hex(source);
        const storedHash = String(record.script_hash || "").trim().toLowerCase();

        // Both the stored column and the actual source must match the pin.
        // A stale queued job must never execute newer source.
        if (computedHash !== expectedHash || (storedHash && storedHash !== expectedHash)) {
            throw strategyError(
                "STRATEGY_PIN_MISMATCH",
                `Strategy "${id}" source no longer matches the pinned version`,
                {
                    strategyId: id,
                    expectedHash,
                    computedHash,
                    storedHash: storedHash || null
                }
            );
        }

        const instance = await instantiate(source, id);
        if (!instance || typeof instance.onBar !== "function") {
            throw strategyError("STRATEGY_ERROR", `Strategy "${id}" could not be instantiated`, { strategyId: id });
        }

        const resolution = resolveParams(
            instance.schema || {},
            record.runtime_params || {},
            strategyRef.params || {}
        );
        if (resolution.errors?.length) {
            throw strategyError("STRATEGY_PARAMS_INVALID", "Strategy parameters could not be resolved", {
                strategyId: id,
                errors: resolution.errors
            });
        }

        instance.params = resolution.params;
        if (typeof instance.updateParams === "function") {
            instance.updateParams(resolution.params);
        }

        const requestedSymbol = String(
            context.market?.symbol || strategyRef.symbol || instance.symbols?.[0] || ""
        ).trim();
        if (!requestedSymbol) {
            throw strategyError("STRATEGY_ERROR", "A canonical backtest symbol is required", { strategyId: id });
        }

        const binder = symbols();
        const binding = binder.bindSymbol(instance.symbols || [], requestedSymbol, {
            allowOutsideUniverse:
                strategyRef.allowOutsideUniverse === true || context.allowOutsideUniverse === true
        });
        binder.rescopeStrategy(instance, binding, { mode: "BACKTEST" });

        return {
            instance,
            strategyId: id,
            strategyName: record.name || id,
            sourceHash: computedHash,
            versionId: strategyRef.versionId || null,
            params: { ...instance.params },
            symbol: binding.canonical,
            binding
        };
    };
}

/**
 * Wrap the engine loader in the package strategy port.
 *
 * @param {{ loadStrategy: Function, relayLog?: Function }} options
 */
function createStrategyPort({ loadStrategy, relayLog = null } = {}) {
    return createStrategyAdapter({ loadStrategy, relayLog });
}

/**
 * Convenience composition used by the engine worker: DB-backed loader plus the
 * package lifecycle/logging adapter. `relayLog` receives `(entry, {runtimeId,symbol})`.
 */
function createEngineStrategyPort(options = {}) {
    const loadStrategy = options.loadStrategy || createDbStrategyLoader(options.dependencies || {});
    return createStrategyPort({ loadStrategy, relayLog: options.relayLog || null });
}

module.exports = {
    createDbStrategyLoader,
    createStrategyPort,
    createEngineStrategyPort,
    sha256Hex
};