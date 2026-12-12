"use strict";

const loader = require("@core/core/loader/StrategyLoader");
const stateManager = require("@utils/stateController");
const eventBus = require("@events/bus");
const { EVENTS } = require("@events/bus");
const logger = require("@utils/logger");
const analytics = require("@utils/analytics");
const { ParamSchema } = require("corex-strategy-engine");
const RuntimeRegistry = require("@core/core/runtime/RuntimeRegistry");

const log = logger.createModuleLogger("RUNTIME_SERVICE");

class RuntimeService {
    /**
     * Start (or attach to) a strategy runtime.
     * @param {string} strategyId - scoped id "userId::strategyName"
     * @param {object} options - { mode, symbol, userId, params, initialCash, connectorType }
     * @returns {Promise<{ ok: boolean, runtimeId?: string, alreadyRunning?: boolean }>}
     */
    async startStrategy(strategyId, options = {}) {
        log.info(`runtimeService.startStrategy ${strategyId}`);
        const result = await loader.start(strategyId, options);
        if (!result || !result.ok) {
            const reason = result?.reason || "unknown error";
            const error = new Error(`Strategy ${strategyId} not found or failed to start: ${reason}`);
            // Preserve the machine-readable reason (e.g. DATA_CONNECTION_*)
            // so the HTTP boundary can answer 4xx instead of a generic 500.
            error.code = result?.reason || null;
            throw error;
        }
        return result;
    }

    /**
     * Stop a strategy runtime.
     * @param {string} strategyId - scoped id
     * @param {object} [options] - optionally { runtimeId, userId } to target a specific runtime
     */
    async stopStrategy(strategyId, options = {}) {
        const userId = options.userId || String(strategyId || "").split("::")[0] || "system";
        const source = options.source || (options.internal === true ? "engine_internal" : "explicit_request");
        log.info(`runtimeService.stopStrategy ${strategyId}`, {
            userId,
            runtimeId: options.runtimeId || null,
            source
        });
        const ok = await loader.stop(strategyId, { ...options, userId, source });
        return ok;
    }

    /**
     * Restart a strategy: recompile from latest source, then re-start any
     * runtimes that were active before reload.
     */
    async restartStrategy(strategyId, options = {}) {
        log.info(`runtimeService.restartStrategy ${strategyId}`);

        const userId = options.userId || strategyId.split("::")[0] || "system";
        const activeRuntimes = loader.getRuntimes(strategyId, userId);

        const reloaded = await loader.reload(strategyId);
        if (!reloaded) throw new Error(`Strategy ${strategyId} restart failed: reload failed`);

        if (!activeRuntimes.length) {
            return { success: true, message: "Strategy recompiled. No active runtimes to restart." };
        }

        const restarted = [];
        for (const runtime of activeRuntimes) {
            await loader.stop(strategyId, { runtimeId: runtime.runtimeId, userId });
            const result = await loader.start(strategyId, {
                mode: runtime.mode,
                symbol: runtime.symbol,
                userId,
                accountId: runtime.accountId || undefined,
                ...(runtime.dataConnectionId ? { dataConnectionId: runtime.dataConnectionId } : {}),
                ...(runtime.dataConnectionSnapshot?.settingsVersion
                    ? { dataConnectionSettingsVersion: runtime.dataConnectionSnapshot.settingsVersion }
                    : {}),
                params: runtime.params,
            });
            if (result?.ok) restarted.push(result.runtimeId);
        }

        return { success: true, restarted, message: "Strategy reloaded and runtimes restarted." };
    }

    /**
     * Patch params on a strategy. If the strategy has active runtimes, the
     * patch is hot-applied to each running instance via the param-update
     * event; otherwise it is just persisted for the next start.
     */
    async patchParams(strategyId, patch) {
        if (!patch || typeof patch !== "object") {
            throw new Error("patch must be an object");
        }
        const meta = loader.getMeta(strategyId);
        if (!meta) throw new Error(`Strategy ${strategyId} not found in registry`);

        const currentParams = meta.runtimeParams || {};
        const schema = meta.schema || {};
        const validation = ParamSchema.applyPatch(currentParams, patch, schema);
        if (!validation.valid) {
            return {
                success: false,
                error: "VALIDATION_FAILED",
                errors: validation.errors
            };
        }

        const userId = strategyId.split("::")[0] || "system";
        const activeRuntimes = loader.getRuntimes(strategyId, userId);

        // Persist and broadcast the validated/coerced values, not the raw request
        // body. The live instance receives coerced params via ParamSchema, so
        // storing the raw patch would let the database and the running strategy
        // disagree (e.g. "1.5" persisted as a string, live as a number) and the
        // strategy would reload with the wrong type after a restart.
        const applied = validation.applied;

        await loader.saveParams(strategyId, applied);

        if (activeRuntimes.length) {
            eventBus.bus.emit(EVENTS.SYSTEM.SETTINGS_UPDATED, {
                id: strategyId,
                params: applied,
            });

            eventBus.bus.emit(EVENTS.STRATEGY.PARAMS_UPDATED, {
                strategyId,
                changed: applied,
                ts: Date.now(),
            });

            return { success: true, message: "Parameters hot-swapped and persisted." };
        }

        return { success: true, message: "Parameters saved for next start." };
    }

    /**
     * Reset a strategy's params back to its schema defaults.
     */
    async resetParams(strategyId) {
        const meta = loader.getMeta(strategyId);
        if (!meta) throw new Error(`Strategy ${strategyId} not found in registry`);

        let defaults = {};
        if (meta.schema && typeof meta.schema === "object") {
            defaults = Object.fromEntries(
                Object.entries(meta.schema).map(([key, def]) => [key, def?.default])
            );
        }

        if (!Object.keys(defaults).length && meta.source) {
            try {
                const fresh = await loader.instantiateFromSource(meta.source, strategyId);
                if (fresh && typeof fresh._applyDefaults === "function") {
                    fresh._applyDefaults();
                }
                defaults = fresh?.params || {};
                if (fresh && typeof fresh.destroy === "function") {
                    try { fresh.destroy(); } catch (_) { /* best effort */ }
                }
            } catch (e) {
                log.warn(`[RESET_PARAMS:${strategyId}] fresh instantiate failed: ${e.message}`);
            }
        }

        await this.patchParams(strategyId, defaults || {});

        return { success: true, payload: defaults || {}, message: "Defaults restored and persisted." };
    }

    /**
     * Status for a single strategy (metadata + runtime status of its
     * first active runtime, if any).
     */
    getStatus(strategyId) {
        const meta = loader.getMeta(strategyId);
        if (!meta) return null;

        const status = stateManager.getStatus(strategyId);
        const userId = strategyId.split("::")[0] || "system";
        const runtimes = loader.getRuntimes(strategyId, userId);
        const primary = runtimes[0] || null;
        const instance = primary?.instance || null;

        return {
            id: strategyId,
            status,
            mode: String(primary?.mode || meta.runtimeMode || "PAPER").toUpperCase(),
            params: instance?.params || meta.runtimeParams || {},
            schema: meta.schema || {},
            uptime: primary ? Math.floor((Date.now() - primary.startedAt) / 1000) : 0,
            runtimeId: primary?.runtimeId || null,
            symbols: runtimes.map((r) => r.symbol),
        };
    }

    /**
     * Status for every strategy currently known to the metadata registry
     * (compiled or cached), merged with live runtime info where present.
     */
    getAllStatus() {
        const strategies = loader.listStrategies();
        const out = {};
        for (const meta of strategies) {
            const id = meta.id;
            const status = stateManager.getStatus(id);
            const userId = id.split("::")[0] || "system";
            const runtimes = loader.getRuntimes(id, userId);
            const primary = runtimes[0] || null;
            const instance = primary?.instance || null;

            out[id] = {
                id,
                name: id,
                status,
                mode: String(primary?.mode || meta.runtimeMode || "PAPER").toUpperCase(),
                params: instance?.params || meta.runtimeParams || {},
                schema: meta.schema || {},
                uptime: primary ? Math.floor((Date.now() - primary.startedAt) / 1000) : 0,
                startedAt: primary?.startedAt || null,
                symbols: runtimes.map((r) => r.symbol),
            };
        }
        return out;
    }

    /**
     * Active in-process broker for a user's runtime in a given mode.
     * RuntimeRegistry is the authoritative live workspace registry; the old
     * broker/liveStore + broker/paperStore helpers read a status map whose keys
     * never matched the runtimeId format and returned null in practice.
     *
     * @param {string} mode - 'paper' | 'live' (case-insensitive)
     * @param {string} [userId] - user or account id
     * @returns {object|null} live broker instance, or null when no runtime is active
     */
    getBrokerForMode(mode, userId) {
        const canonicalMode = String(mode || "").trim().toUpperCase();
        if (!canonicalMode) return null;

        const entries = RuntimeRegistry.all();
        const match = entries.find((entry) =>
            entry.mode === canonicalMode &&
            entry.broker &&
            (!userId || entry.userId === userId || entry.accountId === userId)
        );

        return match?.broker || null;
    }

    /**
     * Performance metrics for a strategy's primary active runtime.
     * @param {string} strategyId
     * @param {object} [options] - optionally { runtimeId } to target a specific runtime
     */
    getMetrics(strategyId, options = {}) {
        const userId = strategyId.split("::")[0] || "system";
        const instance = loader.getActiveInstance(strategyId, options.runtimeId);
        if (!instance) return null;

        const runtimes = loader.getRuntimes(strategyId, userId);
        const entry = options.runtimeId
            ? runtimes.find((r) => r.runtimeId === options.runtimeId)
            : runtimes[0];

        const broker = entry?.broker;
        if (broker && typeof broker.getPerformanceMetrics === "function") {
            return broker.getPerformanceMetrics();
        }
        return { trades: [], finalEquity: 0 };
    }

    /**
     * Telemetry (status + metrics + position + params/schema) for a
     * strategy's primary active runtime.
     * @param {string} strategyId
     * @param {object} [options] - optionally { runtimeId }
     */
    getTelemetry(strategyId, options = {}) {
        const userId = strategyId.split("::")[0] || "system";
        const instance = loader.getActiveInstance(strategyId, options.runtimeId);
        if (!instance) return null;

        const runtimes = loader.getRuntimes(strategyId, userId);
        const entry = options.runtimeId
            ? runtimes.find((r) => r.runtimeId === options.runtimeId)
            : runtimes[0];

        const broker = entry?.broker;
        const metrics = (broker && typeof broker.getPerformanceMetrics === "function")
            ? broker.getPerformanceMetrics()
            : { trades: [], finalEquity: 0 };

        const position = (broker && typeof broker.getPositionSnapshot === "function")
            ? broker.getPositionSnapshot()
            : { positions: {}, openCount: 0, totalUnrealized: 0 };

        return {
            status: stateManager.getStatus(strategyId),
            runtimeId: entry?.runtimeId || null,
            mode: entry?.mode || null,
            symbol: entry?.symbol || null,
            metrics,
            position,
            uptime: entry ? Math.floor((Date.now() - entry.startedAt) / 1000) : 0,
            params: instance.params || {},
            schema: instance.schema || {},
        };
    }
}

module.exports = new RuntimeService();