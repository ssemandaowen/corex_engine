"use strict";

/**
 * engine/core/loader/StrategyLoader.js
 *
 * Public facade for the strategy bootloader.
 * This is what controllers, runtimeService, and tests should import.
 * Never import engine/strategyLoader.js directly from outside engine/.
 */

const bootloader = require("@core/strategyLoader");
const { resolveRuntimeDataConnection } = require("@core/services/runtimeConnectionSelection");

class StrategyLoader {
    /**
     * Initialise: compile all strategies from DB, restore running states.
     * @param {object} engine
     */
    async init(engine) {
        return bootloader.init(engine);
    }

    /**
     * Compile a strategy record to metadata (class + schema). No instance created.
     * @param {object} record - { name, script_body, updated_at, ... }
     */
    async load(record) {
        return bootloader.bootStrategy(record);
    }

    /**
     * Re-compile a strategy from DB after code change.
     * @param {string} id
     */
    async reload(id) {
        return bootloader.reloadStrategy(id);
    }

    /**
     * Instantiate and start a strategy runtime.
     *
     * PAPER/LIVE runtimes are only started with an account-owned market-data
     * connection, resolved and pinned here. A runtime never inherits a
     * process-wide provider or the latest settings of a connection it did not
     * select. There is no automatic cross-connection fallback.
     *
     * @param {string} id
     * @param {object} options - { mode, symbol, userId, accountId, dataConnectionId,
     *   dataConnectionSettingsVersion, initialCash, params, connectorType }
     */
    async start(id, options = {}) {
        const mode = String(options.mode || "PAPER").toUpperCase();
        if (mode === "PAPER" || mode === "LIVE") {
            const selection = await resolveRuntimeDataConnection({
                accountId: options.accountId,
                connectionId: options.dataConnectionId,
                settingsVersion: options.dataConnectionSettingsVersion
            });
            if (!selection.ok) return selection;
            return bootloader.startStrategy(id, {
                ...options,
                mode,
                dataConnectionId: selection.connectionId,
                dataConnectionSettingsVersion: selection.settingsVersion
            });
        }
        return bootloader.startStrategy(id, options);
    }

    /**
     * Stop a running strategy and destroy its instance.
     * @param {string} id
     * @param {object} options - optionally { runtimeId }
     */
    async stop(id, options = {}) {
        return bootloader.stopStrategy(id, options);
    }

    /**
     * Get metadata entry for a strategy (schema, metadata, status).
     * Returns null if not compiled. Does NOT return a live instance.
     * @param {string} id
     */
    get(id) {
        return bootloader.getStrategy(id);
    }

    /**
     * Alias of get() — explicit naming for metadata-only lookups.
     */
    getMeta(id) {
        return bootloader.getMeta(id);
    }

    /**
     * Schema state for a strategy, compiled on demand and persisted before
     * returning. Resolves to { status, schema, error? } or null when missing.
     * @param {string} id
     */
    async getSchemaState(id) {
        return bootloader.getSchemaState(id);
    }

    /**
     * True while a start for this strategy is still initializing.
     *
     * A start owns nothing until it reserves its runtime identity, so an
     * in-flight start is invisible to the registry. Callers that are about to
     * make the strategy unreachable (delete) must treat it as busy.
     * @param {string} id
     */
    isStartInFlight(id) {
        return bootloader.isStartInFlight(id);
    }

    /**
     * Drop a cached metadata entry (e.g. after rename/delete) so a stale
     * compile result under the old id isn't served again.
     * @param {string} id
     */
    invalidate(id) {
        return bootloader.invalidateMeta(id);
    }

    /**
     * Get the live strategy instance for a strategy.
     * If runtimeId is provided, returns that specific runtime's instance.
     * Otherwise returns the first active runtime's instance for the strategy.
     * @param {string} id
     * @param {string} [runtimeId]
     */
    getActiveInstance(id, runtimeId = null) {
        return bootloader.getActiveInstance(id, runtimeId);
    }

    /**
     * All live runtimes for a strategy, optionally scoped to a user.
     * @param {string} id
     * @param {string} [userId]
     */
    getRuntimes(id, userId = null) {
        return bootloader.getRuntimesForStrategy(id, userId);
    }

    /**
     * Persist a params patch to the metadata registry and DB.
     * @param {string} id
     * @param {object} patch
     */
    async saveParams(id, patch) {
        return bootloader.saveParams(id, patch);
    }

    /**
     * Dry-run validate arbitrary strategy source against the authoritative
     * compiler. Nothing is persisted and no registry entry is changed.
     * @param {string} source
     * @param {string} id
     */
    async validateSource(source, id) {
        return bootloader.validateSource(source, id);
    }

    /**
     * Instantiate a fresh strategy instance from raw source code,
     * without registering it. Used to extract schema defaults.
     * @param {string} source
     * @param {string} id
     */
    async instantiateFromSource(source, id) {
        return bootloader.instantiateFromSource(source, id);
    }



    /**
     * List all strategies with their live runtime status.
     */
    listStrategies() {
        return bootloader.listStrategies();
    }

    /**
     * Get symbols tracked across all compiled strategies.
     */
    getActiveSymbols() {
        return bootloader.getActiveSymbols();
    }

    getBootStats() {
        return bootloader.getBootStats();
    }
}

module.exports = new StrategyLoader();