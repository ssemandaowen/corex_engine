"use strict";

const db = require("@core/services/postgres");
const logger = require("@utils/logger");
const { bindSymbol, rescopeStrategy } = require("@core/core/runtime/SymbolBinder");
const { resolveParams, ParamResolutionError } = require("corex-strategy-engine");
const { sha256Hex } = require("@core/adapters/backtest/packageStrategyPort");
const log = logger.createModuleLogger("JOB:backtestRun");

/**
 * Queue/worker bootstrap only.
 *
 * Strategy loading/compilation remains engine infrastructure (database,
 * module loader, parameter resolution, symbol binding). Simulation, execution,
 * accounting, lifecycle and reporting are delegated to the single package
 * composition root.
 */
module.exports = {
    type: "backtest.run",

    async run(job, ctx) {
        const { runEngineBacktest } = require("@core/services/backtestRunner");
        let dataProvider = null;

        const payload = job?.payload || {};
        const userId = job.userId || payload.userId;
        const strategyId = payload.strategyId;

        if (!userId || !strategyId) {
            throw new Error("MISSING_REQUIRED_FIELDS: userId and strategyId are required.");
        }

        try {
            await ctx.emitProgress({ stage: "LOADING", message: `Loading strategy ${strategyId}...`, pct: 5 });

            const { rows } = await db.query(
                "SELECT name, script_body, script_hash, runtime_params FROM strategies WHERE name = $1 LIMIT 1",
                [strategyId]
            );
            const record = rows[0];

            if (!record || !record.script_body) {
                throw new Error(`STRATEGY_NOT_FOUND: ${strategyId}`);
            }

            // Pin the exact source before compiling. The composition root passes
            // this hash into the package spec; the strategy port re-checks the
            // instantiated source against it.
            const sourceHash = sha256Hex(record.script_body);
            const storedHash = String(record.script_hash || "").trim().toLowerCase();
            if (storedHash && storedHash !== sourceHash) {
                throw new Error(`STRATEGY_PIN_MISMATCH: stored source hash does not match the loaded script for ${strategyId}`);
            }

            await ctx.emitProgress({ stage: "COMPILING", message: "Compiling source code...", pct: 15 });
            const loaderFacade = require("@core/core/loader/StrategyLoader");
            const instance = await loaderFacade.instantiateFromSource(record.script_body, strategyId);

            if (!instance) {
                throw new Error(`COMPILE_FAILED: unable to instantiate ${strategyId}`);
            }

            // ── Parameters: defaults < saved runtime_params < request params ──
            // Same resolver as live start, so an identical request produces an
            // identical effective parameter set in both modes.
            const resolution = resolveParams(instance.schema, record.runtime_params, payload.params);
            if (resolution.errors.length) {
                throw new ParamResolutionError(resolution.errors);
            }
            for (const warning of resolution.warnings) {
                log.warn(`Strategy ${strategyId}: ${warning.message}`);
            }
            instance.params = resolution.params;
            if (typeof instance.updateParams === "function") {
                instance.updateParams(resolution.params);
            }

            const options = {
                ...(payload.options || {}),
                strategyId,
                userId,
                signal: ctx.signal,
                shouldAbort: () => ctx.isAbortRequested()
            };

            // ── Bind the requested chart symbol to the strategy's universe ────
            // Same contract as live start: the request must be a symbol the
            // strategy declares, unless the caller explicitly allowed running
            // outside it. Binding also re-scopes symbols/dataManager, so default
            // helpers (series(), getLookbackWindow()) read the requested data.
            const allowOutsideUniverse =
                options.allowOutsideUniverse === true || payload.allowOutsideUniverse === true;
            const requestedSymbol = options.symbol;
            const binding = bindSymbol(instance.symbols || [], requestedSymbol, {
                allowOutsideUniverse
            });
            rescopeStrategy(instance, binding, { mode: "BACKTEST" });
            // Data is loaded under the canonical identity; the provider adapter
            // formats it for the upstream source.
            options.symbol = binding.canonical;

            // Resolve the exact account-owned provider revision only when the
            // enqueue request carried a secret-free pin. Never fall back to the
            // process-wide provider if this resolution or construction fails.
            if (options.providerPin) {
                const ConnectionRuntimeResolver = require("@core/services/connectionRuntimeResolver");
                const { resolvePinnedProvider } = require("../../adapters/backtest/backtestSelection");
                const { providerPluginRegistry } = require("@data");
                const pin = options.providerPin;
                const resolved = await resolvePinnedProvider({
                    resolver: new ConnectionRuntimeResolver(),
                    pin
                });
                const descriptor = providerPluginRegistry.getDescriptor(pin.providerId);
                if (!descriptor?.capabilities?.historical?.supported) {
                    throw new Error("BACKTEST_PROVIDER_HISTORY_UNSUPPORTED");
                }
                dataProvider = await providerPluginRegistry.create(pin.providerId, {
                    ...resolved.snapshot.config,
                    ...resolved.credentials,
                    sourceId: `backtest:${String(job.id || payload.clientJobId || "job")}`
                });
                await dataProvider.connect();
                options.dataProvider = dataProvider;
                options.providerId = pin.providerId;
                options.dataConnectionId = pin.connectionId;
                options.dataConnectionSettingsVersion = pin.settingsVersion;
                options.providerSettingsHash = pin.settingsHash;
            }

            const { report } = await runEngineBacktest({
                instance,
                options,
                datasetRef: payload.datasetRef || options.datasetRef || null,
                sourceHash,
                strategyName: instance.name || record.name || strategyId,
                strategyVersion: instance.version || instance.versionTag || null,
                onProgress: (evt) => ctx.emitProgress(evt).catch(() => {})
            });

            return {
                report: {
                    meta: report.meta,
                    performance: report.performance
                }
            };

        } catch (err) {
            if (err.code === "JOB_CANCELLED" || err.message === "JOB_CANCELLED") {
                throw err;
            }
            log.error(`Backtest job failed: ${err.message}`, { strategyId, userId });
            await ctx.emitProgress({ stage: "FAILED", message: err.message, pct: 100 }).catch(() => {});
            throw err;
        } finally {
            if (dataProvider && typeof dataProvider.cleanup === "function") {
                try { await dataProvider.cleanup(); }
                catch (cleanupError) { log.warn(`Provider cleanup failed after backtest: ${cleanupError.message}`); }
            }
        }
    }
};
