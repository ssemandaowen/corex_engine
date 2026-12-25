"use strict";

/**
 * CoreX Runtime Lifecycle
 *
 * Owns the boot and terminate phases of a strategy runtime.
 *
 * boot()      - receives a pre-instantiated strategy instance from strategyLoader.startStrategy()
 *               creates the broker, registers in RuntimeRegistry
 *
 * terminate() - destroys instance + broker, removes from RuntimeRegistry, emits stop event
 *
 * The bootloader is responsible for creating instances.
 * RuntimeLifecycle is responsible for connecting them to brokers and managing their lifespan.
 */

const runtimeRegistry    = require("./RuntimeRegistry");
const { RuntimeBrokerFactory } = require("corex-broker-contract");
const { MarketFeed: marketFeed } = require("@data");
const { providerPluginRegistry } = require("@data");
const ConnectionRuntimeResolver = require("../../services/connectionRuntimeResolver");
const tradingAccountSettingsService = require("../../services/tradingAccountSettingsService");
const accountingExecutionService = require("../../services/accountingExecutionService");
const { resolveFundedCapital } = require("corex-accounting");
const stateManager       = require("@utils/stateController");
const { bus, EVENTS }    = require("@events/bus");
const logger             = require("@utils/logger");

const log = logger.createModuleLogger("LIFECYCLE");

const NETWORK_ERROR_CODES = new Set([
    "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
    "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ERR_NETWORK"
]);

function classifyWarmupFailure(error) {
    const code = String(error?.code || error?.cause?.code || "").toUpperCase();
    const status = Number(error?.response?.status || error?.status || 0);
    if (NETWORK_ERROR_CODES.has(code)) {
        return { category: "NETWORK_UNAVAILABLE", code, host: error?.hostname || error?.cause?.hostname || "" };
    }
    if (status > 0 || code === "DATA_UNAVAILABLE") {
        return { category: "PROVIDER_API_ERROR", code: code || "HTTP_ERROR", status };
    }
    if (code.startsWith("PROVIDER_")) {
        return { category: "PROVIDER_CONFIGURATION_ERROR", code };
    }
    return { category: "PROVIDER_REQUEST_ERROR", code: code || "UNKNOWN" };
}

/**
 * In-flight terminations, keyed by runtimeId. Lifecycle operations on one
 * identity are serialized through this map; nothing here is a lock file, a
 * database lock or a delay.
 */
const _terminations = new Map();

class RuntimeLifecycle {
    constructor({ connectionResolver, pluginRegistry } = {}) {
        this.connectionResolver = connectionResolver || new ConnectionRuntimeResolver();
        this.pluginRegistry = pluginRegistry || providerPluginRegistry;
    }

    /**
     * Boot a runtime workspace.
     *
     * Creation is one controlled operation: the identity is reserved first, the
     * broker is initialized while the reservation blocks competitors, and the
     * runtime is registered only after initialization succeeded. Any failure
     * releases the reservation and destroys the partially built broker, so a
     * failed boot leaves no phantom runtime and does not block a later retry.
     *
     * @param {object} config
     * @param {string} config.runtimeId        - Composite ID including account suffix for PAPER/LIVE
     * @param {object} config.strategyInstance - Pre-instantiated BaseStrategy subclass
     * @param {object} config.profile          - Runtime profile (mode, symbol, userId, etc.)
     */
    async boot({ runtimeId, strategyInstance, profile }) {
        if (!runtimeId)        throw new Error("[RuntimeLifecycle] runtimeId is required");
        if (!strategyInstance) throw new Error("[RuntimeLifecycle] strategyInstance is required");
        if (!profile)          throw new Error("[RuntimeLifecycle] profile is required");

        const mode = String(profile.mode || "PAPER").toUpperCase();
        const accountId = String(profile.accountId || "").trim() || null;
        if ((mode === "PAPER" || mode === "LIVE") && !accountId) {
            throw new Error("[RuntimeLifecycle] accountId is required for PAPER/LIVE runtimes");
        }
        const symbol = profile.symbol;

        // ── Claim ownership before any asynchronous work ──────────────────────
        // Rejects duplicate creation of this strategy/account/symbol/mode identity
        // while allowing other strategies to share the same account and symbol.
        const token = runtimeRegistry.reserve({
            runtimeId,
            userId:       profile.userId,
            accountId,
            strategyName: profile.strategyName,
            symbol,
            mode,
            owner:        "RuntimeLifecycle.boot",
            dataConnectionId: profile.dataConnectionId || null,
            dataConnectionSettingsVersion: profile.dataConnectionSettingsVersion ?? null,
            executionConnectionId: profile.executionConnectionId || null,
            executionSettingsVersion: profile.executionSettingsVersion ?? null,
        });

        let broker = null;
        let dataProvider = null;
        let dataConnectionSnapshot = null;
        let riskSettingsSnapshot = null;
        let registered = false;
        const bootAbortController = new AbortController();
        const reservation = runtimeRegistry.getReservation(runtimeId);
        if (reservation && reservation.token === token) {
            reservation.bootAbortController = bootAbortController;
        }

        const bootContext = {
            runtimeId,
            userId: profile.userId || null,
            accountId,
            mode,
            strategyName: profile.strategyName || null,
            symbol: profile.symbol || null,
        };
        log.info("Booting runtime", bootContext);

        try {
            if (mode === "PAPER" && (!String(profile.dataConnectionId || "").trim()
                || !Number.isInteger(Number(profile.dataConnectionSettingsVersion))
                || Number(profile.dataConnectionSettingsVersion) <= 0)) {
                const error = new Error("DATA_CONNECTION_REQUIRED");
                error.code = "DATA_CONNECTION_REQUIRED";
                throw error;
            }
            riskSettingsSnapshot = profile.riskSettingsSnapshot
                ? { ...profile.riskSettingsSnapshot }
                : await tradingAccountSettingsService.getEffectiveForRuntime(accountId);
            const maxDrawdownPct = Number(riskSettingsSnapshot?.maxDrawdownPct);
            if (!Number.isFinite(maxDrawdownPct) || maxDrawdownPct <= 0 || maxDrawdownPct > 100) {
                throw new Error("ACCOUNT_RISK_SETTINGS_INVALID");
            }

            // PAPER starts and recovery share this gate. The cash-funded balance,
            // not mark-to-market equity or a caller-supplied default, establishes
            // the initial allocation. Valuation and order-margin checks remain separate.
            let initialCash = profile.initialCash ?? null;
            if (mode === "PAPER") {
                const accountSnapshot = await accountingExecutionService.getAccountSnapshot({
                    userId: profile.userId,
                    tradingAccountId: accountId,
                    mode: "PAPER",
                    leverage: "1",
                });
                if (!accountSnapshot) {
                    const error = new Error("PAPER_ACCOUNT_SNAPSHOT_UNAVAILABLE");
                    error.code = "PAPER_ACCOUNT_SNAPSHOT_UNAVAILABLE";
                    throw error;
                }
                if (profile.isRecovery === true) {
                    initialCash = resolveFundedCapital({ fundedCapital: profile.initialCash });
                    if (initialCash === null) {
                        const error = new Error("PAPER_RECOVERY_ALLOCATION_INVALID");
                        error.code = "PAPER_RECOVERY_ALLOCATION_INVALID";
                        throw error;
                    }
                } else {
                    initialCash = resolveFundedCapital(accountSnapshot);
                    if (initialCash === null) {
                        const error = new Error("PAPER_ACCOUNT_NOT_FUNDED");
                        error.code = "PAPER_ACCOUNT_NOT_FUNDED";
                        throw error;
                    }
                }
            }

            // PAPER requires the exact account-owned market-data connection and
            // immutable settings version above. Never fall back to another
            // connection of the same provider.
            if (profile.dataConnectionId) {
                if (!accountId) throw new Error("DATA_CONNECTION_ACCOUNT_REQUIRED");
                const resolved = await this.connectionResolver.resolve({
                    accountId,
                    connectionId: profile.dataConnectionId,
                    purpose: "data",
                    expectedSettingsVersion: profile.dataConnectionSettingsVersion
                });
                dataConnectionSnapshot = resolved.snapshot;
                const descriptor = this.pluginRegistry.getDescriptor(resolved.snapshot.connectorType);
                if (!descriptor) throw new Error("DATA_PROVIDER_PLUGIN_UNAVAILABLE");
                if (!descriptor.capabilities?.realtime?.supported) {
                    throw new Error("DATA_PROVIDER_REALTIME_UNSUPPORTED");
                }
                dataProvider = await this.pluginRegistry.create(resolved.snapshot.connectorType, {
                    ...resolved.snapshot.config,
                    ...resolved.credentials,
                    sourceId: runtimeId
                });
            }

            // Account-owned execution configuration is resolved separately from
            // market-data credentials. The broker continues to receive no data
            // provider secrets or process-wide provider configuration.
            const brokerConfig = {
                baseCurrency: profile.accountCurrency || profile.baseCurrency || "USD",
                reportingCurrency: profile.reportingCurrency || profile.accountCurrency || profile.baseCurrency || "USD",
                accountingInstrument: profile.accountingInstrument || profile.instrumentMetadata || null,
                commissionCurrency: profile.commissionCurrency || null,
                maxDrawdownPct: riskSettingsSnapshot?.maxDrawdownPct,
                connectionId: profile.executionConnectionId || profile.connectionId || null,
                settingsVersion: profile.executionSettingsVersion ?? null,
            };

            // ── Create broker ────────────────────────────────────────────────
            broker = RuntimeBrokerFactory.createBroker(profile.mode, {
                runtimeId:     profile.runtimeId || runtimeId,
                symbol:        profile.symbol,
                userId:        profile.userId,
                accountId,
                initialCash,
                connectorType: profile.connectorType,
                accountingStateProvider: mode === "PAPER" ? accountingExecutionService : undefined,
                onExecutionFill: mode === "PAPER" ? accountingExecutionService.handleFill : undefined,
                brokerConfig,
            });

            // ── Initialize broker (sets up metrics accumulator, marks ready) ──
            await broker.initialize({
                runtimeId:   profile.runtimeId || runtimeId,
                mode:        profile.mode,
                symbol:      profile.symbol,
                accountId,
                initialCash
            });

            // ── Live mode: reconcile positions from broker history ────────────
            if (profile.mode.toUpperCase() === "LIVE" && broker.connector?.fetchTransactionalHistory) {
                try {
                    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
                    const history = await broker.connector.fetchTransactionalHistory(since);
                    await broker.reconcilePositionsFromHistory(history);
                } catch (e) {
                    log.warn(`[BOOT:${runtimeId}] Position reconciliation failed: ${e.message}`);
                }
            }

            // ── A terminate() during initialization abandons this boot ─────────
            if (runtimeRegistry.isAbortRequested(token)) {
                throw abortError(runtimeId);
            }

            // ── Register workspace (atomic: reservation → live entry) ─────────
            // The entry is stamped with this boot's token; every later step that
            // removes it must present that token.
            runtimeRegistry.commitReservation(token, {
                instance:     strategyInstance,
                broker,
                symbol:       profile.symbol,
                mode:         profile.mode.toUpperCase(),
                userId:       profile.userId,
                accountId,
                strategyName: profile.strategyName,
                actualState:  "ACTIVE",
                params:       profile.params || {},
                startedAt:    Date.now(),
                riskSettingsSnapshot,
                riskInitialAllocation: String(initialCash ?? broker.initialCash ?? "0"),
                dataConnectionId: dataConnectionSnapshot?.connectionId || null,
                dataConnectionSnapshot,
                executionConnectionId: profile.executionConnectionId || null,
                executionSettingsVersion: profile.executionSettingsVersion ?? null,
                dataProviderSourceId: dataProvider ? runtimeId : null,
                dataProvider,
                bootAbortController,
            });
            registered = true;

            // ── Wire read-only runtime context into the strategy instance ────
            // The broker and execution-capable driver remain host-owned. Strategy
            // code receives only a minimal account snapshot and position snapshot.
            // Attach after registry commit so the host has a complete runtime entry.
            if (typeof strategyInstance._attachRuntime === "function") {
                strategyInstance._attachRuntime({
                    accountSnapshot: typeof broker.getStrategyAccountSnapshot === "function"
                        ? broker.getStrategyAccountSnapshot()
                        : null,
                    positionSnapshot: typeof broker.getPositionSnapshot === "function"
                        ? broker.getPositionSnapshot()
                        : null,
                    mode: profile.mode,
                    runtimeId,
                    symbol: profile.symbol,
                    instrument: profile.instrument,
                });
            }

            // ── Wire persistent state flush callback ──────────────────────────
            if (strategyInstance.state && typeof strategyInstance.state.setFlushCallback === "function") {
                strategyInstance.state.setFlushCallback(async (id, data) => {
                    try {
                        const db = require("@core/services/postgres");
                        if (!db.hasDbConfig()) return;
                        await db.query(
                            `UPDATE strategies SET runtime_state_data = $1, updated_at = NOW() WHERE name = $2`,
                            [JSON.stringify(data), profile.strategyName]
                        );
                    } catch (_) { /* non-fatal */ }
                });
            }

            // ── Warmup + live feed subscription (PAPER/LIVE only) ──────────────
            // BACKTEST runtimes are driven entirely by the backtest worker
            // (historical data already loaded by the job) — no live feed needed.
            let coldStart = false;
            if (mode === "PAPER" || mode === "LIVE") {
                try {
                    stateManager.commit(runtimeId, "WARMING_UP", { reason: "lifecycle_boot_warmup" });
                } catch (e) {
                    log.warn(`[BOOT:${runtimeId}] stateManager.commit(WARMING_UP) failed: ${e.message}`);
                }

                coldStart = !(await this._warmup(
                    strategyInstance,
                    profile,
                    dataProvider,
                    bootAbortController.signal,
                    dataConnectionSnapshot
                ));
                if (coldStart && !bootAbortController.signal.aborted) {
                    log.warn(`[BOOT:${runtimeId}] Warmup incomplete — entering DEGRADED state (awaiting live ticks).`);
                    try {
                        stateManager.commit(runtimeId, "DEGRADED", { reason: "Warmup incomplete: requested or ready history not available" });
                    } catch (e) {
                        log.warn(`[BOOT:${runtimeId}] stateManager.commit(DEGRADED) failed: ${e.message}`);
                    }
                }

                // ── Ownership re-check after the last long await ───────────────
                // A terminate() during warmup stops this boot: the entry must not
                // be subscribed, activated or announced, and the identity must go
                // back to the terminator. Same abort code as the pre-commit check.
                this._assertOwnership(runtimeId, token);

                if (!dataProvider) {
                    throw new Error("DATA_PROVIDER_REQUIRED: runtime cannot activate without its account-owned market-data provider.");
                }
                await marketFeed.subscribe(runtimeId, profile.symbol, {
                    provider: dataProvider,
                    sourceId: runtimeId
                });
            }

            // ── Ownership re-check before activation ───────────────────────────
            // Nothing is committed ACTIVE or emitted for an identity this boot no
            // longer owns (e.g. terminated while the last awaits were running).
            this._assertOwnership(runtimeId, token);

            // ── State tracking ───────────────────────────────────────────────
            try {
                stateManager.commit(runtimeId, coldStart ? "DEGRADED" : "ACTIVE", {
                    reason: coldStart ? "Warmup incomplete: awaiting sufficient live market data" : "lifecycle_boot"
                });
            } catch (e) {
                log.warn(`[BOOT:${runtimeId}] stateManager.commit failed: ${e.message}`);
            }

            bus.emit(EVENTS.SYSTEM.STRATEGY_START, {
                runtimeId,
                strategyId: profile.strategyName || runtimeId,
                mode:       profile.mode,
                symbol:     profile.symbol,
            }, { userId: profile.userId, accountId, runtimeId, ts: Date.now() });

            log.info("Runtime booted", { ...bootContext, outcome: "ACTIVE" });
            return true;

        } catch (error) {
            if (!bootAbortController.signal.aborted) bootAbortController.abort(error);
            log.error("Runtime boot failed", {
                ...bootContext,
                outcome: "FAILED",
                reasonCode: String(error.code || error.message || "RUNTIME_BOOT_FAILED").slice(0, 100),
            });
            try {
                if (profile.userId) {
                    bus.emit(EVENTS.RUNTIME.FAILED, {
                        runtimeId,
                        strategyId: profile.strategyName || runtimeId,
                        mode,
                        symbol,
                        errorCode: String(error.code || "RUNTIME_BOOT_FAILED").slice(0, 80),
                    }, {
                        userId: profile.userId,
                        accountId,
                        runtimeId,
                        ts: Date.now(),
                    });
                }
            } catch (eventError) {
                log.warn(`[BOOT:${runtimeId}] Failed to publish runtime failure event: ${eventError.message}`);
            }
            await this._rollbackBoot({ runtimeId, token, broker, strategyInstance, dataProvider, profile, registered });
            throw error;
        }
    }

    /**
     * Fail the boot when this boot no longer owns the identity.
     *
     * Used after every long asynchronous step that is followed by a registry or
     * event mutation, so a terminate() landing mid-boot can never be followed by a
     * subscribe/activate/announce for an identity that belongs to someone else.
     *
     * @throws Error with code RUNTIME_ABORTED
     */
    _assertOwnership(runtimeId, token) {
        const entry = runtimeRegistry.get(runtimeId);
        const owned = Boolean(entry) && runtimeRegistry.isOwnedBy(runtimeId, token);
        if (!owned || entry.actualState === "STOPPING" || entry.bootAbortController?.signal.aborted) {
            throw abortError(runtimeId);
        }
    }

    /**
     * Undo a boot that did not reach the "registered and running" state.
     *
     * Cleanup is a success/failure operation, not a best-effort sequence:
     *
     *   - the entry (or the reservation, when the boot never committed) is moved to
     *     STOPPING and stripped of whatever has been destroyed so far;
     *   - completed steps are recorded (`cleanupDone`) so a retry never repeats a
     *     successful destroy;
     *   - the cleanup runs under `holder.cleanupPromise`, so a concurrent
     *     `terminate()` joins this cleanup instead of starting a second one;
     *   - on any failure the collaborators that could not be destroyed stay on the
     *     holder, ownership is retained, and nothing is released or removed, so
     *     `terminate(runtimeId)` can finish the job later;
     *   - ownership is fenced by the boot's token: a boot that lost its claim can
     *     neither delete nor release another owner's state. Once it has committed,
     *     destruction belongs to the registry's remover — the boot destroys nothing
     *     further. Only a boot that never committed (nothing was ever handed to the
     *     registry) destroys the objects it created itself.
     */
    async _rollbackBoot({ runtimeId, token, broker, strategyInstance, dataProvider, profile, registered }) {
        const entry = runtimeRegistry.get(runtimeId);
        const ownsEntry = Boolean(entry) && runtimeRegistry.isOwnedBy(runtimeId, token);

        // Committed and no longer owned: the entry, the broker and the instance
        // belong to whoever removed/owns them. Nothing is destroyed or released here.
        if (registered && !ownsEntry) {
            log.error(
                `[ROLLBACK:${runtimeId}] Registry entry is no longer owned by this boot — ` +
                "leaving the entry, broker and instance to its owner (nothing destroyed)"
            );
            return { failures: [], finalized: false, skipped: true };
        }

        if (ownsEntry) {
            runtimeRegistry.transition(
                runtimeId,
                ["ACTIVE", "PAUSED", "WARMING_UP", "STOPPING"],
                "STOPPING"
            );
        }

        // Before commit the reservation is the only place to park a failed cleanup.
        const reservation = ownsEntry ? null : runtimeRegistry.getReservation(runtimeId);
        if (!ownsEntry && reservation && reservation.token !== token) {
            // Another boot owns the claim; its cleanup path owns the resources.
            log.error(`[ROLLBACK:${runtimeId}] Reservation is owned by another boot — nothing released`);
            return { failures: [], finalized: false, skipped: true };
        }

        const holder = ownsEntry ? entry : reservation;
        if (!holder) {
            // Never committed and no claim left: nothing was handed to the registry,
            // so this boot still owns the objects it created.
            log.warn(`[ROLLBACK:${runtimeId}] No entry or reservation to clean up`);
            await this._destroyOrphaned({ runtimeId, broker, strategyInstance, dataProvider, profile });
            return { failures: [], finalized: false, skipped: true };
        }

        // A terminate() may already be cleaning this holder up. Captured before the
        // operation is published so both sides work on the same promise.
        const inflightCleanup = holder.cleanupPromise || null;

        // The whole rollback (cleanup + finalization) is published on the holder, so
        // a concurrent terminate() joins this operation instead of starting a second
        // cleanup or racing the removal.
        const operation = (async () => {
            let failures = [];

            if (inflightCleanup) {
                // Join the in-flight cleanup: it already destroyed what it could, so
                // re-running the steps would destroy the same collaborators twice.
                const joined = await inflightCleanup;
                failures = (joined && joined.failures) || [];
            } else {
                failures = await this._runCleanup({
                    runtimeId,
                    holder,
                    entry: ownsEntry ? entry : null,
                    broker,
                    strategyInstance,
                    dataProvider,
                    profile,
                    reason: "ROLLBACK",
                });
            }

            // The holder may already have been finalized by the joined caller.
            const holderAlive = ownsEntry ? runtimeRegistry.has(runtimeId) : runtimeRegistry.isReserved(runtimeId);
            if (!holderAlive) {
                log.warn(`[ROLLBACK:${runtimeId}] Holder already cleaned up by a concurrent termination`);
                return { failures: [], finalized: true, joined: Boolean(inflightCleanup) };
            }

            if (failures.length > 0) {
                // Park the still-live collaborators on the holder so a later
                // terminate() can retry without needing this boot's stack.
                if (!ownsEntry && reservation) {
                    reservation.pendingBroker = broker || null;
                    reservation.pendingInstance = strategyInstance || null;
                    reservation.pendingProfile = profile || null;
                    reservation.pendingDataProvider = dataProvider || null;
                }
                log.error(
                    `[ROLLBACK:${runtimeId}] Cleanup incomplete — ownership retained: ${failures.join("; ")}`
                );
                return { failures, finalized: false, joined: Boolean(inflightCleanup) };
            }

            // All required cleanup succeeded: remove our own entry (fenced) and release.
            const removed = ownsEntry ? runtimeRegistry.delete(runtimeId, { token }) : false;
            const released = runtimeRegistry.releaseReservation(token);

            log.warn(
                `[ROLLBACK:${runtimeId}] Boot rolled back — ` +
                `entry removed: ${removed}, claim released: ${released}`
            );
            return { failures: [], finalized: true, removed, released, joined: Boolean(inflightCleanup) };
        })();

        const outcome = await this._publishHolderOperation(holder, operation);
        return this._rollbackSucceeded(outcome);
    }

    /**
     * Publish one holder operation (cleanup + finalization) so concurrent lifecycle
     * calls join it, and clear the reference when it settles.
     *
     * Every holder operation resolves to the same shape:
     * `{ failures: string[], finalized: boolean, joined?: boolean }`.
     *
     * @returns {Promise<{failures: string[], finalized: boolean, joined?: boolean}>}
     */
    async _publishHolderOperation(holder, operation) {
        holder.cleanupPromise = operation;
        try {
            return await operation;
        } finally {
            if (holder.cleanupPromise === operation) holder.cleanupPromise = null;
        }
    }

    /**
     * True when the rollback finished every required step (the holder is gone or
     * was never needed), false when cleanup is incomplete or ownership was lost.
     */
    _rollbackSucceeded(outcome) {
        return Boolean(outcome && outcome.finalized === true && (!outcome.failures || outcome.failures.length === 0));
    }

    /**
     * Destroy the resources of a boot that never committed.
     *
     * Only valid when `registered === false`: nothing was handed to the registry, so
     * these objects belong to this boot alone and no entry references them. The
     * registry is never mutated and no feed subscription is dropped (there is no
     * identity left to unsubscribe). Destroy failures are logged — there is no holder
     * left to record them on.
     */
    async _destroyOrphaned({ runtimeId, broker, strategyInstance, dataProvider, profile }) {
        if (broker) {
            const failure = await destroyQuietly(broker, runtimeId, "ROLLBACK_ORPHAN");
            if (failure) log.error(`[ROLLBACK:${runtimeId}] Orphaned broker cleanup failed: ${failure}`);
        }

        if (dataProvider && typeof dataProvider.cleanup === "function") {
            try { await dataProvider.cleanup(); }
            catch (e) { log.error(`[ROLLBACK:${runtimeId}] Orphaned data-provider cleanup failed: ${e.message}`); }
        }

        if (strategyInstance && typeof strategyInstance.destroy === "function") {
            try {
                await strategyInstance.destroy();
            } catch (e) {
                log.error(`[ROLLBACK:${runtimeId}] Orphaned strategy cleanup failed: ${e.message}`);
            }
        }
    }

    /**
     * Run cleanup for a holder, joining a cleanup that is already in flight for it
     * instead of starting a second one. The promise is parked on the holder so a
     * concurrent terminate() can await the same work.
     *
     * Resolves to `{ failures, finalized, joined? }`: `finalized` is false here
     * because this method only runs the steps — removal/release stays with the caller.
     *
     * @returns {Promise<{failures: string[], finalized: boolean, joined?: boolean}>}
     */
    async _runCleanupSerialized(args) {
        const holder = args.holder;
        if (!holder) return { failures: [], finalized: true };

        // Join the in-flight operation (a rollback publishes cleanup + finalization).
        if (holder.cleanupPromise) {
            const outcome = await holder.cleanupPromise;
            return { failures: outcome.failures || [], finalized: outcome.finalized === true, joined: true };
        }

        const running = (async () => {
            const failures = await this._runCleanup(args);
            return { failures, finalized: false };
        })();

        holder.cleanupPromise = running;
        try {
            return await running;
        } finally {
            if (holder.cleanupPromise === running) holder.cleanupPromise = null;
        }
    }

    /**
     * Run the required cleanup steps for one runtime identity and record progress.
     *
     * Steps already recorded in `holder.cleanupDone` are skipped, so a retry only
     * repeats what previously failed. Every unresolved step leaves its collaborator
     * on the holder (registry entry or reservation) and is reported in the returned
     * failure list; nothing is released or removed by this method.
     *
     * @returns {Promise<string[]>} failure descriptions (empty when cleanup is complete)
     */
    async _runCleanup({ runtimeId, holder, entry, broker, strategyInstance, dataProvider, profile, reason }) {
        holder.cleanupDone = holder.cleanupDone || {};
        holder.cleanupFailures = [];

        const failures = [];
        const mode = String(profile?.mode || holder.mode || "").toUpperCase();
        const symbol = profile?.symbol || holder.symbol;

        const entryBroker = entry ? entry.broker : broker;
        const entryInstance = entry ? entry.instance : strategyInstance;
        const entryDataProvider = entry ? entry.dataProvider : (dataProvider || holder.pendingDataProvider || null);

        // ── Feed subscription (PAPER/LIVE only) ───────────────────────────────
        if ((mode === "PAPER" || mode === "LIVE") && !holder.cleanupDone.unsubscribe) {
            try {
                await marketFeed.unsubscribe(runtimeId, symbol, entryDataProvider);
                holder.cleanupDone.unsubscribe = true;
                if (entry) entry.dataProvider = null;
            } catch (e) {
                failures.push(`marketFeed.unsubscribe: ${e.message}`);
            }
        }

        // ── Strategy instance ─────────────────────────────────────────────────
        if (entryInstance && !holder.cleanupDone.strategy) {
            if (typeof entryInstance.destroy === "function") {
                try {
                    await entryInstance.destroy();
                    holder.cleanupDone.strategy = true;
                    if (entry) entry.instance = null;
                } catch (e) {
                    failures.push(`strategy.destroy: ${e.message}`);
                }
            } else {
                holder.cleanupDone.strategy = true;
                if (entry) entry.instance = null;
            }
        }

        // ── Broker ────────────────────────────────────────────────────────────
        if (entryBroker && !holder.cleanupDone.broker) {
            const brokerFailure = await destroyQuietly(entryBroker, runtimeId, reason);
            if (brokerFailure) failures.push(brokerFailure);
            else {
                holder.cleanupDone.broker = true;
                if (entry) entry.broker = null;
            }
        }

        holder.cleanupFailures = failures;
        return failures;
    }

    /**
     * Fetch historical bars for the runtime's symbol/timeframe and ingest
     * them into the strategy's dataManager, so it isn't starting "cold"
     * (no lookback window) when live ticks begin arriving.
     *
     * @returns {Promise<boolean>} true if warmup succeeded (bars ingested)
     */
    async _warmup(strategyInstance, profile, dataProvider = null, signal = null, dataConnectionSnapshot = null) {
        const symbol = profile.symbol;
        if (!dataProvider) {
            log.error(`[BOOT:${profile.runtimeId}] No account-owned data provider bound; refusing global-provider warmup fallback.`);
            return false;
        }
        const timeframe = strategyInstance.timeframe || "1m";
        const lookback = Math.max(1, Number(strategyInstance.lookback || 100));

        try {
            const historyRequest = dataProvider.fetchHistory({
                symbol,
                interval: timeframe,
                outputsize: lookback,
                signal: signal || undefined
            });
            const bars = await awaitWithAbort(historyRequest, signal);

            if (signal?.aborted) return false;
            if (!Array.isArray(bars) || bars.length === 0) return false;

            // The completed-bar path initializes the indicator manager and then
            // advances indicators once per ingested bar, so indicators whose
            // required history is available are ready before onStart.
            strategyInstance._ensureInitialized?.();

            let ingestedBars = 0;
            for (const bar of bars) {
                if (signal?.aborted) return false;
                if (!bar || !Number.isFinite(Number(bar.time))) continue;
                const frame = {
                    symbol,
                    time: Number(bar.time),
                    open: Number(bar.open),
                    high: Number(bar.high),
                    low: Number(bar.low),
                    close: Number(bar.close),
                    volume: Number(bar.volume || 0),
                };
                if (![frame.open, frame.high, frame.low, frame.close, frame.volume].every(Number.isFinite)) continue;
                if (typeof strategyInstance.dataManager?.ingestBar !== "function") continue;
                strategyInstance.dataManager.ingestBar(frame);
                strategyInstance._indicatorManager?.updateIndicators?.(frame);
                if (typeof strategyInstance._evaluatePlotHistorical === "function") {
                    strategyInstance._evaluatePlotHistorical([frame]);
                }
                ingestedBars++;
            }

            if (ingestedBars < lookback) return false;

            const indicatorNames = strategyInstance._indicatorManager?.indicatorNames || [];
            for (const name of indicatorNames) {
                const indicator = strategyInstance._indicatorManager?.getIndicatorValue?.(name);
                if (indicator && indicator.ready !== true) return false;
            }

            return true;
        } catch (e) {
            if (!signal?.aborted) {
                const failure = classifyWarmupFailure(e);
                const provider = dataConnectionSnapshot?.connectorType ||
                    dataProvider?.constructor?.name || "market-data";
                const detail = failure.category === "NETWORK_UNAVAILABLE"
                    ? `provider=${provider} symbol=${symbol} code=${failure.code}${failure.host ? ` host=${failure.host}` : ""}`
                    : `provider=${provider} symbol=${symbol} code=${failure.code}${failure.status ? ` status=${failure.status}` : ""} message=${String(e?.message || "Unknown provider error").slice(0, 180)}`;
                log.warn(`[WARMUP][${failure.category}] ${detail}. Runtime remains cold-started and awaits live market data.`);
            }
            return false;
        }
    }

    /**
     * Terminate a runtime workspace.
     * Destroys strategy instance and broker, removes from registry, emits stop event.
     *
     * Idempotent: terminating a runtime that is already gone (or whose creation
     * never committed) is safe and reports "nothing to terminate". Repeated
     * calls on the same identity converge on the same end state.
     *
     * Returns false — and leaves the entry in the registry marked STOPPING with
     * `cleanupFailures` — when a required cleanup step failed, so callers never
     * report a successful stop for a runtime that still holds resources.
     *
     * @param {string} runtimeId
     * @returns {boolean} true if terminated, false if not found or cleanup failed
     */
    async terminate(runtimeId) {
        // One termination per identity at a time. A concurrent caller joins the
        // running cleanup instead of racing it (no timers, no sleeps).
        const inFlight = _terminations.get(runtimeId);
        if (inFlight) return inFlight;

        const running = this._terminate(runtimeId);
        _terminations.set(runtimeId, running);
        try {
            return await running;
        } finally {
            _terminations.delete(runtimeId);
        }
    }

    /**
     * Await a cleanup that is already running for this identity (started by a
     * rollback), instead of starting a second one.
     *
     * A rollback publishes its whole operation (cleanup + removal/release), so a
     * joined caller sees the final state: `holderGone` means the identity is free
     * again and the caller has nothing left to do.
     *
     * @returns {Promise<{joined: boolean, holderGone: boolean, entry: object|null, failures: string[]|null}>}
     */
    async _joinHolderCleanup(runtimeId) {
        const holder = runtimeRegistry.get(runtimeId) || runtimeRegistry.getReservation(runtimeId);
        const pending = holder && holder.cleanupPromise;
        if (!pending) return { joined: false, holderGone: false, entry: null, failures: null };

        let result = null;
        try {
            result = await pending;
        } catch (e) {
            // The owner logs the real error; treat the cleanup as unfinished.
            result = { failures: [`joined cleanup failed: ${e.message}`] };
        }

        const entry = runtimeRegistry.get(runtimeId);
        const reservation = runtimeRegistry.getReservation(runtimeId);
        const current = entry || reservation;

        if (!current) return { joined: true, holderGone: true, entry: null, failures: [] };

        const failures = (result && Array.isArray(result.failures))
            ? result.failures
            : (current.cleanupFailures || []);

        return { joined: true, holderGone: false, entry, failures };
    }

    async _terminate(runtimeId) {
        // Signal cancellation before joining cleanup so an in-flight warmup
        // cannot continue into subscription/activation after stop was requested.
        const stoppingEntry = runtimeRegistry.get(runtimeId);
        const pendingReservation = runtimeRegistry.getReservation(runtimeId);
        const abortController = stoppingEntry?.bootAbortController || pendingReservation?.bootAbortController;
        if (abortController && !abortController.signal.aborted) {
            abortController.abort(abortError(runtimeId));
        }

        // ── Join a rollback that is still cleaning up ──────────────────────────
        // A rollback owns the same holder; running a second cleanup would destroy
        // the same collaborators twice. Awaiting the in-flight promise and then
        // re-reading the holder keeps a single cleanup and a single outcome.
        const joining = await this._joinHolderCleanup(runtimeId);
        if (joining.joined) {
            if (joining.holderGone) return true;
            if (joining.failures && joining.failures.length > 0) {
                log.error(
                    `[TERMINATE:${runtimeId}] Cleanup still incomplete: ${joining.failures.join("; ")}`
                );
                return false;
            }
            if (!joining.entry) {
                // Reservation holder whose cleanup finished: release the claim.
                const current = runtimeRegistry.getReservation(runtimeId);
                if (current) {
                    current.pendingBroker = null;
                    current.pendingInstance = null;
                    runtimeRegistry.releaseReservation(current.token);
                    log.warn(`[TERMINATE:${runtimeId}] Joined rollback cleanup — claim released`);
                }
                return true;
            }
            // Entry survived: fall through to the normal completion path.
        }

        const reservation = runtimeRegistry.getReservation(runtimeId);
        const entry = runtimeRegistry.get(runtimeId);

        // ── Creation still in flight, or a rollback that could not finish ──────
        // No entry exists, so the reservation (when the boot committed nothing) is
        // the only owner. If an earlier cleanup recorded failures, retry exactly
        // those steps; otherwise abandon the creation. The reservation is released
        // only by the boot that owns it or by a completed retry.
        if (!entry && reservation) {
            if (reservation.cleanupFailures && reservation.cleanupFailures.length > 0) {
                const pendingBroker = reservation.pendingBroker || null;
                const pendingInstance = reservation.pendingInstance || null;
                const pendingProfile = reservation.pendingProfile || null;
                const pendingDataProvider = reservation.pendingDataProvider || null;

                const cleanup = await this._runCleanupSerialized({
                    runtimeId,
                    holder: reservation,
                    entry: null,
                    broker: pendingBroker,
                    strategyInstance: pendingInstance,
                    dataProvider: pendingDataProvider,
                    profile: pendingProfile,
                    reason: "TERMINATE_RETRY",
                });

                if (cleanup.failures.length > 0) {
                    log.error(
                        `[TERMINATE:${runtimeId}] Cleanup still incomplete: ${cleanup.failures.join("; ")}`
                    );
                    return false;
                }

                // A joined operation may already have finalized the holder.
                const current = runtimeRegistry.getReservation(runtimeId);
                if (!current) return true;

                current.pendingBroker = null;
                current.pendingInstance = null;
                current.pendingDataProvider = null;
                runtimeRegistry.releaseReservation(current.token);
                log.warn(`[TERMINATE:${runtimeId}] Completed deferred rollback cleanup — claim released`);
                return true;
            }

            runtimeRegistry.requestAbortReservation(reservation.token);
            log.warn(`[TERMINATE:${runtimeId}] Cancelled pending creation (no runtime was registered)`);
            return false;
        }

        if (!entry) {
            log.warn(`[TERMINATE] Runtime '${runtimeId}' not found — nothing to terminate`);
            return false;
        }

        // ── Claim the transition. A losing caller must not tear down state it
        //    does not own; an entry already STOPPING is cleaned up again below
        //    (idempotent retry after a partial cleanup).
        if (entry.actualState !== "STOPPING") {
            const claimed = runtimeRegistry.transition(
                runtimeId,
                ["ACTIVE", "PAUSED", "WARMING_UP"],
                "STOPPING"
            );
            if (!claimed) {
                log.warn(`[TERMINATE:${runtimeId}] Rejected transition from '${entry.actualState}' to STOPPING`);
                return false;
            }
        }
        entry.stoppingSince = entry.stoppingSince || Date.now();

        log.info(`Terminating runtime: ${runtimeId}`);

        // ── Required cleanup. Completed steps are recorded on the entry, so a
        //    retry after a failure does not destroy anything twice.
        const cleanup = await this._runCleanupSerialized({
            runtimeId,
            holder: entry,
            entry,
            broker: null,
            strategyInstance: null,
            profile: { mode: entry.mode, symbol: entry.symbol },
            dataProvider: entry.dataProvider || null,
            reason: "TERMINATE",
        });

        if (cleanup.failures.length > 0) {
            // Keep the entry (marked STOPPING) so the failure is inspectable and
            // a later terminate() can retry the steps that still hold resources.
            log.error(`[TERMINATE:${runtimeId}] Cleanup incomplete: ${cleanup.failures.join("; ")}`);
            return false;
        }

        // A joined rollback may have finalized (removed) the entry already.
        const current = runtimeRegistry.get(runtimeId);
        if (!current) {
            log.warn(`[TERMINATE:${runtimeId}] Entry already removed by a concurrent rollback`);
            return true;
        }
        entry.params = null;
        entry.cleanupFailures = [];

        // ── Remove from registry (fenced by the entry's owner token) ─────────
        const removed = runtimeRegistry.delete(runtimeId, { token: entry.ownerToken });
        if (!removed) {
            // The entry is no longer the one this termination claimed: report
            // failure rather than a successful stop.
            entry.cleanupFailures = [`registry.delete: ownership changed during termination`];
            log.error(`[TERMINATE:${runtimeId}] Registry entry is no longer owned — stop not confirmed`);
            return false;
        }

        // ── State and event ──────────────────────────────────────────────────
        try {
            stateManager.commit(runtimeId, "STOPPED", { reason: "lifecycle_terminate" });
        } catch (_) {}

        try {
            bus.emit(EVENTS.SYSTEM.STRATEGY_STOP, {
                runtimeId,
                strategyId: entry.strategyName || runtimeId,
                reason:     "lifecycle_terminate",
            }, { userId: entry.userId, accountId: entry.accountId || null, runtimeId, ts: Date.now() });
        } catch (e) {
            log.warn(`[TERMINATE:${runtimeId}] emit stop event failed: ${e.message}`);
        }

        log.info(`Runtime terminated: ${runtimeId}`);
        return true;
    }
}

/**
 * Destroy a broker, preferring destroy() and falling back to cleanup().
 * Failures are logged and returned (never swallowed) so the caller can decide
 * whether termination succeeded.
 *
 * @returns {Promise<string|null>} failure description, or null on success
 */
async function destroyQuietly(broker, runtimeId, phase) {
    if (!broker) return null;
    const method = typeof broker.destroy === "function" ? "destroy"
        : typeof broker.cleanup === "function" ? "cleanup"
        : null;
    if (!method) return null;
    try {
        await broker[method]();
        return null;
    } catch (e) {
        log.warn(`[${phase}:${runtimeId}] broker.${method}() threw: ${e.message}`);
        return `broker.${method}: ${e.message}`;
    }
}

function awaitWithAbort(promise, signal) {
    if (!signal) return Promise.resolve(promise);
    if (signal.aborted) {
        return Promise.reject(signal.reason || Object.assign(new Error("Operation aborted"), { name: "AbortError" }));
    }

    let onAbort;
    const aborted = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason || Object.assign(new Error("Operation aborted"), { name: "AbortError" }));
        signal.addEventListener("abort", onAbort, { once: true });
    });

    return Promise.race([Promise.resolve(promise), aborted]).finally(() => {
        signal.removeEventListener("abort", onAbort);
    });
}

function abortError(runtimeId) {
    const error = new Error(
        `[RuntimeLifecycle] Boot aborted for '${runtimeId}': termination was requested during initialization`
    );
    error.code = "RUNTIME_ABORTED";
    return error;
}

module.exports = RuntimeLifecycle;