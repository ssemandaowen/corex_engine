"use strict";

/**
 * Data Controller
 *
 * Handles market data, uploaded datasets, and backtest report listing.
 * ALL queries are scoped by req.user.sub to prevent cross-user data leakage.
 */

const express  = require("express");
const router   = express.Router();
const path     = require("path");
const logger   = require("@utils/logger");
const db       = require("@core/services/postgres");
const authGuard = require("@core/middleware/authGuard");
const ConnectionRuntimeResolver = require("../services/connectionRuntimeResolver");
const { TradingAccountRepository } = require("../../packages/corex-gateway/src/account/TradingAccountRepository");
const { providerPluginRegistry, ProviderManifest } = require("../../packages/corex-market-data");

const log = logger.createModuleLogger("DATA_CONTROLLER");
const MAX_CANDLE_REQUEST = 5000;
const DEFAULT_CANDLE_REQUEST = 500;
const CANDLE_FETCH_TIMEOUT_MS = 20000;

let accountRepository;
let connectionRuntimeResolver;

function getAccountRepository() {
    if (!accountRepository) {
        accountRepository = new TradingAccountRepository({ pool: db.getPool() });
    }
    return accountRepository;
}

function getConnectionRuntimeResolver() {
    if (!connectionRuntimeResolver) connectionRuntimeResolver = new ConnectionRuntimeResolver();
    return connectionRuntimeResolver;
}

function mapCandleError(error) {
    const code = String(error?.code || error?.message || "");
    const responses = {
        CONNECTION_ACCOUNT_REQUIRED: [400, "ACCOUNT_REQUIRED"],
        CONNECTION_ID_REQUIRED: [400, "CONNECTION_REQUIRED"],
        CONNECTION_PURPOSE_INVALID: [400, "CONNECTION_PURPOSE_INVALID"],
        CONNECTION_NOT_FOUND: [404, "CONNECTION_NOT_FOUND"],
        CONNECTION_SETTINGS_VERSION_UNAVAILABLE: [409, "CONNECTION_VERSION_UNAVAILABLE"],
        CONNECTION_NOT_ACTIVE: [409, "CONNECTION_NOT_ACTIVE"],
        CONNECTION_ACCOUNT_MISMATCH: [404, "CONNECTION_NOT_FOUND"],
        CONNECTION_CREDENTIALS_NOT_ENCRYPTED: [409, "CONNECTION_CREDENTIALS_NOT_ENCRYPTED"],
        CONNECTION_CREDENTIALS_UNAVAILABLE: [409, "CONNECTION_CREDENTIALS_UNAVAILABLE"],
        CONNECTION_VERSION_CREDENTIALS_UNAVAILABLE: [409, "CONNECTION_CREDENTIALS_UNAVAILABLE"],
        CONNECTION_PLUGIN_NOT_INSTALLED: [409, "CONNECTION_PLUGIN_NOT_INSTALLED"],
        CONNECTION_PROVIDER_UNREGISTERED: [409, "CONNECTION_PROVIDER_UNAVAILABLE"],
        CONNECTION_PROVIDER_PURPOSE_MISMATCH: [409, "CONNECTION_PURPOSE_MISMATCH"],
        CONNECTION_SCHEMA_UNAVAILABLE: [409, "CONNECTION_SCHEMA_UNAVAILABLE"],
        CONNECTION_CREDENTIAL_REQUIRED: [409, "CONNECTION_CREDENTIALS_INCOMPLETE"],
        CONNECTION_CONFIG_INVALID: [409, "CONNECTION_CONFIG_INVALID"],
        CONNECTION_CONFIG_UNKNOWN_FIELDS: [409, "CONNECTION_CONFIG_INVALID"],
        CONNECTION_CONFIG_REQUIRED_FIELD: [409, "CONNECTION_CONFIG_INCOMPLETE"],
        CONNECTION_CONFIG_INVALID_FIELD: [409, "CONNECTION_CONFIG_INVALID"],
        CONNECTION_SETTINGS_VERSION_INVALID: [409, "CONNECTION_VERSION_INVALID"],
        CONNECTION_SETTINGS_VERSION_MISMATCH: [409, "CONNECTION_VERSION_MISMATCH"],
        CONNECTION_CREDENTIAL_SCHEMA_MISMATCH: [409, "CONNECTION_CREDENTIALS_INVALID"],
        INVALID_INTERVAL: [400, "TIMEFRAME_UNSUPPORTED"],
        MAX_CANDLES_EXCEEDED: [400, "CANDLE_LIMIT_EXCEEDED"],
        SYMBOL_NOT_FOUND: [404, "SYMBOL_NOT_FOUND"],
        RATE_LIMITED: [429, "PROVIDER_RATE_LIMITED"],
        PROVIDER_KEY_MISSING: [409, "PROVIDER_CREDENTIALS_MISSING"],
        PROVIDER_UNAVAILABLE: [503, "PROVIDER_UNAVAILABLE"],
        DATA_INVALID: [502, "PROVIDER_INVALID_RESPONSE"]
    };
    return responses[code] || [503, "HISTORICAL_DATA_UNAVAILABLE"];
}

function normalizeCandleBars(bars, symbol, limit) {
    if (!Array.isArray(bars) || bars.length > limit) {
        throw Object.assign(new Error("PROVIDER_INVALID_RESPONSE"), { code: "DATA_INVALID" });
    }

    return bars.map((bar) => {
        const time = Number(bar?.time);
        const open = Number(bar?.open);
        const high = Number(bar?.high);
        const low = Number(bar?.low);
        const close = Number(bar?.close);
        const volume = bar?.volume == null ? null : Number(bar.volume);
        if (
            !Number.isFinite(time) || time <= 0 ||
            ![open, high, low, close].every(Number.isFinite) ||
            (volume !== null && (!Number.isFinite(volume) || volume < 0))
        ) {
            throw Object.assign(new Error("PROVIDER_INVALID_RESPONSE"), { code: "DATA_INVALID" });
        }
        return {
            time,
            open,
            high,
            low,
            close,
            volume,
            symbol: typeof bar.symbol === "string" && bar.symbol.trim() ? bar.symbol : symbol
        };
    });
}

function awaitWithAbort(operation, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason || new Error("REQUEST_ABORTED"));
            return;
        }

        const onAbort = () => reject(signal.reason || new Error("REQUEST_ABORTED"));
        signal.addEventListener("abort", onAbort, { once: true });
        Promise.resolve(operation).then(resolve, reject).finally(() => {
            signal.removeEventListener("abort", onAbort);
        });
    });
}

// All data routes require authentication
router.use(authGuard);

// ─────────────────────────────────────────────────────────────────────────────
// Backtest reports — ALWAYS scoped by user_id
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/data/reports
 * List this user's backtest reports.
 */
router.get("/reports", async (req, res) => {
    const userId = req.user.sub;
    try {
        if (!db.hasDbConfig()) {
            return res.json({ success: true, payload: [] });
        }

        const { rows } = await db.query(
            `SELECT id, created_at, report
             FROM backtests
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [userId]
        );

        const reports = (rows || []).map(r => ({
            id:        r.id,
            name:      String(r.id),
            timestamp: r.created_at,
            size:      JSON.stringify(r.report || {}).length,
            ...(r.report?.meta || {}),
        }));

        return res.json({ success: true, payload: reports });

    } catch (err) {
        log.error(`[REPORTS] list failed for user ${userId}: ${err.message}`);
        return res.status(500).json({ success: false, error: "REPORTS_READ_FAILED", message: err.message });
    }
});

/**
 * GET /api/data/reports/:id
 * Get a single backtest report. Enforces ownership.
 */
router.get("/reports/:id", async (req, res) => {
    const userId   = req.user.sub;
    const reportId = String(req.params.id || "").trim();

    if (!reportId) {
        return res.status(400).json({ success: false, error: "REPORT_ID_REQUIRED" });
    }

    try {
        if (!db.hasDbConfig()) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        const { rows } = await db.query(
            `SELECT report FROM backtests
             WHERE user_id = $1 AND id = $2
             LIMIT 1`,
            [userId, reportId]
        );

        if (!rows.length || !rows[0].report) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        return res.json({ success: true, payload: rows[0].report });

    } catch (err) {
        log.error(`[REPORTS] get ${reportId} failed for user ${userId}: ${err.message}`);
        return res.status(500).json({ success: false, error: "REPORT_READ_FAILED", message: err.message });
    }
});

/**
 * DELETE /api/data/reports/:id
 * Delete a backtest report. Enforces ownership.
 */
router.delete("/reports/:id", async (req, res) => {
    const userId   = req.user.sub;
    const reportId = String(req.params.id || "").trim();

    if (!reportId) {
        return res.status(400).json({ success: false, error: "REPORT_ID_REQUIRED" });
    }

    try {
        if (!db.hasDbConfig()) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        const { rowCount } = await db.query(
            "DELETE FROM backtests WHERE user_id = $1 AND id = $2",
            [userId, reportId]
        );

        if (!rowCount) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        return res.json({ success: true });

    } catch (err) {
        log.error(`[REPORTS] delete ${reportId} failed for user ${userId}: ${err.message}`);
        return res.status(500).json({ success: false, error: "REPORT_DELETE_FAILED", message: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Uploaded datasets — scoped by userId in file path
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/data/uploads
 * List this user's uploaded CSV datasets.
 */
/**
 * GET /api/data/storage
 * User-facing storage usage view: dataset uploads, quota usage, and
 * backtest reports. Lets users see what's consuming space before the
 * data culler ever needs to act (Phase C).
 */
router.get("/storage", async (req, res) => {
    const userId = req.user.sub;
    try {
        if (!db.hasDbConfig()) {
            return res.json({ success: true, payload: { uploads: [], usage: { count: 0, totalBytes: 0 }, quota: null } });
        }

        const pgStore = require("@core/services/pgStore");
        const [uploads, usage] = await Promise.all([
            pgStore.listBacktestUploadsForUser(userId, { limit: 200 }),
            pgStore.getBacktestUploadUsageForUser(userId)
        ]);

        const maxUploads = Math.max(1, Number(process.env.COREX_MAX_UPLOADS_PER_USER || 10));
        const maxBytes = Math.max(1, Number(process.env.COREX_MAX_UPLOAD_STORAGE_MB || 500)) * 1024 * 1024;

        return res.json({
            success: true,
            payload: {
                uploads: uploads.map((u) => ({
                    id: u.id,
                    symbol: u.symbol,
                    originalname: u.originalname,
                    size: u.size,
                    barsCount: u.barsCount,
                    timeRange: u.meta?.timeRange || null,
                    createdAt: u.createdAt,
                    lastUsedAt: u.lastUsedAt
                })),
                usage: { count: usage.count, totalBytes: usage.totalBytes },
                quota: {
                    maxUploads,
                    maxBytes,
                    remainingUploads: Math.max(0, maxUploads - usage.count),
                    remainingBytes: Math.max(0, maxBytes - usage.totalBytes)
                }
            }
        });
    } catch (err) {
        log.error(`[STORAGE] read failed for user ${userId}: ${err.message}`);
        return res.status(500).json({ success: false, error: "STORAGE_READ_FAILED", message: err.message });
    }
});

/**
 * DELETE /api/data/storage/:id
 * Delete an uploaded dataset (soft-delete + file cleanup). Enforces ownership.
 */
router.delete("/storage/:id", async (req, res) => {
    const userId   = req.user.sub;
    const uploadId = String(req.params.id || "").trim();

    if (!uploadId) {
        return res.status(400).json({ success: false, error: "UPLOAD_ID_REQUIRED" });
    }

    try {
        if (!db.hasDbConfig()) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        const pgStore = require("@core/services/pgStore");
        const target = await pgStore.getBacktestUploadForUser(userId, uploadId);
        if (!target) {
            return res.status(404).json({ success: false, error: "NOT_FOUND" });
        }

        await pgStore.softDeleteBacktestUploadForUser(userId, uploadId);

        const fsp = require("fs").promises;
        if (target.symbolPath) {
            try { await fsp.unlink(target.symbolPath); } catch { /* ignore */ }
        }

        return res.json({ success: true });

    } catch (err) {
        log.error(`[STORAGE] delete ${uploadId} failed for user ${userId}: ${err.message}`);
        return res.status(500).json({ success: false, error: "STORAGE_DELETE_FAILED", message: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Candle data — explicitly scoped to an owned account + data connection.
// No process-global provider or cross-account historical cache is used.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/data/candles?accountId=...&connectionId=...&symbol=BTC/USD&timeframe=1h&limit=500
 *
 * Date-range requests are deliberately rejected until the provider contract
 * supports explicit from/to ranges. Providers currently expose a bounded
 * outputsize contract only.
 */
router.get("/candles", async (req, res) => {
    const userId = String(req.user?.sub || "").trim();
    const accountId = String(req.query.accountId || "").trim();
    const connectionId = String(req.query.connectionId || "").trim();
    const symbol = String(req.query.symbol || "").trim().toUpperCase();
    const timeframe = String(req.query.timeframe || "1h").trim();
    const rawLimit = req.query.limit ?? req.query.outputsize;

    res.set("Cache-Control", "no-store");

    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    if (!accountId) return res.status(400).json({ success: false, error: "ACCOUNT_REQUIRED" });
    if (!connectionId) return res.status(400).json({ success: false, error: "CONNECTION_REQUIRED" });
    if (!symbol) return res.status(400).json({ success: false, error: "SYMBOL_REQUIRED" });
    if (req.query.startDate || req.query.endDate) {
        return res.status(400).json({ success: false, error: "DATE_RANGE_NOT_SUPPORTED" });
    }

    let provider = null;
    let timeout = null;
    let controller = null;
    let clientDisconnected = false;
    const onResponseClose = () => {
        if (!res.writableEnded) {
            clientDisconnected = true;
            controller?.abort(new Error("CLIENT_DISCONNECTED"));
        }
    };

    try {
        if (!db.hasDbConfig()) {
            return res.status(503).json({ success: false, error: "ACCOUNT_STORE_UNAVAILABLE" });
        }

        const account = await getAccountRepository().getByAccountId(accountId);
        if (!account || String(account.userId) !== userId) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        if (String(account.status || "").toLowerCase() !== "active") {
            return res.status(409).json({ success: false, error: "ACCOUNT_NOT_ACTIVE" });
        }

        const expectedSettingsVersion = req.query.settingsVersion == null
            ? undefined
            : Number(req.query.settingsVersion);
        if (
            expectedSettingsVersion !== undefined &&
            (!Number.isSafeInteger(expectedSettingsVersion) || expectedSettingsVersion < 1)
        ) {
            return res.status(400).json({ success: false, error: "CONNECTION_VERSION_INVALID" });
        }

        const resolved = await getConnectionRuntimeResolver().resolve({
            accountId,
            connectionId,
            purpose: "data",
            expectedSettingsVersion
        });
        const providerId = resolved.snapshot.connectorType;
        const manifest = ProviderManifest.getManifest(providerId);
        if (!manifest || manifest.axis !== "data" || !providerPluginRegistry.has(providerId)) {
            return res.status(409).json({ success: false, error: "CONNECTION_PROVIDER_UNAVAILABLE" });
        }

        const supportedIntervals = manifest.capabilities.supportedIntervals || [];
        if (!supportedIntervals.includes(timeframe)) {
            return res.status(400).json({
                success: false,
                error: "TIMEFRAME_UNSUPPORTED",
                payload: { supportedIntervals }
            });
        }

        const maxBars = Math.min(
            Number.isFinite(manifest.capabilities.maxBars) ? manifest.capabilities.maxBars : MAX_CANDLE_REQUEST,
            MAX_CANDLE_REQUEST
        );
        const defaultLimit = Math.min(DEFAULT_CANDLE_REQUEST, maxBars);
        const limit = rawLimit == null || rawLimit === "" ? defaultLimit : Number(rawLimit);
        if (!Number.isSafeInteger(limit) || limit < 1) {
            return res.status(400).json({ success: false, error: "CANDLE_LIMIT_INVALID" });
        }
        if (limit > maxBars) {
            return res.status(400).json({
                success: false,
                error: "CANDLE_LIMIT_EXCEEDED",
                payload: { maxAllowed: maxBars }
            });
        }

        controller = new AbortController();
        timeout = setTimeout(() => {
            controller.abort(new Error("HISTORY_FETCH_TIMEOUT"));
        }, CANDLE_FETCH_TIMEOUT_MS);
        timeout.unref?.();
        res.once("close", onResponseClose);

        provider = await providerPluginRegistry.create(providerId, {
            ...resolved.snapshot.config,
            ...resolved.credentials
        });
        await awaitWithAbort(provider.connect(), controller.signal);
        const bars = await awaitWithAbort(
            provider.fetchHistory({
                symbol,
                interval: timeframe,
                outputsize: limit,
                signal: controller.signal
            }),
            controller.signal
        );
        const candles = normalizeCandleBars(bars, symbol, limit);

        if (controller.signal.aborted && controller.signal.reason?.message === "HISTORY_FETCH_TIMEOUT") {
            return res.status(504).json({ success: false, error: "CANDLE_FETCH_TIMEOUT" });
        }
        if (clientDisconnected || res.destroyed) return;

        return res.json({
            success: true,
            payload: candles,
            meta: {
                accountId,
                connectionId,
                providerId,
                settingsVersion: resolved.snapshot.settingsVersion,
                timeframe,
                count: candles.length,
                limit
            }
        });
    } catch (err) {
        if (clientDisconnected || err?.message === "CLIENT_DISCONNECTED" || res.destroyed) return;
        if (controller?.signal.aborted && controller.signal.reason?.message === "HISTORY_FETCH_TIMEOUT") {
            return res.status(504).json({ success: false, error: "CANDLE_FETCH_TIMEOUT" });
        }
        const [status, code] = mapCandleError(err);
        log.error(`[CANDLES] fetch failed for account ${accountId}, connection ${connectionId}: ${code}`);
        return res.status(status).json({ success: false, error: code });
    } finally {
        if (timeout) clearTimeout(timeout);
        res.removeListener("close", onResponseClose);
        if (provider && typeof provider.cleanup === "function") {
            try { await provider.cleanup(); }
            catch { log.warn("[CANDLES] provider cleanup failed"); }
        }
    }
});

/**
 * GET /api/data/symbols?q=BTC
 */
router.get("/symbols", async (req, res) => {
    const q = String(req.query.q || "").trim();
    try {
        // Symbol discovery is provider-specific and is not part of the
        // runtime market-data contract yet. Never fall back to a global provider.
        return res.json({ success: true, payload: [], query: q, capability: "provider-symbol-search-unavailable" });
    } catch (err) {
        return res.status(500).json({ success: false, error: "SYMBOL_SEARCH_FAILED", message: err.message });
    }
});

module.exports = router;