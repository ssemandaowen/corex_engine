"use strict";

/**
 * CoreX Strategy Bootloader
 *
 * PHASE RESPONSIBILITIES
 * ──────────────────────
 * boot / init   → DISCOVER + VALIDATE + COMPILE (class only) + extract schema
 *                 Registry entry has: { id, source, StrategyClass, schema, metadata }
 *                 NO instance. NO broker. NO runtime state.
 *
 * startStrategy → called by runtimeService when a user presses START
 *                 Instantiates the class, hands the instance to RuntimeLifecycle.boot()
 *
 * stopStrategy  → called by runtimeService when a user presses STOP
 *                 Delegates teardown to RuntimeLifecycle.terminate()
 *                 Removes instance from RuntimeRegistry — bootloader registry keeps metadata
 *
 * reloadStrategy → re-runs VALIDATE + COMPILE on updated code, replaces StrategyClass
 *                  Does NOT restart running instances automatically
 */

const logger          = require('@utils/logger');
const crypto          = require('crypto');
const { bus, EVENTS } = require('@events/bus');
const { validateStrategyCode } = require('@utils/security');
const stateManager    = require('@utils/stateController');
const { verifyStrategyFile } = require('@core/services/hashVerifier');
const db              = require('@core/services/postgres');
const { StrategyCompiler } = require('@core/services/strategyCompiler');
const { ComponentLifecycle, STATES } = require('@core/core/lifecycle/ComponentLifecycle');
const { assertSafeInstance }           = require('corex-strategy-engine');
const RuntimeLifecycle               = require('@core/core/runtime/RuntimeLifecycle');
const runtimeRegistry                = require('@core/core/runtime/RuntimeRegistry');
const { parseScopedId }              = require('@core/services/userScope');

const log = logger.createModuleLogger('STRATEGY_BOOTLOADER', {
    category: 'strategy',
    ui: true,
    uiLevels: ['info', 'warn', 'error']
});

const _metaRegistry = new Map();
const _startInFlight = new Set();

// Monotonic stop-request counters, one per runtimeId. A stop request is a user
// intent that outlives the stop itself: the engine's recovery loop must not
// restart a runtime the user asked to stop, and a request that lands while
// recovery is already awaiting its own stop leaves no registry entry and no
// ledger record to observe. Callers that are not user-initiated (the recovery
// loop) pass `internal: true` and do not move the counter.
const _stopRequestSeq = new Map();

function noteStopRequest(runtimeId) {
    const key = String(runtimeId || '');
    if (!key) return 0;
    const next = (_stopRequestSeq.get(key) || 0) + 1;
    _stopRequestSeq.set(key, next);
    return next;
}

function getStopRequestSeq(runtimeId) {
    return _stopRequestSeq.get(String(runtimeId || '')) || 0;
}

let _engine    = null;
let _compiler  = null;
let _lifecycle = null;

function _hashSource(code) {
    return crypto.createHash('sha256').update(String(code || '')).digest('hex');
}

function _envFalse(value) {
    return ['0', 'false', 'no', 'off'].includes(String(value || '').trim().toLowerCase());
}

function _makeLifecycle() {
    return new ComponentLifecycle('STRATEGY_BOOTLOADER', { category: 'strategy' });
}

function _makeCompiler() {
    return new StrategyCompiler();
}

async function _compileToClass(id, code) {
    const compiler = _compiler || (_compiler = _makeCompiler());
    const securityOk = validateStrategyCode(code);
    if (!securityOk) {
        return { ok: false, error: 'Security validation failed: code contains forbidden patterns' };
    }

    const hashCheck = await verifyStrategyFile({ strategyName: id, filePath: null, code });
    if (!hashCheck.ok) {
        return { ok: false, error: `Hash verification failed: ${hashCheck.reason}` };
    }

    const result = await compiler.compile(code, id);
    if (!result.success) {
        return { ok: false, error: result.error };
    }

    const StrategyClass = result.instance?.constructor;
    if (typeof StrategyClass !== 'function') {
        return { ok: false, error: 'Compiler did not produce a valid constructor' };
    }

    // compiler.compile() already extracted schema/symbols/timeframe/className
    // during its own contract-validation pass — reuse it rather than
    // re-deriving the same fields from result.instance a second time.
    const schema = result.metadata?.schema || {};
    const metadata = {
        symbols:          result.metadata?.symbols || (Array.isArray(result.instance.symbols) ? result.instance.symbols : []),
        timeframe:        result.metadata?.timeframe || result.instance.timeframe || '1m',
        lookback:         Number(result.instance.lookback || 0),
        max_data_history: Number(result.instance.max_data_history || 500),
        className:        result.metadata?.className || StrategyClass.name || id,
        compiledAt:       Date.now(),
        codeLength:       code.length,
    };

    if (typeof result.instance.destroy === 'function') {
        try { result.instance.destroy(); } catch (_) {}
    }

    return { ok: true, StrategyClass, schema, metadata };
}

async function init(engine) {
    if (!engine) throw new Error('StrategyBootloader requires an engine instance');
    _engine   = engine;
    _lifecycle = _lifecycle || _makeLifecycle();
    _lifecycle.transition(STATES.INITIALIZING, { reason: 'init' });

    log.info('StrategyBootloader init — engine starting empty');

    bus.on(EVENTS.SYSTEM.SETTINGS_UPDATED, ({ id, params } = {}) => {
        _handleRuntimeParamUpdate(id, params).catch(err =>
            log.warn(`[PARAMS] runtime update failed for ${id}: ${err.message}`)
        );
    });

    await _restoreDesiredRuntimeStates();

    _lifecycle.transition(STATES.RUNNING, {
        registered: _metaRegistry.size
    });

    log.info(`StrategyBootloader ready — ${_metaRegistry.size} strategies in registry`);
}

async function _compileAndRegisterMeta(id, code, dbRow = {}) {
    const updatedAt = dbRow.updated_at ? new Date(dbRow.updated_at).getTime() : Date.now();
    const compiledHash = _hashSource(code);

    const existing = _metaRegistry.get(id);
    if (existing && existing.compiledHash === compiledHash && existing.status === 'COMPILED') {
        return existing;
    }

    if (
        dbRow.compiled_hash === compiledHash &&
        dbRow.schema &&
        typeof dbRow.schema === 'object'
    ) {
        const cached = {
            id,
            StrategyClass: null,
            source: code,
            schema: dbRow.schema || {},
            metadata: dbRow.compiled_metadata || {},
            status: 'CACHED',
            error: null,
            updatedAt,
            compiledAt: null,
            compiledHash,
            runtimeMode:   dbRow.runtime_mode  || 'PAPER',
            runtimeParams: dbRow.runtime_params || {},
            runtimeState:  dbRow.runtime_state  || 'STOPPED',
        };
        _metaRegistry.set(id, cached);
        stateManager.commit(id, 'STAGED', { reason: 'compile_cache' });
        return cached;
    }

    const result = await _compileToClass(id, code);

    if (!result.ok) {
        _metaRegistry.set(id, {
            id,
            StrategyClass: null,
            source: code,
            schema: {},
            metadata: {},
            status: 'ERROR',
            error: result.error,
            updatedAt,
            compiledAt: null,
            compiledHash,
            runtimeMode:   dbRow.runtime_mode  || 'PAPER',
            runtimeParams: dbRow.runtime_params || {},
            runtimeState:  dbRow.runtime_state  || 'STOPPED',
        });
        stateManager.commit(id, 'ERROR', { reason: result.error });
        return null;
    }

    const entry = {
        id,
        StrategyClass: result.StrategyClass,
        source: code,
        schema: result.schema,
        metadata: result.metadata,
        status: 'COMPILED',
        error: null,
        updatedAt,
        compiledAt: Date.now(),
        compiledHash,
        runtimeMode:   dbRow.runtime_mode  || 'PAPER',
        runtimeParams: dbRow.runtime_params || {},
        runtimeState:  dbRow.runtime_state  || 'STOPPED',
    };

    _metaRegistry.set(id, entry);
    stateManager.commit(id, 'STAGED', { reason: 'compiled' });
    _updateRuntimeStateInDb(id, {
        schema: result.schema,
        compiledHash,
        compiledMetadata: result.metadata,
    }).catch(err => log.warn(`[COMPILE] Failed to persist cache for ${id}: ${err.message}`));

    return entry;
}

async function _ensureCompiled(id, meta) {
    if (meta?.StrategyClass) return meta;
    if (!meta?.source) throw new Error(`Strategy '${id}' has no source code to compile`);

    const existing = _metaRegistry.get(id);
    if (existing) {
        existing.compiledHash = null;
        existing.updatedAt = 0;
    }
    const compiled = await _compileAndRegisterMeta(id, meta.source, {
        runtime_mode: meta.runtimeMode,
        runtime_params: meta.runtimeParams,
        runtime_state: meta.runtimeState,
    });
    if (!compiled?.StrategyClass) {
        throw new Error(`Strategy '${id}' failed on-demand compile`);
    }
    return compiled;
}

/**
 * Reconcile desired-state rows whose strategy no longer exists.
 *
 * `strategy_runtimes` has no foreign key onto `strategies`, so deleting a
 * strategy leaves its ACTIVE rows behind. Restore reads exactly those rows, so
 * every boot retried a start that can only fail ("not found in DB") and the
 * orphan stayed ACTIVE forever — and would start by itself again if the name
 * were ever re-registered.
 *
 * Rows are marked STOPPED, which is what restore already ignores, so this is
 * the smallest change that stops the retry loop without deleting history.
 * Only orphans are touched: a row whose strategy exists is never modified.
 */
async function _reconcileOrphanedRuntimeStates() {
    if (!db.hasDbConfig()) return { reconciled: 0, runtimeIds: [] };
    try {
        const { rows } = await db.query(
            `UPDATE strategy_runtimes
                SET actual_state = 'STOPPED', updated_at = NOW()
              WHERE actual_state = 'ACTIVE'
                AND NOT EXISTS (
                    SELECT 1 FROM strategies s WHERE s.name = strategy_runtimes.strategy_name
                )
              RETURNING runtime_id, strategy_name, user_id, account_id, runtime_mode`
        );
        const reconciled = rows || [];
        for (const row of reconciled) {
            _writeRestoreLog({
                runtimeId: row.runtime_id, userId: row.user_id, accountId: row.account_id,
                mode: row.runtime_mode, outcome: "SKIPPED", reason: "STRATEGY_NOT_FOUND",
            });
        }
        return { reconciled: reconciled.length, runtimeIds: reconciled.map(r => r.runtime_id) };
    } catch (err) {
        // Never block restoration because reconciliation failed: the worst case
        // is the previous behaviour (a failed restore attempt per orphan).
        _writeRestoreLog({
            runtimeId: "*", userId: "unknown", accountId: "unknown", mode: "UNKNOWN",
            outcome: "FAILED", reason: "ORPHAN_RECONCILIATION_FAILED",
        });
        return { reconciled: 0, runtimeIds: [], error: err.message };
    }
}

function _restoreLogMessage({ runtimeId, userId, accountId, mode, outcome, reason } = {}) {
    return `[RESTORE] runtime=${runtimeId || "unknown"} owner=${userId || "unknown"} ` +
        `account=${accountId || "unknown"} mode=${mode || "UNKNOWN"} ` +
        `outcome=${outcome || "UNKNOWN"} reason=${reason || "NONE"}`;
}

function _writeRestoreLog(fields = {}) {
    const safeFields = {
        runtimeId: fields.runtimeId || "unknown",
        userId: fields.userId || "unknown",
        accountId: fields.accountId || "unknown",
        mode: fields.mode || "UNKNOWN",
        outcome: fields.outcome || "UNKNOWN",
        reason: fields.reason || "NONE",
    };
    const write = safeFields.outcome === "RESTORED" ? log.info : log.warn;
    write(_restoreLogMessage(safeFields), safeFields);
}

async function _restoreDesiredRuntimeStates() {
    if (!db.hasDbConfig()) return;
    if (_envFalse(process.env.COREX_RESTORE_ON_BOOT)) return;
    try {
        // Reconcile first: an orphaned ACTIVE row can never be restored, so it
        // must not reach the restore loop (and must not be retried every boot).
        await _reconcileOrphanedRuntimeStates();

        // strategy_runtimes holds one row per runtime that was actually
        // ACTIVE (strategy + symbol + mode + params) — restore exactly
        // that set. No guessing a symbol, no loading every strategy.
        const { rows } = await db.query(
            `SELECT runtime_id, strategy_name, user_id, account_id, symbol, runtime_mode, params,
                    data_connection_id, data_connection_settings_version, data_connection_mode,
                    execution_connection_id, execution_settings_version,
                    risk_settings_snapshot, risk_schema_version, risk_settings_version,
                    risk_max_drawdown_pct, risk_initial_allocation
             FROM strategy_runtimes
             WHERE actual_state = 'ACTIVE'
             ORDER BY strategy_name ASC`
        );
        for (const row of rows || []) {
            const id = String(row?.strategy_name || '').trim();
            const symbol = String(row?.symbol || '').trim();
            if (!id || !symbol) {
                _writeRestoreLog({
                    runtimeId: row.runtime_id, userId: row.user_id, accountId: row.account_id,
                    mode: row.runtime_mode, outcome: "SKIPPED", reason: "RUNTIME_IDENTITY_INCOMPLETE",
                });
                continue;
            }
            const riskSettingsSnapshot = row.risk_settings_snapshot || {
                schemaVersion: Number(row.risk_schema_version || 1),
                settingsVersion: Number(row.risk_settings_version || 0),
                maxDrawdownPct: Number(row.risk_max_drawdown_pct || 10),
            };
            const riskSettingsVersion = Number(riskSettingsSnapshot.settingsVersion ?? row.risk_settings_version ?? 0);
            const maxDrawdownPct = Number(riskSettingsSnapshot.maxDrawdownPct ?? row.risk_max_drawdown_pct);
            const hasRiskSettingsPin = (row.risk_settings_snapshot != null || riskSettingsVersion > 0)
                && Number.isFinite(maxDrawdownPct) && maxDrawdownPct > 0 && maxDrawdownPct <= 100;
            const hasInitialAllocation = Number(row.risk_initial_allocation) > 0;
            const hasExecutionSettingsPin = !row.execution_connection_id
                || Number(row.execution_settings_version) > 0;
            if (String(row.runtime_mode || "").toUpperCase() === "PAPER"
                && (!row.account_id || !row.data_connection_id
                    || Number(row.data_connection_settings_version) <= 0
                    || row.data_connection_mode !== "PINNED"
                    || !hasRiskSettingsPin || !hasInitialAllocation || !hasExecutionSettingsPin)) {
                _writeRestoreLog({
                    runtimeId: row.runtime_id, userId: row.user_id, accountId: row.account_id,
                    mode: "PAPER", outcome: "SKIPPED", reason: "PAPER_RUNTIME_PINS_MISSING",
                });
                continue;
            }
            startStrategy(id, {
                userId: row.user_id,
                accountId: row.account_id,
                symbol,
                mode: row.runtime_mode,
                params: row.params || {},
                dataConnectionId: row.data_connection_id,
                dataConnectionSettingsVersion: row.data_connection_settings_version,
                executionConnectionId: row.execution_connection_id,
                executionSettingsVersion: row.execution_settings_version,
                riskSettingsSnapshot,
                initialCash: row.risk_initial_allocation == null ? undefined : String(row.risk_initial_allocation),
                isRecovery: true,
            }).then((result) => {
                const outcome = result?.ok ? "RESTORED" : "FAILED";
                const reason = result?.ok ? "NONE" : String(result?.reason || "START_FAILED").replace(/\s+/g, "_");
                _writeRestoreLog({
                    runtimeId: row.runtime_id, userId: row.user_id, accountId: row.account_id,
                    mode: row.runtime_mode, outcome, reason,
                });
            }).catch(err => _writeRestoreLog({
                runtimeId: row.runtime_id, userId: row.user_id, accountId: row.account_id,
                mode: row.runtime_mode, outcome: "FAILED",
                reason: String(err.message || "RESTORE_FAILED").replace(/\s+/g, "_"),
            }));
        }
    } catch (err) {
        _writeRestoreLog({
            runtimeId: "*", userId: "unknown", accountId: "unknown", mode: "UNKNOWN",
            outcome: "FAILED", reason: "RESTORE_QUERY_FAILED",
        });
    }
}

/**
 * Upsert a runtime's desired state into strategy_runtimes so a future
 * restart restores exactly this (strategy, symbol, mode) combo — not a
 * guess at the strategy's first declared symbol.
 */
async function _saveRuntimeDesiredState({
    runtimeId, strategyName, userId, accountId, symbol, mode, params,
    dataConnectionId, dataConnectionSettingsVersion,
    executionConnectionId, executionSettingsVersion,
    riskSettingsSnapshot, riskInitialAllocation,
}) {
    if (!db.hasDbConfig()) return;
    const dataVersion = dataConnectionSettingsVersion == null ? null : Number(dataConnectionSettingsVersion);
    if (dataConnectionId && (!Number.isSafeInteger(dataVersion) || dataVersion < 1)) {
        throw new Error("DATA_CONNECTION_SETTINGS_VERSION_REQUIRED");
    }
    const dataConnectionMode = dataConnectionId ? "PINNED" : "UNRESOLVED";
    const executionId = executionConnectionId || null;
    const executionVersion = executionSettingsVersion == null ? null : Number(executionSettingsVersion);
    if ((executionId == null) !== (executionVersion == null)
        || (executionVersion != null && (!Number.isSafeInteger(executionVersion) || executionVersion < 1))) {
        throw new Error("EXECUTION_CONNECTION_SETTINGS_VERSION_REQUIRED");
    }
    const riskSchemaVersion = Number(riskSettingsSnapshot?.schemaVersion || 1);
    const riskSettingsVersion = Number(riskSettingsSnapshot?.settingsVersion || 0);
    const riskMaxDrawdownPct = Number(riskSettingsSnapshot?.maxDrawdownPct || 10);
    const initialAllocation = riskInitialAllocation == null
        ? (String(mode).toUpperCase() === "PAPER" ? null : "100000")
        : String(riskInitialAllocation);
    if (!Number.isSafeInteger(riskSchemaVersion) || riskSchemaVersion < 1
        || !Number.isSafeInteger(riskSettingsVersion) || riskSettingsVersion < 0
        || !Number.isFinite(riskMaxDrawdownPct) || riskMaxDrawdownPct <= 0 || riskMaxDrawdownPct > 100
        || initialAllocation == null || initialAllocation.trim() === "") {
        throw new Error("RUNTIME_RISK_SNAPSHOT_INVALID");
    }
    await db.query(
        `INSERT INTO strategy_runtimes (
            runtime_id, user_id, strategy_name, account_id, symbol, runtime_mode,
            actual_state, params, data_connection_id, data_connection_settings_version, data_connection_mode,
            execution_connection_id, execution_settings_version, risk_settings_snapshot,
            risk_schema_version, risk_settings_version, risk_max_drawdown_pct, risk_initial_allocation, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NOW())
         ON CONFLICT (runtime_id) DO UPDATE
         SET account_id = EXCLUDED.account_id,
             actual_state = 'ACTIVE',
             params = EXCLUDED.params,
             data_connection_id = EXCLUDED.data_connection_id,
             data_connection_settings_version = EXCLUDED.data_connection_settings_version,
             data_connection_mode = EXCLUDED.data_connection_mode,
             execution_connection_id = EXCLUDED.execution_connection_id,
             execution_settings_version = EXCLUDED.execution_settings_version,
             risk_settings_snapshot = EXCLUDED.risk_settings_snapshot,
             risk_schema_version = EXCLUDED.risk_schema_version,
             risk_settings_version = EXCLUDED.risk_settings_version,
             risk_max_drawdown_pct = EXCLUDED.risk_max_drawdown_pct,
             risk_initial_allocation = EXCLUDED.risk_initial_allocation,
             updated_at = NOW()`,
        [
            runtimeId, userId, strategyName, accountId || null, symbol, mode,
            JSON.stringify(params || {}), dataConnectionId || null,
            dataVersion, dataConnectionMode, executionId, executionVersion,
            riskSettingsSnapshot ? JSON.stringify(riskSettingsSnapshot) : null,
            riskSchemaVersion, riskSettingsVersion, riskMaxDrawdownPct, initialAllocation,
        ]
    );
}

/**
 * Mark a runtime stopped (or remove it) in strategy_runtimes so it's
 * excluded from the next boot's restore set.
 */
async function _clearRuntimeDesiredState(runtimeId) {
    if (!db.hasDbConfig()) return;
    await db.query(
        `UPDATE strategy_runtimes SET actual_state = 'STOPPED', updated_at = NOW() WHERE runtime_id = $1`,
        [runtimeId]
    );
}

async function _updateRuntimeStateInDb(id, data) {
    if (!db.hasDbConfig()) return;
    const sets = [];
    const vals = [];
    let i = 1;

    if (data.schema !== undefined) { sets.push(`schema = $${i++}`); vals.push(JSON.stringify(data.schema || {})); }
    if (data.compiledHash !== undefined) { sets.push(`compiled_hash = $${i++}`); vals.push(data.compiledHash); }
    if (data.compiledMetadata !== undefined) { sets.push(`compiled_metadata = $${i++}`); vals.push(JSON.stringify(data.compiledMetadata || {})); }
    if (data.runtimeParams !== undefined) { sets.push(`runtime_params = $${i++}`); vals.push(JSON.stringify(data.runtimeParams || {})); }
    if (data.runtimeMode !== undefined) { sets.push(`runtime_mode = $${i++}`); vals.push(data.runtimeMode); }
    if (data.runtimeState !== undefined) { sets.push(`runtime_state = $${i++}`); vals.push(data.runtimeState); }
    sets.push(`schema_updated_at = NOW()`);

    if (!sets.length) return;
    vals.push(id);

    try {
        await db.query(
            `UPDATE strategies SET ${sets.join(', ')} WHERE name = $${i}`,
            vals
        );
    } catch (err) {
        log.warn(`[PERSIST:${id}] update failed: ${err.message}`);
    }
}

async function _handleRuntimeParamUpdate(id, params) {
    if (!params || typeof params !== 'object') return;
    const meta = _metaRegistry.get(id);
    if (!meta) return;

    meta.runtimeParams = { ...(meta.runtimeParams || {}), ...params };

    for (const entry of runtimeRegistry.forStrategy(id)) {
        if (entry.instance) {
            if (typeof entry.instance.updateParams === 'function') {
                entry.instance.updateParams(params);
            } else if (entry.instance.params) {
                entry.instance.params = { ...(entry.instance.params || {}), ...params };
            }
        }
        entry.params = { ...(entry.params || {}), ...params };
    }
}

function getActiveSymbols() {
    return Array.from(new Set(runtimeRegistry.all().map(r => r.symbol)));
}

function getBootStats() {
    return { total: _metaRegistry.size };
}

async function bootStrategy(record) {
    const id = String(record?.name || '').trim();
    if (!id || !record.script_body) return null;
    return _compileAndRegisterMeta(id, record.script_body, record);
}

async function reloadStrategy(id) {
    if (!db.hasDbConfig()) return null;
    const { rows } = await db.query(
        `SELECT name, script_body, updated_at, runtime_mode, runtime_params, runtime_state
         FROM strategies WHERE name = $1 LIMIT 1`,
        [id]
    );
    const row = rows?.[0];
    if (!row) return null;
    const existing = _metaRegistry.get(id);
    if (existing) existing.updatedAt = 0;
    return _compileAndRegisterMeta(id, row.script_body, row);
}

async function startStrategy(id, options = {}) {
    const userId = options.userId || parseScopedId(id).userId || 'system';

    if (_startInFlight.has(id)) return { ok: false, reason: 'START_IN_PROGRESS' };
    _startInFlight.add(id);

    try {
        let meta = _metaRegistry.get(id);
        if (!meta) {
            const { rows } = await db.query(
                `SELECT name, script_body, updated_at, runtime_mode, runtime_params, runtime_state,
                        schema, compiled_hash, compiled_metadata
                 FROM strategies
                 WHERE name = $1 LIMIT 1`,
                [id]
            );
            const dbRow = rows?.[0];
            if (!dbRow) throw new Error(`Strategy '${id}' not found in DB`);
            meta = await _compileAndRegisterMeta(id, dbRow.script_body, dbRow);
        }

        if (!meta || meta.status === 'ERROR') throw new Error(`Strategy '${id}' not compiled`);
        meta = await _ensureCompiled(id, meta);

        const mode = String(options.mode || meta.runtimeMode || 'PAPER').toUpperCase();

        // ── Symbol selection (TradingView model) ───────────────────────────
        // A strategy declares the *universe* of symbols it knows how to trade
        // (its `symbols` array). Starting a runtime is choosing which one
        // chart it runs on for this instance — same script, one symbol,
        // exactly like applying an indicator/strategy to a specific chart.
        const declaredSymbols = (meta.metadata?.symbols || []).map(s => String(s).toUpperCase());
        if (declaredSymbols.length === 0) {
            throw new Error(`Strategy '${id}' declares no symbols — nothing to select`);
        }
        let symbol = options.symbol ? String(options.symbol).toUpperCase() : declaredSymbols[0];
        if (!declaredSymbols.includes(symbol)) {
            // Don't hard-fail on a symbol the client sent that isn't in the
            // universe (e.g. a stale 'EURUSD' default) — fall back to the first
            // declared symbol so the runtime still boots on a valid chart
            // instead of erroring out. Surfaced as a warning for observability.
            logger.warn(
                `[STRATEGY_BOOTLOADER] Symbol '${symbol}' not in ${id} universe ` +
                `(available: ${declaredSymbols.join(', ')}). Falling back to '${declaredSymbols[0]}'.`
            );
            symbol = declaredSymbols[0];
        }
        const runtimeId = `${id}::${symbol}::${mode}`;

        // Ownership is decided by the registry, not by this function: a live
        // entry means "already running", a pending reservation means "another
        // creation for this identity is still initializing".
        if (runtimeRegistry.has(runtimeId)) {
            return { ok: true, runtimeId, alreadyRunning: true };
        }
        if (runtimeRegistry.isReserved(runtimeId)) {
            const reservation = runtimeRegistry.getReservation(runtimeId);
            if (reservation && reservation.cleanupFailures && reservation.cleanupFailures.length > 0) {
                // A rollback could not finish: the identity is owned by a cleanup
                // that still has to be completed (stop), not by a running boot.
                return { ok: false, reason: "START_BLOCKED_CLEANUP_PENDING" };
            }
            return { ok: false, reason: "START_IN_PROGRESS" };
        }

        const instance = new meta.StrategyClass();
        assertSafeInstance(instance, meta.StrategyClass);

        // Re-scope the instance to exactly the selected symbol. The class
        // may declare several symbols in its own constructor (its supported
        // universe), but each *runtime* trades only the one chosen above —
        // this.symbols[0] and the dataManager must agree with that, not with
        // whatever the source code's super({symbols:[...]}) listed.
        if (typeof instance.resetState === 'function' && instance.dataManager) {
            instance.symbols = [symbol];
            instance.dataManager = new (instance.dataManager.constructor)({
                symbols: [symbol],
                maxHistory: instance.max_data_history || meta.metadata?.max_data_history || 500
            });
        } else {
            instance.symbols = [symbol];
        }

        const mergedParams = { ...(meta.schema ? Object.fromEntries(Object.entries(meta.schema).map(([k, v]) => [k, v.default])) : {}), ...(meta.runtimeParams || {}), ...(options.params || {}) };
        instance.params = mergedParams;

        // ── Restore persistent state from DB ──────────────────────────────────
        // Load the strategy's saved state JSON and populate this.state before
        // the first tick arrives, so state survives restarts transparently.
        if (instance.state && typeof instance.state.restore === "function" && db.hasDbConfig()) {
            try {
                const { rows: stateRows } = await db.query(
                    `SELECT runtime_state_data FROM strategies WHERE name = $1 LIMIT 1`, [id]
                );
                const stored = stateRows?.[0]?.runtime_state_data;
                if (stored && typeof stored === "object") {
                    instance.state.restore(stored);
                }
            } catch (_) { /* non-fatal — start with empty state */ }
        }

        const lifecycle = new RuntimeLifecycle();

        // Recovery disables a runtime on the runtimeId ledger when its retries are
        // exhausted. A manual start is the re-enable path: reopen the ledger first,
        // otherwise boot's WARMING_UP transition is rejected and the runtime is
        // stuck in DISABLED.
        if (stateManager.getStatus(runtimeId) === "DISABLED") {
            stateManager.commit(runtimeId, "STAGED", { reason: "manual_restart_after_disable" });
        }

        await lifecycle.boot({
            runtimeId,
            strategyInstance: instance,
            profile: {
                runtimeId,
                strategyName: id,
                mode,
                symbol,
                userId,
                accountId: options.accountId || null,
                initialCash: options.initialCash ?? null,
                isRecovery: options.isRecovery === true,
                connectorType: options.connectorType || "metaapi",
                dataConnectionId: options.dataConnectionId || null,
                dataConnectionSettingsVersion: options.dataConnectionSettingsVersion ?? null,
                executionConnectionId: options.executionConnectionId || null,
                executionSettingsVersion: options.executionSettingsVersion ?? null,
                riskSettingsSnapshot: options.riskSettingsSnapshot || undefined,
                params: mergedParams,
            }
        });

        stateManager.commit(id, 'ACTIVE', { runtimeId, reason: 'started' });
        const runtimeEntry = runtimeRegistry.get(runtimeId);
        await _saveRuntimeDesiredState({
            runtimeId,
            strategyName: id,
            userId,
            accountId: runtimeEntry?.accountId || options.accountId,
            symbol,
            mode,
            params: mergedParams,
            dataConnectionId: runtimeEntry?.dataConnectionId || options.dataConnectionId,
            dataConnectionSettingsVersion: runtimeEntry?.dataConnectionSnapshot?.settingsVersion
                ?? options.dataConnectionSettingsVersion,
            executionConnectionId: runtimeEntry?.executionConnectionId || options.executionConnectionId,
            executionSettingsVersion: runtimeEntry?.executionSettingsVersion ?? options.executionSettingsVersion,
            riskSettingsSnapshot: runtimeEntry?.riskSettingsSnapshot || options.riskSettingsSnapshot,
            riskInitialAllocation: runtimeEntry?.riskInitialAllocation ?? options.initialCash,
        }).catch(async (error) => {
            log.error(`[RUNTIME_STATE] Failed to persist desired-state pins for ${runtimeId}: ${error.message}`);
            await lifecycle.terminate(runtimeId).catch((cleanupError) => {
                log.error(`[RUNTIME_STATE] Runtime cleanup after persistence failure failed for ${runtimeId}: ${cleanupError.message}`);
            });
            const persistenceError = new Error("RUNTIME_PERSISTENCE_FAILED");
            persistenceError.code = "RUNTIME_PERSISTENCE_FAILED";
            throw persistenceError;
        });

        await _updateRuntimeStateInDb(id, { runtimeMode: mode, runtimeState: 'RUNNING' }).catch(() => {});

        return { ok: true, runtimeId, mode, symbol, params: mergedParams };
    } catch (err) {
        log.error(`[START] Failed to start ${id}: ${err.message}`);
        // A lost ownership race is a concurrency signal, not a server fault.
        if (err.code === "RUNTIME_ALREADY_OWNED") {
            return { ok: false, reason: "START_IN_PROGRESS" };
        }
        // The start was cancelled by a stop while it was booting: report it as a
        // cancellation, not as another start being in progress.
        if (err.code === "RUNTIME_ABORTED") {
            return { ok: false, reason: "START_CANCELLED" };
        }
        if (err.code === "RUNTIME_DELETION_IN_PROGRESS") {
            return { ok: false, reason: "STRATEGY_BEING_DELETED" };
        }
        return { ok: false, reason: err.message };
    } finally {
        _startInFlight.delete(id);
    }
}

/**
 * True while a start for this strategy id is still running.
 *
 * A start reserves its runtime identity only after loading and compiling the
 * strategy, so until then the registry cannot see it. Anything that would make
 * the strategy unreachable (a delete) has to treat it as busy, otherwise the
 * start would finish against a strategy row that no longer exists.
 */
function isStartInFlight(id) {
    return _startInFlight.has(String(id || '').trim());
}

async function stopStrategy(id, options = {}) {
    const userId = options.userId || parseScopedId(id).userId || 'system';
    // The frontend may send either the scoped id (userId::strategyName) or the
    // public/unscoped id (strategyName). Match both so Stop works regardless.
    const unscoped = id.includes('::') ? id.split('::').slice(1).join('::') : id;

    let targets = [];
    if (options.runtimeId) {
        targets = [options.runtimeId];
    } else {
        const matches = (r) =>
            (r.strategyName === id || r.strategyName === unscoped) &&
            (!r.userId || r.userId === userId || userId === 'system');

        targets = runtimeRegistry.registeredEntries()
            .filter(matches)
            .map(r => r.runtimeId);

        // A rollback whose cleanup failed leaves no registered entry, only a
        // reservation with cleanupFailures (and parked collaborators). Stop must
        // reach those too, otherwise the identity stays owned and unusable.
        const parked = runtimeRegistry.parkedReservations();
        for (const strategyName of [id, unscoped]) {
            for (const owned of runtimeRegistry.findOwnedByStrategy(strategyName)) {
                if (owned.phase !== "reserved") continue;
                const reservation = parked.find(r => r.runtimeId === owned.runtimeId);
                if (!reservation || !matches(reservation)) continue;
                if (!targets.includes(reservation.runtimeId)) targets.push(reservation.runtimeId);
            }
        }
    }

    if (!targets.length) return false;

    // Record the request before terminating: a stop that lands while the engine's
    // recovery loop is awaiting this call must still be observable to it.
    if (options.internal !== true) {
        for (const runtimeId of targets) noteStopRequest(runtimeId);
    }

    const lc = new RuntimeLifecycle();
    let anyOk = false;
    let cleanupFailed = false;
    for (const runtimeId of targets) {
        const ok = await lc.terminate(runtimeId);
        if (ok) {
            anyOk = true;
            await _clearRuntimeDesiredState(runtimeId).catch(() => {});
        } else if (runtimeRegistry.get(runtimeId) || runtimeRegistry.getReservation(runtimeId)) {
            // Still registered/reserved but not cleaned up: never a successful stop.
            cleanupFailed = true;
        }
    }

    if (cleanupFailed && !anyOk) {
        log.error(`[STOP] Runtime(s) still hold resources after cleanup failure: ${targets.join(', ')}`);
    }

    if (anyOk) {
        const stillActive = runtimeRegistry.all().some(r =>
            (r.strategyName === id || r.strategyName === unscoped) &&
            (!r.userId || r.userId === userId || userId === 'system'));
        if (!stillActive) {
            await _updateRuntimeStateInDb(id, { runtimeState: 'STOPPED' }).catch(() => {});
            setTimeout(() => {
                if (!runtimeRegistry.all().some(r =>
                    (r.strategyName === id || r.strategyName === unscoped) &&
                    (!r.userId || r.userId === userId || userId === 'system'))) {
                    _metaRegistry.delete(id);
                }
            }, 5 * 60 * 1000);
        }
        stateManager.commit(id, 'STOPPED', { reason: 'stopped' });
    }
    return anyOk;
}

function getActiveInstance(id, runtimeIdInput = null) {
    if (runtimeIdInput) {
        const entry = runtimeRegistry.get(runtimeIdInput);
        return entry ? entry.instance : null;
    }
    const entries = runtimeRegistry.forStrategy(id);
    return entries.length ? entries[0].instance : null;
}

async function saveParams(id, patch) {
    if (!patch || typeof patch !== 'object') return;
    const meta = _metaRegistry.get(id);
    if (meta) {
        meta.runtimeParams = { ...(meta.runtimeParams || {}), ...patch };
    }
    await _updateRuntimeStateInDb(id, {
        runtimeParams: meta?.runtimeParams || patch,
    });
}

function getMeta(id) {
    return _metaRegistry.get(id);
}

/**
 * Drop a strategy's metadata entry (e.g. after a rename or delete, where
 * the DB row under the old id no longer exists and the cached compile
 * result would otherwise go stale).
 * @param {string} id
 */
function invalidateMeta(id) {
    return _metaRegistry.delete(id);
}

/**
 * Alias of getMeta() — kept distinct so callers that conceptually want
 * "the strategy" (vs. explicitly "the metadata") have a stable name.
 * @param {string} id
 */
function getStrategy(id) {
    return _metaRegistry.get(id);
}

/**
 * All strategies currently known to the metadata registry (compiled or cached).
 * Does NOT filter by user — callers (broadcaster, runtimeService) scope by
 * userId themselves using the `userId::strategyName` prefix on `.id`.
 */
function listStrategies() {
    return Array.from(_metaRegistry.values());
}

/**
 * All live runtimes (across modes/symbols) for a strategy, scoped to a user.
 */
function getRuntimesForStrategy(id, userId = null) {
    return runtimeRegistry.all().filter(r =>
        r.strategyName === id && (!userId || r.userId === userId)
    );
}

async function instantiateFromSource(code, id) {
    const securityOk = validateStrategyCode(code);
    if (!securityOk) {
        throw new Error('Security validation failed: code contains forbidden patterns');
    }

    const hashCheck = await verifyStrategyFile({ strategyName: id, filePath: null, code });
    if (!hashCheck.ok) {
        throw new Error(`Hash verification failed: ${hashCheck.reason}`);
    }

    const compiler = _compiler || (_compiler = _makeCompiler());
    const result = await compiler.compile(code, id);
    if (!result.success) {
        throw new Error(`Compile failed: ${result.error}`);
    }

    return result.instance;
}

module.exports = {
    init,
    bootStrategy,
    reloadStrategy,
    startStrategy,
    isStartInFlight,
    stopStrategy,
    getStopRequestSeq,
    getStrategy,
    getMeta,
    invalidateMeta,
    listStrategies,
    getActiveSymbols,
    getBootStats,
    getActiveInstance,
    getRuntimesForStrategy,
    saveParams,
    instantiateFromSource,
    _restoreLogMessage,
};