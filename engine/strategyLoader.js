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
const RuntimeDesiredStateRepository = require('@core/services/runtimeDesiredStateRepository');
const runtimeDesiredStateRepository = new RuntimeDesiredStateRepository({ db });
const { StrategyCompiler } = require('@core/services/strategyCompiler');
const { ComponentLifecycle, STATES } = require('@core/core/lifecycle/ComponentLifecycle');
const { assertSafeInstance }           = require('corex-strategy-engine');
const { resolveParams, ParamResolutionError } = require('corex-strategy-engine');
const RuntimeLifecycle               = require('@core/core/runtime/RuntimeLifecycle');
const runtimeRegistry                = require('@core/core/runtime/RuntimeRegistry');
const { bindSymbol, rescopeStrategy, runtimeIdFor } = require('@core/core/runtime/SymbolBinder');
const { parseScopedId }              = require('@core/services/userScope');

const log = logger.createModuleLogger('STRATEGY_BOOTLOADER', {
    category: 'strategy',
    ui: true,
    uiLevels: ['info', 'warn', 'error']
});

const _metaRegistry = new Map();
const _startInFlight = new Map();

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
    const schemaError = result.metadata?.schemaError || null;
    const metadata = {
        symbols:          result.metadata?.symbols || (Array.isArray(result.instance.symbols) ? result.instance.symbols : []),
        timeframe:        result.metadata?.timeframe || result.instance.timeframe || '1m',
        lookback:         Number(result.instance.lookback || 0),
        max_data_history: Number(result.instance.max_data_history || 500),
        className:        result.metadata?.className || StrategyClass.name || id,
        compiledAt:       Date.now(),
        codeLength:       code.length,
        schemaError,
    };

    // This instance exists only to validate/inspect the compiled class. Do not
    // call destroy(): that invokes the user onStop hook and can produce false
    // runtime-completion logs or other user-visible side effects during compile.
    // The probe is local to this function and becomes collectible on return.

    return { ok: true, StrategyClass, schema, schemaError, metadata };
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

function _commitCompilationLifecycleState(id, target, meta) {
    const state = stateManager.getStatus(id);
    const executionStates = new Set(["ACTIVE", "PAUSED", "WARMING_UP", "STOPPING"]);
    const ownedRuntimes = typeof runtimeRegistry.findOwnedByStrategy === "function"
        ? runtimeRegistry.findOwnedByStrategy(id)
        : (typeof runtimeRegistry.forStrategy === "function" ? runtimeRegistry.forStrategy(id) : []);

    // Compilation updates authoring metadata; it must never demote or mark an
    // executing runtime as staged/error. Include pending reservations and
    // STOPPING entries because they still own the strategy identity.
    if (ownedRuntimes.length > 0 || executionStates.has(state)) {
        return false;
    }

    return stateManager.commit(id, target, meta);
}

async function _compileAndRegisterMeta(id, code, dbRow = {}, options = {}) {
    const updatedAt = dbRow.updated_at ? new Date(dbRow.updated_at).getTime() : Date.now();
    const compiledHash = _hashSource(code);

    // Cache rows written before schemaError existed cannot answer the schema
    // status contract (broken defineSchema() vs. no parameters). Callers that
    // need the distinction ask for a schema-state-aware entry and force a
    // recompile for those legacy rows only.
    const cacheHasSchemaState = dbRow.compiled_metadata
        && typeof dbRow.compiled_metadata === 'object'
        && Object.prototype.hasOwnProperty.call(dbRow.compiled_metadata, 'schemaError');
    const cacheUsable = options.requireSchemaState !== true || cacheHasSchemaState;

    const existing = _metaRegistry.get(id);
    if (
        existing &&
        existing.compiledHash === compiledHash &&
        existing.status === 'COMPILED' &&
        (!options.requireSchemaState || Object.prototype.hasOwnProperty.call(existing, 'schemaError'))
    ) {
        // The in-memory path skips compilation, not durability: callers that
        // ask for an awaited persist must still wait for the write.
        if (options.awaitPersist === true) {
            await _updateRuntimeStateInDb(id, {
                schema: existing.schema || {},
                compiledHash: existing.compiledHash,
                compiledMetadata: existing.metadata || {},
            });
        }
        return existing;
    }

    if (
        cacheUsable &&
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
            schemaError: (dbRow.compiled_metadata && dbRow.compiled_metadata.schemaError) || null,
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
        _commitCompilationLifecycleState(id, 'STAGED', { reason: 'compile_cache' });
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
            schemaError: null,
            status: 'ERROR',
            error: result.error,
            updatedAt,
            compiledAt: null,
            compiledHash,
            runtimeMode:   dbRow.runtime_mode  || 'PAPER',
            runtimeParams: dbRow.runtime_params || {},
            runtimeState:  dbRow.runtime_state  || 'STOPPED',
        });
        _commitCompilationLifecycleState(id, 'ERROR', { reason: result.error });
        return null;
    }

    const entry = {
        id,
        StrategyClass: result.StrategyClass,
        source: code,
        schema: result.schema,
        metadata: result.metadata,
        schemaError: result.schemaError || null,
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
    _commitCompilationLifecycleState(id, 'STAGED', { reason: 'compiled' });
    const persist = _updateRuntimeStateInDb(id, {
        schema: result.schema,
        compiledHash,
        compiledMetadata: result.metadata,
    });
    if (options.awaitPersist === true) {
        await persist;
    } else {
        persist.catch(err => log.warn(`[COMPILE] Failed to persist cache for ${id}: ${err.message}`));
    }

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
              RETURNING runtime_id, strategy_name`
        );
        const reconciled = rows || [];
        if (reconciled.length) {
            log.warn(
                `[RESTORE] Reconciled ${reconciled.length} orphaned desired-state row(s) ` +
                `(strategy no longer exists): ${reconciled.map(r => r.runtime_id).join(', ')}`
            );
        }
        return { reconciled: reconciled.length, runtimeIds: reconciled.map(r => r.runtime_id) };
    } catch (err) {
        // Never block restoration because reconciliation failed: the worst case
        // is the previous behaviour (a failed restore attempt per orphan).
        log.warn(`[RESTORE] Orphan reconciliation failed: ${err.message}`);
        return { reconciled: 0, runtimeIds: [], error: err.message };
    }
}

async function _restoreDesiredRuntimeStates() {
    if (!db.hasDbConfig()) return;
    if (_envFalse(process.env.COREX_RESTORE_ON_BOOT)) return;
    try {
        // Reconcile first: an orphaned ACTIVE row can never be restored, so it
        // must not reach the restore loop (and must not be retried every boot).
        await _reconcileOrphanedRuntimeStates();

        // strategy_runtimes holds one row per runtime that was actually
        // ACTIVE. Read optional provider fields through to_jsonb in the repository
        // so legacy databases without the additive columns can still restore
        // legacy runtimes; an explicitly selected provider is restored only with
        // its exact pinned settings version.
        const rows = await runtimeDesiredStateRepository.listActive();
        for (const row of rows || []) {
            const id = String(row?.strategy_name || '').trim();
            const symbol = String(row?.symbol || '').trim();
            if (!id || !symbol) continue;

            const dataConnectionId = row.data_connection_id || null;
            const dataConnectionSettingsVersion = row.data_connection_settings_version == null
                ? null
                : Number(row.data_connection_settings_version);
            const dataConnectionMode = row.data_connection_mode || (dataConnectionId ? "UNRESOLVED" : "LEGACY");

            // Rows that predate durable provider identity are marked UNRESOLVED
            // by migration 036. Never guess that they used the legacy global
            // provider: an incorrect feed is worse than requiring a manual restart.
            if (dataConnectionMode === "UNRESOLVED") {
                try {
                    const stopped = await runtimeDesiredStateRepository.markUnpinnedActiveStopped(
                        row.runtime_id,
                        dataConnectionMode
                    );
                    log.warn(
                        `[RESTORE] Skipping ${row.runtime_id}: data source identity predates durable connection pinning; ` +
                        `${stopped ? "marked STOPPED" : "row was already changed"}. Restart it manually with an account-owned data connection.`
                    );
                } catch (err) {
                    log.error(`[RESTORE] Could not reconcile unresolved row ${row.runtime_id}: ${err.message}`);
                }
                continue;
            }
            if (dataConnectionMode === "PINNED" &&
                (!dataConnectionId || !Number.isSafeInteger(dataConnectionSettingsVersion) || dataConnectionSettingsVersion < 1)) {
                log.error(`[RESTORE] Refusing ${row.runtime_id}: pinned data connection identity/version is incomplete.`);
                continue;
            }
            // The process-wide legacy provider is retired: it had no account-owned
            // credentials and silently produced cold-start runtimes. Legacy rows
            // must be re-pinned manually instead of restored against no provider.
            if (dataConnectionMode === "LEGACY") {
                try {
                    const stopped = await runtimeDesiredStateRepository.markUnpinnedActiveStopped(
                        row.runtime_id,
                        dataConnectionMode
                    );
                    log.warn(
                        `[RESTORE] Skipping ${row.runtime_id}: legacy global-provider mode is retired; ` +
                        `${stopped ? "marked STOPPED" : "row was already changed"}. Restart it manually with an account-owned data connection.`
                    );
                } catch (err) {
                    log.error(`[RESTORE] Could not reconcile legacy row ${row.runtime_id}: ${err.message}`);
                }
                continue;
            }
            if (dataConnectionMode !== "PINNED") {
                log.error(`[RESTORE] Refusing ${row.runtime_id}: unknown data connection mode '${dataConnectionMode}'.`);
                continue;
            }
            if (String(row.runtime_mode || "PAPER").toUpperCase() === "LIVE") {
                try {
                    await runtimeDesiredStateRepository.markStoppedMany([row.runtime_id]);
                } catch (err) {
                    log.error(`[RESTORE] Could not mark disabled LIVE runtime ${row.runtime_id} STOPPED: ${err.message}`);
                }
                log.warn(`[RESTORE] Skipping ${row.runtime_id}: LIVE execution is not enabled; row marked STOPPED pending explicit future re-enable.`);
                continue;
            }

            startStrategy(id, {
                userId: row.user_id,
                accountId: row.account_id || undefined,
                symbol,
                mode: row.runtime_mode,
                params: row.params || {},
                dataConnectionId: dataConnectionId || undefined,
                dataConnectionSettingsVersion: dataConnectionSettingsVersion || undefined,
                initialCash: String(row.risk_initial_allocation || 100000),
                riskSettingsSnapshot: {
                    schemaVersion: Number(row.risk_schema_version || 1),
                    settingsVersion: Number(row.risk_settings_version || 0),
                    maxDrawdownPct: Number(row.risk_max_drawdown_pct || 10),
                    provenance: "PERSISTED_RUNTIME_PIN"
                }
            }).catch(err => log.warn(`[RESTORE] Failed to start ${row.runtime_id}: ${err.message}`));
        }
    } catch (err) {
        log.warn(`[RESTORE] Failed: ${err.message}`);
    }
}

/**
 * Upsert a runtime's desired state into strategy_runtimes so a future
 * restart restores exactly this (strategy, symbol, mode) combo — not a
 * guess at the strategy's first declared symbol.
 */
async function _saveRuntimeDesiredState({
    runtimeId, strategyName, userId, accountId, symbol, mode, params,
    dataConnectionId = null, dataConnectionSettingsVersion = null,
    riskSettingsSnapshot = null, riskInitialAllocation = 100000
}) {
    await runtimeDesiredStateRepository.save({
        runtimeId, strategyName, userId, accountId, symbol, mode, params,
        dataConnectionId, dataConnectionSettingsVersion, riskSettingsSnapshot, riskInitialAllocation
    });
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
        log.error(`[PERSIST:${id}] update failed: ${err.message}`);
        throw err;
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
    const engineStatus = String(_engine?.status || '').toUpperCase();
    if (engineStatus === "STOPPING" || engineStatus === "IDLE") {
        return { ok: false, reason: "ENGINE_NOT_RUNNING" };
    }
    // This lower-level function is also called by boot recovery; enforce the
    // LIVE gate here, not only in the HTTP controller or Socket_X executor.
    if (String(options.mode || "").toUpperCase() === "LIVE") {
        return { ok: false, reason: "LIVE_EXECUTION_NOT_READY" };
    }

    const userId = options.userId || parseScopedId(id).userId || 'system';

    _startInFlight.set(id, (_startInFlight.get(id) || 0) + 1);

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
        const accountId = String(options.accountId || '').trim();
        if (mode === "LIVE") {
            return { ok: false, reason: "LIVE_EXECUTION_NOT_READY" };
        }

        // Execution runtimes must be bound to a real, active account owned by
        // the authenticated user. Never substitute userId for accountId.
        if (mode === 'PAPER' || mode === 'LIVE') {
            if (!accountId) return { ok: false, reason: 'TRADING_ACCOUNT_REQUIRED' };
            if (!userId || userId === 'system') return { ok: false, reason: 'AUTHENTICATED_USER_REQUIRED' };
            const { rows: accountRows } = await db.query(
                `SELECT account_id FROM trading_accounts
                 WHERE account_id = $1 AND user_id = $2 AND status = 'active'
                 LIMIT 1`,
                [accountId, userId]
            );
            if (!accountRows?.length) return { ok: false, reason: 'TRADING_ACCOUNT_NOT_FOUND_OR_NOT_OWNED' };
        }

        // ── Symbol selection (TradingView model) ───────────────────────────
        // A strategy declares the *universe* of symbols it knows how to trade
        // (its `symbols` array). Starting a runtime is choosing which one
        // chart it runs on for this instance — same script, one symbol,
        // exactly like applying an indicator/strategy to a specific chart.
        //
        // Symbols are canonicalised on both sides before comparison, so a
        // strategy declaring "BTC/USD" can be bound to a request for "BTCUSD".
        //
        // Two binding modes:
        //   - Declared universe (symbols in script): strictly bound to declared
        //     symbols only. An outside-universe request is rejected — never a
        //     silent fallback.
        //   - Dynamic registration (no symbols in script): the requested symbol
        //     is resolved through the global symbol registry (base/quote or
        //     canonical spelling). This allows starting a strategy without a
        //     script-declared symbol by registering one at start time.
        const declaredSymbols = (meta.metadata?.symbols || []).map(s => String(s).toUpperCase());
        const hasDeclaredUniverse = declaredSymbols.length > 0;

        const binding = bindSymbol(declaredSymbols, options.symbol, {
            allowOutsideUniverse: !hasDeclaredUniverse,
            base: options.base,
            quote: options.quote
        });
        const symbol = binding.canonical;
        // Runtime identity keeps the declared spelling, so existing ids like
        // `<id>::BTC/USD::PAPER` are reproduced exactly.
        const runtimeId = runtimeIdFor(id, binding.identitySymbol, mode, accountId || null);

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
        // universe), but each *runtime* trades only the one bound above —
        // this.symbols[0], the dataManager and env must agree with that, not
        // with whatever the source code's super({symbols:[...]}) listed.
        rescopeStrategy(instance, binding, { mode, runtimeId });

        // ── Parameters: defaults < saved runtime_params < start overrides ─────
        // One resolver shared with backtest. Unknown/invalid overrides are
        // rejected; stale saved keys are dropped with a warning.
        const resolution = resolveParams(meta.schema, meta.runtimeParams, options.params);
        if (resolution.errors.length) {
            throw new ParamResolutionError(resolution.errors);
        }
        for (const warning of resolution.warnings) {
            log.warn(`[PARAMS:${id}] ${warning.message}`);
        }
        const mergedParams = resolution.params;
        instance.params = mergedParams;
        if (typeof instance.updateParams === 'function') {
            instance.updateParams(mergedParams);
        }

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
            profile: { runtimeId, strategyName: id, mode, symbol, instrument: binding, userId, accountId: accountId || null, dataConnectionId: options.dataConnectionId || null, dataConnectionSettingsVersion: options.dataConnectionSettingsVersion || null, riskSettingsSnapshot: options.riskSettingsSnapshot || null, initialCash: options.initialCash || 100000, connectorType: options.connectorType || 'metaapi', params: mergedParams }
        });

        // Persist before reporting success. A failed write must not leave a
        // phantom ACTIVE runtime that disappears after restart.
        try {
            const runtimeEntry = runtimeRegistry.get(runtimeId);
            const pinnedDataConnectionId = runtimeEntry?.dataConnectionSnapshot?.connectionId || null;
            const pinnedDataConnectionSettingsVersion = runtimeEntry?.dataConnectionSnapshot?.settingsVersion ?? null;
            await _saveRuntimeDesiredState({
                runtimeId, strategyName: id, userId, accountId: accountId || null,
                symbol, mode, params: mergedParams,
                dataConnectionId: pinnedDataConnectionId,
                dataConnectionSettingsVersion: pinnedDataConnectionSettingsVersion,
                riskSettingsSnapshot: runtimeEntry?.riskSettingsSnapshot || null,
                riskInitialAllocation: runtimeEntry?.riskInitialAllocation || 100000
            });
            await _updateRuntimeStateInDb(id, { runtimeMode: mode, runtimeState: 'RUNNING' });
        } catch (persistError) {
            log.error(`[PERSIST:${runtimeId}] Runtime state persistence failed: ${persistError.message}`);
            await lifecycle.terminate(runtimeId).catch((stopError) => {
                log.error(`[PERSIST:${runtimeId}] Runtime rollback failed: ${stopError.message}`);
            });
            return { ok: false, reason: 'RUNTIME_PERSISTENCE_FAILED' };
        }
        // The strategy-level ledger reflects the entity, while RuntimeLifecycle
        // owns the runtime-level ledger. A stopped strategy must pass through
        // STAGED before ACTIVE; STOPPED -> ACTIVE is intentionally illegal.
        if (["STOPPED", "OFFLINE", "ERROR", "DISABLED"].includes(stateManager.getStatus(id))) {
            stateManager.commit(id, 'STAGED', { runtimeId, reason: 'start_requested' });
        }
        stateManager.commit(id, 'ACTIVE', { runtimeId, reason: 'started' });

        return { ok: true, runtimeId, mode, symbol, params: mergedParams, dataConnectionId: options.dataConnectionId || null };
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
        const remaining = Math.max(0, (_startInFlight.get(id) || 1) - 1);
        if (remaining === 0) _startInFlight.delete(id);
        else _startInFlight.set(id, remaining);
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
    return (_startInFlight.get(String(id || '').trim()) || 0) > 0;
}

async function stopStrategy(id, options = {}) {
    const userId = options.userId || parseScopedId(id).userId || 'system';
    // The frontend may send either the scoped id (userId::strategyName) or the
    // public/unscoped id (strategyName). Match both so Stop works regardless.
    const unscoped = id.includes('::') ? id.split('::').slice(1).join('::') : id;

    const requestedRuntimeId = options.runtimeId == null
        ? null
        : String(options.runtimeId).trim();
    let targets = [];
    if (options.runtimeId) {
        // An explicit runtimeId is a selector, never an ownership credential.
        // Resolve it through the authoritative registry and require both the
        // authenticated owner and the requested strategy to match before stop.
        const registered = runtimeRegistry.registeredEntries()
            .find((entry) => entry.runtimeId === requestedRuntimeId);
        const reservation = runtimeRegistry.getReservation(requestedRuntimeId);
        const target = registered || reservation;
        const targetStrategy = String(target?.strategyName || '');
        const targetUserId = String(target?.userId || '');
        if (!target) {
            // A stop can race after recovery has already removed the runtime.
            // Accept the request marker only when the runtime identity itself is
            // scoped to this user and strategy; an arbitrary ID is not authority.
            if (options.internal !== true && requestedRuntimeId.startsWith(`${userId}::${unscoped}::`)) {
                noteStopRequest(requestedRuntimeId);
                return (await runtimeDesiredStateRepository.markStoppedManyForUser(
                    [requestedRuntimeId],
                    userId
                )) > 0;
            }
            return false;
        }
        if (targetUserId !== userId || (targetStrategy !== id && targetStrategy !== unscoped)) {
            return false;
        }
        targets = [requestedRuntimeId];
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

    if (!targets.length) {
        // A user stop can arrive after recovery's internal stop removed the
        // runtime but before recovery attempts to restart it. Preserve that
        // intent even though there are no live resources left to terminate.
        if (requestedRuntimeId && options.internal !== true) noteStopRequest(requestedRuntimeId);
        return false;
    }

    // Stop-origin evidence: a stop log must say WHO asked and WHY. User stops
    // (internal !== true) are distinct from engine recovery/internal stops.
    log.info(
        `[STOP] strategy=${id} user=${userId} source=${options.internal === true ? "engine_internal" : "explicit"} ` +
        `runtimes=${targets.join(",")}`
    );

    // Record the request before terminating: a stop that lands while the engine's
    // recovery loop is awaiting this call must still be observable to it.
    if (options.internal !== true) {
        for (const runtimeId of targets) noteStopRequest(runtimeId);
    }

    // Persist the stop intent before releasing runtime resources. If this write
    // fails, leave the runtime intact and report failure instead of allowing an
    // apparently successful stop to be restored as ACTIVE on the next boot.
    try {
        await runtimeDesiredStateRepository.markStoppedMany(targets);
    } catch (err) {
        log.error(`[STOP] Could not persist STOPPED for ${targets.join(",")}: ${err.message}`);
        throw err;
    }

    const lc = new RuntimeLifecycle();
    let anyOk = false;
    let cleanupFailed = false;
    for (const runtimeId of targets) {
        const ok = await lc.terminate(runtimeId);
        if (ok) {
            anyOk = true;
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
 * Schema state for one strategy, compiled on demand (existing cache is
 * reused by _compileAndRegisterMeta) and persisted before returning.
 *
 * Returns null when the strategy row does not exist. "COMPILE_ERROR" covers
 * both a failed compile and a successful compile whose defineSchema() threw:
 * an empty schema from a broken defineSchema() must never be shown as
 * "this strategy has no parameters".
 */
async function getSchemaState(id) {
    const { rows } = await db.query(
        `SELECT name, script_body, updated_at, runtime_mode, runtime_params, runtime_state,
                schema, compiled_hash, compiled_metadata
         FROM strategies
         WHERE name = $1 LIMIT 1`,
        [id]
    );
    const dbRow = rows?.[0];
    if (!dbRow) return null;

    const meta = await _compileAndRegisterMeta(id, dbRow.script_body, dbRow, {
        awaitPersist: true,
        requireSchemaState: true
    });

    if (!meta) {
        const failed = _metaRegistry.get(id);
        return {
            status: 'COMPILE_ERROR',
            schema: {},
            error: failed?.error || 'Strategy failed to compile'
        };
    }

    const schema = (meta.schema && typeof meta.schema === 'object' && !Array.isArray(meta.schema))
        ? meta.schema
        : {};

    if (meta.schemaError) {
        return { status: 'COMPILE_ERROR', schema, error: meta.schemaError };
    }

    return {
        status: Object.keys(schema).length ? 'OK' : 'NO_PARAMS',
        schema
    };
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

/**
 * Dry-run validation of strategy source without touching the database.
 *
 * Uses the authoritative compiler (the same class-extraction pass boot and
 * start use) so the diagnostics shown by the console are the engine's real
 * verdict, not a second implementation. Nothing is persisted and the metadata
 * registry is not mutated: this is a pure check of the supplied source.
 *
 * The compiler deliberately leaves its probe instance collectible without
 * calling destroy(), because destroy() would invoke the user's onStop() hook
 * during a compile. That behaviour is preserved here.
 *
 * @param {string} code
 * @param {string} id strategy id used for module filename / error locations
 * @returns {Promise<{ ok: boolean, error?: string, message?: string, schema?: object, symbols?: string[], metadata?: object }>}
 */
async function validateSource(code, id) {
    if (typeof code !== 'string' || !code.trim()) {
        return { ok: false, error: 'EMPTY_SOURCE', message: 'Strategy source is empty.' };
    }

    const sourceId = String(id || 'validation').trim() || 'validation';

    if (!validateStrategyCode(code)) {
        return {
            ok: false,
            error: 'SECURITY_VALIDATION_FAILED',
            message: 'Security validation failed: code contains forbidden patterns.'
        };
    }

    const compiler = _compiler || (_compiler = _makeCompiler());
    const result = await compiler.compile(code, sourceId);

    if (!result.success) {
        return {
            ok: false,
            error: 'COMPILE_FAILED',
            message: result.error || 'Strategy failed to compile.',
            stack: result.metadata && result.metadata.exception ? result.metadata.exception : null
        };
    }

    const metadata = result.metadata || {};
    return {
        ok: true,
        schema: metadata.schema || {},
        schemaError: metadata.schemaError || null,
        symbols: metadata.symbols || [],
        metadata: {
            className: metadata.className || null,
            methods: metadata.methods || [],
            timeframe: metadata.timeframe || null,
            symbols: metadata.symbols || [],
            schemaError: metadata.schemaError || null,
            compiledAt: metadata.compiledAt || Date.now(),
            compileTimeMs: metadata.compileTimeMs ?? null
        }
    };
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

    // Strategy subclasses that declare only defineSchema() have no static
    // params, so their constructor leaves instance.schema empty. Carry the
    // compiled schema over so backtest resolves params against the same
    // schema live start uses.
    const instance = result.instance;
    const compiledSchema = result.metadata?.schema;
    if (
        compiledSchema &&
        typeof compiledSchema === "object" &&
        !Array.isArray(compiledSchema) &&
        Object.keys(compiledSchema).length > 0 &&
        (!instance.schema ||
            typeof instance.schema !== "object" ||
            Object.keys(instance.schema).length === 0)
    ) {
        instance.schema = compiledSchema;
    }

    return instance;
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
    getSchemaState,
    invalidateMeta,
    listStrategies,
    getActiveSymbols,
    getBootStats,
    getActiveInstance,
    getRuntimesForStrategy,
    saveParams,
    instantiateFromSource,
    validateSource,
};