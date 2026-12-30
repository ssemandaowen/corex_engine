"use strict";

/**
 * CoreX engine composition root for the package backtest runner.
 *
 * This is the single production entry point for a backtest job. It:
 *  - validates the legacy request options (the HTTP/worker contract is kept);
 *  - builds one immutable `corex-backtest` specification;
 *  - wires the package ports to engine infrastructure (provider, dataset,
 *    strategy lifecycle, execution driver, report persistence, progress);
 *  - runs `runBacktest()` and returns the legacy report shape.
 *
 * No simulation, accounting, strategy lifecycle or report calculation lives
 * here; those remain package-owned. This module only composes infrastructure.
 */

const path = require("node:path");
const { runBacktest } = require("corex-backtest");
const { BACKTEST } = require("@config/constants");
const { MAX_BARS_LIMIT } = require("@data");
const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const { format } = require("@utils/analytics");
const { bus, EVENTS } = require("@events/bus");

const { createEngineProviderPort } = require("../adapters/backtest/providerPort");
const { createEngineBrokerPort } = require("../adapters/backtest/packageBrokerPort");
const { createBacktestAccountingAdapter } = require("../adapters/accounting/backtest/adapter");
const accountingExecutionService = require("@core/services/accountingExecutionService");
const { createStrategyPort } = require("../adapters/backtest/packageStrategyPort");
const { createDatasetPort, commissionRateFromPercent } = require("../adapters/backtest/contractNormalization");
const { LegacyDatasetAdapter } = require("../adapters/backtest/LegacyDatasetAdapter");
const { LegacyReportAdapter } = require("../adapters/backtest/LegacyReportAdapter");
const { createLegacyReportBuilder } = require("../adapters/backtest/reportCompatibility");
const { createProgressPort } = require("../adapters/backtest/progressPort");
const {
    resolveJobAnnualization,
    describeRequestedRange
} = require("../adapters/backtest/backtestSelection");

const PACKAGE_VERSION = "2026.1.20";

const REPORTS_DIR = path.join(process.cwd(), "data", "backtests");
const UPLOADS_ROOT = path.join(process.cwd(), "data", "uploads");

const DATASET_DIGEST_RE = /^[a-f0-9]{64}$/;

function validationError(message) {
    return new Error(`VALIDATION_FAILED: ${message}`);
}

function requireValue(value, name) {
    if (value === undefined || value === null || value === "") {
        throw validationError(`Missing required option: ${name}`);
    }
    return value;
}

function positiveInteger(value, name, fallback) {
    const number = value === undefined || value === null || value === "" ? fallback : Number(value);
    if (!Number.isInteger(number) || number < 1) {
        throw validationError(`${name} must be a positive integer`);
    }
    return number;
}

function positiveNumber(value, name, fallback) {
    const number = value === undefined || value === null || value === "" ? fallback : Number(value);
    if (!Number.isFinite(number) || number <= 0) {
        throw validationError(`${name} must be a positive number`);
    }
    return number;
}

function nonNegativeNumber(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function validateOptions(options) {
    if (!options || typeof options !== "object") {
        throw validationError("Options must be an object.");
    }
    for (const key of ["runtimeId", "userId", "dataMode", "symbol", "initialCapital"]) {
        requireValue(options[key], key);
    }
    const dataMode = String(options.dataMode).toLowerCase();
    if (dataMode !== "online" && dataMode !== "offline") {
        throw validationError(`Invalid dataMode '${options.dataMode}'. Expected 'online' or 'offline'.`);
    }
    if (dataMode === "online") {
        requireValue(options.rangeMode, "rangeMode");
        if (!String(options.interval || "").trim()) {
            throw validationError("'interval' is required for Online mode.");
        }
    }
    positiveNumber(options.initialCapital, "initialCapital");
    return dataMode;
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

/**
 * Validate a secret-free provider pin. The queue and the runner both require
 * every field so a job can never degrade to the process-wide provider or to
 * newer settings.
 */
function assertProviderPin(pin) {
    if (!pin || typeof pin !== "object") {
        const error = new Error("An account-owned data-connection pin is required for online backtests");
        error.code = "PROVIDER_PIN_REQUIRED";
        error.retryable = false;
        throw error;
    }
    for (const key of ["providerId", "connectionId", "manifestVersion", "settingsHash"]) {
        if (!String(pin[key] || "").trim()) {
            const error = new Error(`Provider pin is missing ${key}`);
            error.code = "PROVIDER_PIN_REQUIRED";
            error.retryable = false;
            throw error;
        }
    }
    if (!Number.isSafeInteger(Number(pin.settingsVersion)) || Number(pin.settingsVersion) < 1) {
        const error = new Error("Provider pin has an invalid settingsVersion");
        error.code = "PROVIDER_PIN_REQUIRED";
        error.retryable = false;
        throw error;
    }
    if (!SHA256_RE.test(String(pin.settingsHash))) {
        const error = new Error("Provider pin has an invalid settingsHash");
        error.code = "PROVIDER_PIN_REQUIRED";
        error.retryable = false;
        throw error;
    }
    if (!pin.options || typeof pin.options !== "object" || Array.isArray(pin.options)) {
        const error = new Error("Provider pin has no canonical options");
        error.code = "PROVIDER_PIN_REQUIRED";
        error.retryable = false;
        throw error;
    }
    return pin;
}

function normalizeDatasetRef(datasetRef) {
    if (!datasetRef || typeof datasetRef !== "object") {
        throw validationError("Offline mode requires a dataset reference.");
    }
    const id = String(datasetRef.id || "").trim();
    const digest = String(datasetRef.digest || datasetRef.contentHash || "").trim().toLowerCase();
    if (!id) throw validationError("Offline mode requires a dataset id.");
    if (!DATASET_DIGEST_RE.test(digest)) {
        throw validationError("Offline mode requires a SHA-256 dataset digest.");
    }
    return {
        ...datasetRef,
        id,
        digest,
        barsCount: datasetRef.barsCount == null ? null : Number(datasetRef.barsCount)
    };
}

function buildProviderDescriptor({ options, symbol, timeframe, range }) {
    // Online jobs must carry the account-owned connection pin. There is no
    // process-wide provider fallback on the authoritative backtesting path.
    const pin = assertProviderPin(options.providerPin);
    const outputsize = range && range.mode === "points"
        ? Math.min(MAX_BARS_LIMIT, range.points)
        : MAX_BARS_LIMIT;
    return {
        providerId: String(pin.providerId),
        connectionId: String(pin.connectionId),
        settingsVersion: String(pin.settingsVersion),
        connectionSettingsHash: String(pin.settingsHash),
        options: {
            ...pin.options,
            symbol: String(symbol),
            interval: String(timeframe),
            outputsize
        }
    };
}

function buildSpec({
    strategy,
    symbol,
    timeframe,
    annualization,
    dataMode,
    datasetRef,
    range,
    initialCapital,
    options,
    limits
}) {
    const data = dataMode === "offline"
        ? {
            kind: "dataset",
            datasetRef: { id: datasetRef.id, contentHash: datasetRef.digest },
            ...(range && range.mode === "dates" ? { range: { start: range.start, end: range.end } } : {})
        }
        : {
            kind: "provider",
            provider: buildProviderDescriptor({ options, symbol, timeframe, range })
        };

    return {
        strategy: {
            id: String(strategy.id),
            sourceHash: String(strategy.sourceHash),
            params: { ...(strategy.params || {}) }
        },
        market: {
            symbol: String(symbol),
            timeframe: String(timeframe),
            barsPerYear: annualization.barsPerYear
        },
        data,
        account: { initialCapital },
        costs: {
            commissionPct: commissionRateFromPercent(options.commissionPct ?? 0),
            slippageBps: nonNegativeNumber(options.slippageBps, 0),
            spread: nonNegativeNumber(options.spread, 0)
        },
        protections: {
            stopLossPct: nonNegativeNumber(options.stopLossPct, 0),
            takeProfitPct: nonNegativeNumber(options.takeProfitPct, 0)
        },
        limits
    };
}

function resolveLimits({ dataMode, range, datasetRef, options }) {
    const batchSize = positiveInteger(options.batchSize, "batchSize", 500);
    const barBudgetMs = positiveNumber(options.barBudgetMs, "barBudgetMs", 100);
    const barBudgetStrikes = positiveInteger(options.barBudgetStrikes, "barBudgetStrikes", 5);
    const maxBytes = Math.max(
        1,
        Math.floor(Number(process.env.BACKTEST_MAX_MB || 50) * 1024 * 1024)
    );

    let maxBars;
    if (dataMode === "online") {
        maxBars = MAX_BARS_LIMIT;
    } else if (range && range.mode === "points") {
        maxBars = range.points;
    } else {
        const known = Number(datasetRef?.barsCount);
        maxBars = Number.isFinite(known) && known > 0 ? Math.floor(known) : 5_000_000;
    }

    return {
        maxBars: Math.max(1, maxBars),
        maxBytes,
        batchSize,
        barBudgetMs,
        barBudgetStrikes
    };
}

function createReportPort({ adapter, runMeta, getAccountingSnapshot = null }) {
    let committedReport = null;
    const port = {
        async begin(spec, context = {}) {
            const writer = await adapter.begin(spec, {
                ...context,
                reportId: runMeta.runtimeId,
                strategyName: runMeta.strategyName,
                strategyVersion: runMeta.strategyVersion,
                runtimeParams: runMeta.params,
                includeTrades: runMeta.includeTrades,
                logs: runMeta.logs,
                dataMode: runMeta.dataMode,
                provider: runMeta.provider,
                marketCalendar: runMeta.marketCalendar,
                startedAt: runMeta.startedAt
            });
            return Object.freeze({
                reportId: writer.reportId,
                getReportId: () => writer.reportId,
                getReport: () => writer.getReport(),
                commit: async (summary, trades) => {
                    const accountingSnapshot = typeof getAccountingSnapshot === "function"
                        ? await getAccountingSnapshot()
                        : null;
                    const committedSummary = accountingSnapshot
                        ? { ...summary, accountingSnapshot }
                        : summary;
                    const artifacts = await writer.commit(committedSummary, trades);
                    committedReport = writer.getReport();
                    return artifacts;
                },
                abort: async (error) => {
                    if (typeof writer.abort === "function") await writer.abort(error);
                }
            });
        },
        getCommittedReport() {
            return committedReport;
        }
    };
    return port;
}

/**
 * Execute one backtest through the package.
 *
 * @param {object} input
 * @param {object} input.instance - compiled CoreX Strategy instance (already bound)
 * @param {object} input.options - legacy job options (runtimeId, userId, ...)
 * @param {object} [input.datasetRef] - `{ id, digest }` for offline jobs
 * @param {string} input.sourceHash - SHA-256 of the pinned strategy source
 * @param {string} [input.strategyName]
 * @param {string} [input.strategyVersion]
 * @param {Function} input.onProgress - worker progress sink
 * @param {Function} [input.relayLog] - extra strategy-log sink
 * @returns {Promise<{report: object, result: object}>}
 */
async function runEngineBacktest({
    instance,
    options = {},
    datasetRef = null,
    sourceHash,
    strategyName = null,
    strategyVersion = null,
    onProgress,
    relayLog = null
} = {}) {
    if (!instance || typeof instance.onBar !== "function") {
        throw validationError("A compiled Strategy instance is required.");
    }
    if (!/^[a-f0-9]{64}$/i.test(String(sourceHash || ""))) {
        throw validationError("A pinned strategy source hash is required.");
    }
    const dataMode = validateOptions(options);
    const runtimeId = String(options.runtimeId);
    const userId = String(options.userId);
    const symbol = String(options.symbol);
    const timeframe = String(options.interval || "1m").trim().toLowerCase();
    const startedAt = Date.now();
    const initialCapital = Number(options.initialCapital);
    const includeTrades = options.includeTrades !== false;

    // D1: strict market-calendar resolution. Explicit calendar wins; otherwise
    // only crypto/FX/equity asset classes may be inferred. Gold, indices and
    // unknown symbols fail closed instead of silently inheriting a calendar.
    const annualization = resolveJobAnnualization({
        symbol,
        timeframe,
        requestedCalendar: options.marketCalendar
    });

    // D2: every online job must carry the account-owned connection pin and the
    // worker must have resolved and connected that exact revision. There is no
    // process-wide provider fallback on the authoritative path.
    const providerPin = dataMode === "online" ? assertProviderPin(options.providerPin) : null;
    if (dataMode === "online") {
        if (!options.dataProvider || typeof options.dataProvider.fetchHistory !== "function") {
            const error = new Error("The pinned provider revision is not connected");
            error.code = "PROVIDER_UNAVAILABLE";
            error.retryable = false;
            throw error;
        }
    }

    const range = describeRequestedRange({
        rangeMode: options.rangeMode || "points",
        rangePoints: options.rangePoints,
        rangeStart: options.rangeStart,
        rangeEnd: options.rangeEnd,
        availableBars: dataMode === "offline" ? datasetRef?.barsCount : null
    });

    const normalizedDataset = dataMode === "offline" ? normalizeDatasetRef(datasetRef) : null;
    const limits = resolveLimits({
        dataMode,
        range,
        datasetRef: normalizedDataset,
        options
    });

    const strategy = {
        id: String(options.strategyId || instance.id || options.symbol),
        sourceHash: String(sourceHash).toLowerCase(),
        params: { ...(instance.params || {}) }
    };

    const specInput = buildSpec({
        strategy,
        symbol,
        timeframe,
        annualization,
        dataMode,
        datasetRef: normalizedDataset,
        range,
        initialCapital,
        options,
        limits
    });

    const logs = [];
    const progressPort = createProgressPort({ onProgress, runtimeId });

    const safeRelay = (entry) => {
        if (!entry) return;
        try {
            onProgress({
                stage: "STRATEGY_LOG",
                message: entry.message,
                pct: null,
                ts: Date.now(),
                runtimeId
            });
        } catch {
            // progress is best-effort
        }
        try {
            bus.emit(EVENTS.SYSTEM.LOG, {
                message: `[${runtimeId}] ${entry.message}`,
                level: entry.level,
                meta: entry
            }, { userId });
        } catch {
            // broadcast is best-effort
        }
        if (typeof relayLog === "function") {
            try { relayLog(entry); } catch { /* best-effort */ }
        }
    };

    const strategyPort = createStrategyPort({
        loadStrategy: async () => ({
            instance,
            strategyId: strategy.id,
            strategyName: strategyName || instance.name || strategy.id,
            sourceHash: strategy.sourceHash,
            params: { ...(instance.params || {}) },
            symbol,
            binding: null
        }),
        relayLog: (entry) => {
            logs.push(entry);
            safeRelay(entry);
        }
    });

    const datasetPort = dataMode === "offline"
        ? createDatasetPort({
            adapter: new LegacyDatasetAdapter({
                getUploadForUser: (uid, id) => pgStore.getBacktestUploadForUser(uid, id),
                uploadsRoot: UPLOADS_ROOT,
                maxBytes: limits.maxBytes,
                batchSize: limits.batchSize
            }),
            userId,
            range
        })
        : null;

    const providerPort = dataMode === "online"
        ? createEngineProviderPort({
            fetchHistory: options.dataProvider,
            onProgress: (event) => {
                try {
                    onProgress({
                        stage: event?.stage || "FETCH_PROGRESS",
                        message: event?.message || "Fetching historical data...",
                        pct: null,
                        ts: Date.now(),
                        runtimeId
                    });
                } catch {
                    // progress is best-effort
                }
            }
        })
        : null;

    const reportAdapter = new LegacyReportAdapter({
        storagePath: REPORTS_DIR,
        db,
        requireDatabase: BACKTEST.DB_REQUIRED === true,
        buildReport: createLegacyReportBuilder({ format, packageVersion: PACKAGE_VERSION }),
        packageVersion: PACKAGE_VERSION
    });

    const accountingAdapter = createBacktestAccountingAdapter({ accounting: accountingExecutionService });
    const brokerPort = createEngineBrokerPort({ accountingAdapter });
    const reportPort = createReportPort({
        adapter: reportAdapter,
        getAccountingSnapshot: () => brokerPort.getAccountingSnapshot(),
        runMeta: {
            runtimeId,
            strategyName: strategyName || instance.name || strategy.id,
            strategyVersion,
            params: strategy.params,
            includeTrades,
            logs,
            dataMode,
            provider: providerPin
                ? {
                    providerId: String(providerPin.providerId),
                    connectionId: String(providerPin.connectionId),
                    settingsVersion: String(providerPin.settingsVersion),
                    manifestVersion: String(providerPin.manifestVersion),
                    settingsHash: String(providerPin.settingsHash),
                    pinned: true
                }
                : null,
            marketCalendar: annualization.calendarId,
            startedAt
        }
    });

    const ports = {
        strategy: strategyPort,
        broker: brokerPort,
        report: reportPort,
        progress: progressPort,
        ...(dataMode === "offline" ? { dataset: datasetPort } : { provider: providerPort })
    };

    let result;
    try {
        result = await runBacktest(specInput, ports, {
            signal: options.signal,
            runtimeId,
            requestId: runtimeId,
            userId
        });
    } catch (error) {
        if (error?.code === "CANCELLED" || options.signal?.aborted) {
            const cancelled = new Error("JOB_CANCELLED");
            cancelled.code = "JOB_CANCELLED";
            cancelled.cause = error;
            throw cancelled;
        }
        throw error;
    }

    const report = reportPort.getCommittedReport();
    if (!report) {
        const error = new Error("REPORT_NOT_COMMITTED");
        error.code = "PERSIST_FAILED";
        throw error;
    }
    return { report, result };
}

module.exports = {
    runEngineBacktest,
    validateOptions,
    resolveJobAnnualization,
    resolveLimits,
    buildSpec,
    PACKAGE_VERSION
};
