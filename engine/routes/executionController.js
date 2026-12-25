"use strict";

const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");
const runtimeService = require("@core/services/runtimeService");
const loaderFacade = require("@core/core/loader/StrategyLoader");
const stateManager = require("@utils/stateController");
const logger = require("@utils/logger");
const { MODES, TIME } = require("@config/constants");
const { getExecutionModeCapabilities } = require("@core/services/executionModeCapabilities");
const pgStore = require("@core/services/pgStore");
const db = require("@core/services/postgres");
const { TradingAccountRepository } = require("../../packages/corex-gateway/src/account/TradingAccountRepository");
const tradeHistoryService = require("@core/services/tradeHistoryService");
const accountingExecutionService = require("@core/services/accountingExecutionService");
const { resolveFundedCapital } = require("corex-accounting");
const engine = require("@core/core/engine");
const RuntimeRegistry = require("@core/core/runtime/RuntimeRegistry");
const jobWorkerSupervisor = require("@core/services/jobWorkerSupervisor");
const broadcaster = require("@core/services/broadcaster");
const { toScopedId, fromScopedId } = require("@core/services/userScope");

const getUserId = (req) => String(req.user?.sub || "").trim();
const toScopedStrategyId = (req, strategyId) => toScopedId(getUserId(req), strategyId);
const toPublicStrategyId = (req, scopedId) => fromScopedId(getUserId(req), scopedId);

const readCacheCandles = async (basePath, limit = 600) => {
    const candidates = [basePath, `${basePath}.gz`];
    for (const p of candidates) {
        try {
            const raw = await fs.promises.readFile(p);
            const text = p.endsWith(".gz")
                ? zlib.gunzipSync(raw).toString("utf8")
                : raw.toString("utf8");
            const lines = String(text || "").trim().split(/\r?\n/);
            if (lines.length < 2) return [];
            const header = lines[0].split(",").map((h) => String(h || "").trim().toLowerCase());
            const idxTime = header.indexOf("time");
            const idxOpen = header.indexOf("open");
            const idxHigh = header.indexOf("high");
            const idxLow = header.indexOf("low");
            const idxClose = header.indexOf("close");
            const idxVolume = header.indexOf("volume");
            if ([idxTime, idxOpen, idxHigh, idxLow, idxClose].some((idx) => idx < 0)) return [];

            const out = [];
            for (let i = 1; i < lines.length; i += 1) {
                const line = String(lines[i] || "").trim();
                if (!line) continue;
                const cols = line.split(",");
                const time = Number(cols[idxTime]);
                const open = Number(cols[idxOpen]);
                const high = Number(cols[idxHigh]);
                const low = Number(cols[idxLow]);
                const close = Number(cols[idxClose]);
                const volume = idxVolume >= 0 ? Number(cols[idxVolume] || 0) : 0;
                if (!Number.isFinite(time) || ![open, high, low, close].every(Number.isFinite)) continue;
                out.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
            }
            return out.slice(-Math.max(1, Number(limit) || 600));
        } catch (err) {
            if (err?.code === "ENOENT") continue;
            return [];
        }
    }
    return [];
};

/**
 * EXECUTION DOMAIN
 * Handles Tab 3: Run (Live/Paper/Backtest)
 */

// 1. GET ENGINE STATUS
router.get("/status", (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const all = runtimeService.getAllStatus();
    const strategies = Object.values(all)
        .filter((s) => String(s.id || "").startsWith(`${userId}::`))
        .map((s) => ({
            ...s,
            id: toPublicStrategyId(req, s.id),
            name: toPublicStrategyId(req, s.name || s.id)
        }))
        .filter((s) => !!s.id);
    const payload = {};
    strategies.forEach(s => { payload[s.id] = s; });
    res.json({ success: true, payload });
});

router.post("/accounting/inbox/:inboxId/replay", async (req, res) => {
    const role = String(req.user?.role || "").toLowerCase();
    if (role !== "admin") {
        return res.status(403).json({ success: false, error: "FORBIDDEN_ADMIN_ONLY" });
    }
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    if (!db.hasDbConfig()) return res.status(503).json({ success: false, error: "DB_NOT_CONFIGURED" });
    try {
        const result = await accountingExecutionService.requestInboxReplay({
            inboxId: req.params.inboxId,
            requestedBy: userId,
            reason: req.body?.reason,
        });
        return res.status(202).json({ success: true, payload: result });
    } catch (error) {
        const code = error.code || error.message;
        const status = code === "ACCOUNTING_INBOX_DEAD_LETTER_NOT_FOUND" ? 404
            : code === "ACCOUNTING_INBOX_REPLAY_DETAILS_REQUIRED" ? 400
            : 500;
        return res.status(status).json({ success: false, error: code, message: error.message });
    }
});

router.get("/runtimes", (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });

        const feedMetrics = engine.getFeedMetrics();
        const deliveryByRuntime = new Map(
            (feedMetrics?.delivery?.runtimes || []).map((item) => [item.runtimeId, item])
        );

        const payload = RuntimeRegistry.all()
            .filter((entry) => entry.userId === userId)
            .map((entry) => {
                const delivery = deliveryByRuntime.get(entry.runtimeId) || {};
                const strategyName = String(entry.strategyName || "");
                const strategyId = strategyName.startsWith(`${userId}::`)
                    ? strategyName.slice(userId.length + 2)
                    : strategyName;
                return {
                    runtimeId: entry.runtimeId,
                    strategyId: strategyId || entry.strategyName,
                    strategyName: strategyId || entry.strategyName,
                    accountId: entry.accountId || null,
                    dataConnectionId: entry.dataConnectionId || null,
                    dataConnectionSettingsVersion: entry.dataConnectionSnapshot?.settingsVersion || null,
                    symbol: entry.symbol,
                    mode: entry.mode,
                    state: entry.actualState,
                    status: stateManager.getStatus(entry.runtimeId) || entry.actualState,
                    startedAt: Number(entry.startedAt || 0),
                    uptimeSeconds: Math.max(0, Math.floor((Date.now() - Number(entry.startedAt || Date.now())) / 1000)),
                    dataDelivery: {
                        receivedTicks: Number(delivery.receivedTicks || 0),
                        processedTicks: Number(delivery.processedTicks || 0),
                        failedTicks: Number(delivery.failedTicks || 0),
                        lastTickAt: Number(delivery.lastTickAt || 0)
                    }
                };
            });

        return res.json({ success: true, payload });
    } catch (error) {
        logger.error("[RUNTIMES] Failed to list runtimes", { error: error.message });
        return res.status(500).json({ success: false, error: "RUNTIMES_READ_FAILED", message: "Runtime state could not be loaded." });
    }
});

router.get("/ws/diagnostics", (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    return res.json({ success: true, payload: broadcaster.getClientDiagnosticsForUser(userId) });
});

router.get("/admin/runtimes", (req, res) => {
    if (String(req.user?.role || "").toLowerCase() !== "admin") {
        return res.status(403).json({ success: false, error: "FORBIDDEN_ADMIN_ONLY" });
    }
    if (!getUserId(req)) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const payload = RuntimeRegistry.all().map((entry) => ({
        runtimeId: entry.runtimeId,
        userId: entry.userId || null,
        accountId: entry.accountId || null,
        strategyName: entry.strategyName || null,
        symbol: entry.symbol || null,
        mode: entry.mode || null,
        state: entry.actualState || null,
        startedAt: Number(entry.startedAt || 0),
        riskSettingsVersion: entry.riskSettingsSnapshot?.settingsVersion ?? null,
    }));
    return res.json({ success: true, payload });
});

router.get("/telemetry/:id", async (req, res) => {
    try {
        const scopedId = toScopedStrategyId(req, req.params.id);
        if (!scopedId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const instance = loaderFacade.getActiveInstance(scopedId);
        if (!instance) {
            return res.status(404).json({ success: false, error: "STRATEGY_NOT_FOUND" });
        }
        const entry = { instance };

        const barsRaw = Number(req.query?.bars ?? 600);
        const bars = Math.max(10, Math.min(5000, Number.isFinite(barsRaw) ? barsRaw : 600));
        const strategySymbols = Array.isArray(entry.instance.symbols) ? entry.instance.symbols : [];
        const requestedSymbol = String(req.query?.symbol || strategySymbols[0] || "");
        const timeframe = String(entry.instance.timeframe || "1m");
        const dm = entry.instance.dataManager;
        const dmSymbols = dm?.data && typeof dm.data.keys === "function" ? Array.from(dm.data.keys()) : [];
        const dataSymbols = dmSymbols.length > 0 ? dmSymbols : strategySymbols;
        const symbol = (requestedSymbol && dataSymbols.includes(requestedSymbol))
            ? requestedSymbol
            : (dataSymbols[0] || requestedSymbol);
        const store = symbol && dm?.data?.get?.(symbol) ? dm.data.get(symbol) : null;

        let candleSource = "instance";
        const historical = symbol ? (entry.instance.getLookbackWindow?.(symbol) || []) : [];
        const active = store?.activeCandle ? [{ ...store.activeCandle, symbol }] : [];
        let candles = [...historical, ...active]
            .filter((c) => c && Number.isFinite(Number(c.time)))
            .map((c) => ({
                symbol,
                time: Number(c.time),
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
                volume: Number(c.volume || 0)
            }))
            .filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite))
            .sort((a, b) => a.time - b.time)
            .slice(-bars);

        if (candles.length === 0 && symbol) {
            try {
                const safeSym = String(symbol).replace(/[^a-zA-Z0-9-]/g, "-");
                const cacheBasePath = path.resolve(
                    process.cwd(),
                    "data",
                    "cache",
                    `candles_${safeSym}_${timeframe}.csv`
                );
                const cached = await readCacheCandles(cacheBasePath, bars);
                if (Array.isArray(cached) && cached.length > 0) {
                    candles = cached
                        .map((c) => ({
                            symbol,
                            time: Number(c.time),
                            open: Number(c.open),
                            high: Number(c.high),
                            low: Number(c.low),
                            close: Number(c.close),
                            volume: Number(c.volume || 0)
                        }))
                        .filter((c) => Number.isFinite(c.time) && [c.open, c.high, c.low, c.close].every(Number.isFinite))
                        .sort((a, b) => a.time - b.time)
                        .slice(-bars);
                    if (candles.length > 0) candleSource = "cache";
                }
            } catch {
                // best effort fallback only
            }
        }

        const status = stateManager.getStatus(scopedId);
        const meta = loaderFacade.getMeta(scopedId);

        // Phase E: surface live position / unrealized P&L from the broker
        // attached to this runtime, so the dashboard's "engine state" panel
        // (position, unrealizedPnl, lastPrice) is populated without the
        // frontend recomputing anything.
        const runtimes = loaderFacade.getRuntimes(scopedId, scopedId.split("::")[0]);
        const runtimeEntry = runtimes.find((r) => r.symbol === symbol) || runtimes[0] || null;
        const broker = runtimeEntry?.broker || null;
        const marketDataSource = {
            connectionId: runtimeEntry?.dataConnectionId || null,
            connectorType: runtimeEntry?.dataConnectionSnapshot?.connectorType || null,
            settingsVersion: runtimeEntry?.dataConnectionSnapshot?.settingsVersion ?? null,
            sourceId: runtimeEntry?.dataProviderSourceId || null,
            symbol,
            timeframe,
            timestampUnit: "epoch-ms",
            timezone: "UTC"
        };

        let positionSnapshot = { positions: {}, openCount: 0, totalUnrealized: 0 };
        if (broker && typeof broker.getPositionSnapshot === "function") {
            try { positionSnapshot = broker.getPositionSnapshot(symbol); } catch { /* best effort */ }
        }

        const openPosition = symbol ? positionSnapshot.positions?.[symbol] : null;
        const lastPrice = Number(
            store?.activeCandle?.close ??
            candles[candles.length - 1]?.close ??
            0
        );

        return res.json({
            success: true,
            payload: {
                id: req.params.id,
                status,
                symbol,
                symbols: strategySymbols,
                dataSymbols,
                mode: entry.instance.mode || null,
                timeframe,
                lookback: entry.instance.lookback || null,
                maxDataHistory: entry.instance.max_data_history || null,
                params: entry.instance.params || {},
                schema: entry.instance.schema || {},
                api: Array.isArray(entry.instance.__corexApi) ? entry.instance.__corexApi : [],
                dataPoints: meta?.metadata?.dataPoints ?? 0,
                historyPoints: meta?.metadata?.historyPoints ?? 0,
                lookbackCoveragePct: meta?.metadata?.lookbackCoveragePct ?? 0,
                candles,
                candleSource,
                marketDataSource,
                plotSnapshot: typeof entry.instance.plotBuffer?.getPlotSnapshot === "function"
                    ? entry.instance.plotBuffer.getPlotSnapshot()
                    : { series: {}, seriesMetadata: {}, marks: [] },
                activeCandle: store?.activeCandle || null,
                lastTick: entry.instance.lastTick || null,
                position: openPosition ? String(openPosition.side || "FLAT").toUpperCase() : "FLAT",
                unrealizedPnl: Number(positionSnapshot.totalUnrealized || 0),
                lastPrice
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: "TELEMETRY_READ_FAILED", message: err.message });
    }
});

router.get("/history", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const environment = String(req.query?.environment || "PAPER").toUpperCase();
        if (!["PAPER", "LIVE"].includes(environment)) {
            return res.status(400).json({ success: false, error: "INVALID_ENVIRONMENT" });
        }
        const strategyIdRaw = String(req.query?.strategyId || "").trim() || null;
        const strategyId = strategyIdRaw ? toScopedStrategyId(req, strategyIdRaw) : null;
        const symbol = String(req.query?.symbol || "").trim() || null;
        const from = req.query?.from || null;
        const to = req.query?.to || null;
        const limit = Number(req.query?.limit || 2000);

        const brokerSettings = await pgStore.getBrokerSettingsForUser(userId, environment.toLowerCase());
        const initialCapital = Number(
            req.query?.initialCapital ??
            brokerSettings?.initialCash ??
            brokerSettings?.cash ??
            10000
        );

        const payload = await tradeHistoryService.getHistoryReport({
            userId,
            environment,
            strategyId,
            symbol,
            from,
            to,
            limit
        }, { initialCapital });

        if (payload?.meta?.strategyName) {
            const publicId = toPublicStrategyId(req, payload.meta.strategyName);
            if (publicId) payload.meta.strategyName = publicId;
        }
        if (Array.isArray(payload?.trades)) {
            payload.trades = payload.trades.map((t) => ({
                ...t,
                strategyId: toPublicStrategyId(req, t?.strategyId) || t?.strategyId
            }));
        }
        if (Array.isArray(payload?.fills)) {
            payload.fills = payload.fills.map((f) => ({
                ...f,
                strategyId: toPublicStrategyId(req, f?.strategyId) || f?.strategyId
            }));
        }

        return res.json({ success: true, payload });
    } catch (err) {
        return res.status(500).json({ success: false, error: "HISTORY_READ_FAILED", message: err.message });
    }
});

router.post("/ops/reconcile", async (req, res) => {
    const db = require("@core/services/postgres");
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!db.hasDbConfig()) return res.status(503).json({ success: false, error: "DB_NOT_CONFIGURED" });
        const maxAgeSec = Math.max(30, Math.min(86400, Number(req.body?.maxAgeSec || req.query?.maxAgeSec || 300)));
        const dryRun = req.body?.dryRun === true;

        const selectSql = `
            SELECT id, strategy_name, symbol, status, created_at
            FROM orders o
            WHERE o.user_id = $1
              AND o.environment = 'LIVE'
              AND o.status IN ('PENDING', 'SENT')
              AND o.created_at < NOW() - ($2::int * interval '1 second')
              AND NOT EXISTS (SELECT 1 FROM order_fills f WHERE f.order_id = o.id)
            ORDER BY o.created_at ASC
            LIMIT 2000
        `;
        const preview = await db.query(selectSql, [userId, maxAgeSec]);
        const rows = preview.rows || [];
        if (dryRun) {
            return res.json({
                success: true,
                payload: {
                    dryRun: true,
                    thresholdSec: maxAgeSec,
                    staleCount: rows.length,
                    sample: rows.slice(0, 200).map((row) => ({
                        ...row,
                        strategy_name: toPublicStrategyId(req, row.strategy_name) || row.strategy_name
                    }))
                }
            });
        }

        if (rows.length === 0) {
            return res.json({
                success: true,
                payload: {
                    dryRun: false,
                    thresholdSec: maxAgeSec,
                    staleCount: 0,
                    updatedCount: 0,
                    updated: []
                }
            });
        }

        const updated = await db.query(
            `UPDATE orders o
             SET status = 'TIMEOUT'
             WHERE o.user_id = $2
               AND o.id = ANY($1::uuid[])
             RETURNING id, strategy_name, symbol, status, created_at`,
            [rows.map((r) => r.id), userId]
        );
        const updatedRows = (updated.rows || []).map((row) => ({
            ...row,
            strategy_name: toPublicStrategyId(req, row.strategy_name) || row.strategy_name
        }));

        return res.json({
            success: true,
            payload: {
                dryRun: false,
                thresholdSec: maxAgeSec,
                staleCount: rows.length,
                updatedCount: updated.rowCount || 0,
                updated: updatedRows
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: "EXECUTION_RECONCILE_FAILED", message: err.message });
    }
});

router.get("/history/snapshots", async (req, res) => {
    const db = require("@core/services/postgres");
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!db.hasDbConfig()) return res.status(503).json({ success: false, error: "DB_NOT_CONFIGURED" });
        const environment = String(req.query?.environment || "PAPER").toUpperCase();
        if (!["PAPER", "LIVE"].includes(environment)) {
            return res.status(400).json({ success: false, error: "INVALID_ENVIRONMENT" });
        }
        const strategyIdRaw = String(req.query?.strategyId || "").trim() || null;
        const strategyId = strategyIdRaw ? toScopedStrategyId(req, strategyIdRaw) : null;
        const symbol = String(req.query?.symbol || "").trim().toUpperCase() || null;
        const limitRaw = Number(req.query?.limit || 120);
        const limit = Math.max(1, Math.min(1000, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 120));

        const values = [userId, environment];
        const clauses = ["o.user_id = $1", "o.environment = $2", "f.id IS NOT NULL"];
        if (strategyId) {
            values.push(strategyId);
            const idx = values.length;
            clauses.push(`(
                LOWER(COALESCE(o.strategy_name, '')) = LOWER($${idx})
                OR LOWER(COALESCE(o.strategy_id::text, '')) = LOWER($${idx})
            )`);
        }
        if (symbol) {
            values.push(symbol);
            clauses.push(`UPPER(o.symbol) = $${values.length}`);
        }
        values.push(limit);
        const whereSql = `WHERE ${clauses.join(" AND ")}`;
        const limitPlaceholder = `$${values.length}`;

        const sql = `
            SELECT
                COALESCE(NULLIF(o.strategy_name, ''), o.strategy_id::text, 'UNKNOWN') AS strategy_id,
                UPPER(o.symbol) AS symbol,
                date_trunc('day', COALESCE(f.filled_at, o.created_at)) AS bucket_day,
                MIN(COALESCE(f.filled_at, o.created_at)) AS from_ts,
                MAX(COALESCE(f.filled_at, o.created_at)) AS to_ts,
                COUNT(*)::int AS fills_count
            FROM orders o
            LEFT JOIN order_fills f ON f.order_id = o.id
            ${whereSql}
            GROUP BY 1, 2, 3
            ORDER BY bucket_day DESC, to_ts DESC
            LIMIT ${limitPlaceholder}
        `;
        const { rows } = await db.query(sql, values);
        const payload = (rows || []).map((r) => {
            const scopedStrategy = String(r.strategy_id || "UNKNOWN");
            const strategy = toPublicStrategyId(req, scopedStrategy) || scopedStrategy;
            const sym = String(r.symbol || "");
            const fromTs = new Date(r.from_ts).toISOString();
            const toTs = new Date(r.to_ts).toISOString();
            const day = new Date(r.bucket_day).toISOString().slice(0, 10);
            return {
                id: `${environment}_${strategy}_${sym}_${day}`.replace(/[^a-zA-Z0-9_.:-]/g, "_"),
                environment,
                strategyId: strategy,
                symbol: sym,
                day,
                from: fromTs,
                to: toTs,
                fillsCount: Number(r.fills_count || 0)
            };
        });
        return res.json({ success: true, payload });
    } catch (err) {
        return res.status(500).json({ success: false, error: "HISTORY_SNAPSHOTS_FAILED", message: err.message });
    }
});

router.delete("/history", async (req, res) => {
    const db = require("@core/services/postgres");
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!db.hasDbConfig()) return res.status(503).json({ success: false, error: "DB_NOT_CONFIGURED" });

        const environment = String(req.query?.environment || "PAPER").toUpperCase();
        if (!["PAPER", "LIVE"].includes(environment)) {
            return res.status(400).json({ success: false, error: "INVALID_ENVIRONMENT" });
        }
        const strategyId = String(req.query?.strategyId || "").trim() || null;
        const symbol = String(req.query?.symbol || "").trim().toUpperCase() || null;
        const from = req.query?.from ? new Date(req.query.from) : null;
        const to = req.query?.to ? new Date(req.query.to) : null;
        const clauses = ["user_id = $1", "environment = $2"];
        const values = [userId, environment];

        if (strategyId) {
            values.push(strategyId);
            const idx = values.length;
            clauses.push(`(
                LOWER(COALESCE(strategy_name, '')) = LOWER($${idx})
                OR LOWER(COALESCE(strategy_id::text, '')) = LOWER($${idx})
            )`);
        }
        if (symbol) {
            values.push(symbol);
            clauses.push(`UPPER(symbol) = $${values.length}`);
        }
        if (from instanceof Date && Number.isFinite(from.getTime())) {
            values.push(from.toISOString());
            clauses.push(`created_at >= $${values.length}::timestamptz`);
        }
        if (to instanceof Date && Number.isFinite(to.getTime())) {
            values.push(to.toISOString());
            clauses.push(`created_at <= $${values.length}::timestamptz`);
        }

        const whereSql = `WHERE ${clauses.join(" AND ")}`;

        const result = await db.withTransaction(async (tx) => {
            const idsRes = await tx.query(
                `SELECT id FROM orders ${whereSql}`,
                values
            );
            const ids = idsRes.rows.map((r) => r.id);
            if (ids.length === 0) return { ordersDeleted: 0, fillsDeleted: 0 };

            const fills = await tx.query(
                "DELETE FROM order_fills WHERE order_id = ANY($1::uuid[])",
                [ids]
            );
            const orders = await tx.query(
                "DELETE FROM orders WHERE id = ANY($1::uuid[])",
                [ids]
            );
            return { ordersDeleted: orders.rowCount || 0, fillsDeleted: fills.rowCount || 0 };
        });

        return res.json({ success: true, payload: result });
    } catch (err) {
        return res.status(500).json({ success: false, error: "HISTORY_DELETE_FAILED", message: err.message });
    }
});

// 2. DEPLOY STRATEGY (OFFLINE -> ACTIVE)
router.post("/start/:id", async (req, res) => {
    try {
        const { id: rawId } = req.params;
        const id = toScopedStrategyId(req, rawId);
        if (id === "undefined" || !id) {
            return res.status(400).json({ success: false, error: "Strategy ID is required" });
        }
        const { mode, params, timeframe, symbol, dataConnectionId, dataConnectionSettingsVersion } = req.body;
        const normalizedMode = String(mode || MODES.PAPER).toUpperCase();
        if (![MODES.PAPER, MODES.LIVE].includes(normalizedMode)) {
            return res.status(400).json({ success: false, error: `INVALID_MODE: ${normalizedMode}` });
        }
        if (normalizedMode === MODES.LIVE) {
            return res.status(409).json({
                success: false,
                error: "LIVE_EXECUTION_NOT_READY",
                message: "Live execution remains disabled until an account-bound broker adapter is validated."
            });
        }

        const userId = getUserId(req);
        if (!userId || !db.hasDbConfig()) {
            return res.status(503).json({ success: false, error: "TRADING_ACCOUNT_SERVICE_UNAVAILABLE" });
        }
        const accountRepository = new TradingAccountRepository({ pool: db.getPool() });
        const requestedAccountId = String(req.body?.accountId || "").trim();
        const account = requestedAccountId
            ? await accountRepository.getByAccountId(requestedAccountId)
            : await accountRepository.getDefaultForUser(userId, "paper");
        if (!account || account.userId !== userId || account.status !== "active") {
            return res.status(400).json({ success: false, error: "PAPER_ACCOUNT_REQUIRED", message: "Select an active paper account owned by this user." });
        }
        if (account.type !== "paper") {
            return res.status(400).json({ success: false, error: "ACCOUNT_MODE_MISMATCH", message: "PAPER execution requires a paper account." });
        }
        const normalizedDataConnectionId = String(dataConnectionId || "").trim();
        const normalizedDataConnectionVersion = Number(dataConnectionSettingsVersion);
        if (!normalizedDataConnectionId || !Number.isInteger(normalizedDataConnectionVersion) || normalizedDataConnectionVersion <= 0) {
            return res.status(400).json({
                success: false,
                error: "DATA_CONNECTION_REQUIRED",
                message: "Select an account-owned market-data connection and its immutable settings version before starting PAPER.",
            });
        }

        // Funding eligibility is independent of live mark-to-market valuation.
        // A funded account may start while valuation is stale; the broker's
        // margin gate still rejects new exposure until usable marks are fresh.
        let accountSnapshot;
        try {
            accountSnapshot = await accountingExecutionService.getAccountSnapshot({
                userId,
                tradingAccountId: account.accountId,
                mode: "PAPER",
                leverage: "1",
            });
        } catch (baselineError) {
            logger.warn("Unable to establish PAPER runtime risk baseline", {
                accountId: account.accountId,
                errorCode: baselineError.code || "ACCOUNTING_SNAPSHOT_READ_FAILED",
            });
            return res.status(503).json({
                success: false,
                error: "ACCOUNT_RISK_BASELINE_UNAVAILABLE",
                message: "CoreX could not read the selected account's authoritative equity. No runtime was started.",
            });
        }
        const fundedCapital = resolveFundedCapital(accountSnapshot);
        if (fundedCapital === null) {
            return res.status(409).json({
                success: false,
                error: "PAPER_ACCOUNT_NOT_FUNDED",
                message: "The selected PAPER account needs a positive funded cash allocation before a runtime can start.",
            });
        }

        const normalizedTf = String(timeframe || TIME.DEFAULT_TIMEFRAMES[0]);
        const requestedSymbol = String(symbol || req.query.symbol || "").trim();
        const result = await runtimeService.startStrategy(id, {
            mode: normalizedMode,
            accountId: account.accountId,
            userId,
            timeframe: normalizedTf,
            symbol: requestedSymbol || undefined,
            dataConnectionId: normalizedDataConnectionId,
            dataConnectionSettingsVersion: normalizedDataConnectionVersion,
            initialCash: String(fundedCapital),
            params: params || {}
        });
        if (!result || !result.ok) {
            const reason = (result && result.reason) || "Unknown startup failure";
            const status = (reason === "START_IN_PROGRESS" ||
                reason === "STRATEGY_BEING_DELETED" ||
                reason === "START_BLOCKED_CLEANUP_PENDING" ||
                reason === "START_CANCELLED" ||
                reason === "PAPER_ACCOUNT_NOT_FUNDED") ? 409
                : (reason === "TRADING_ACCOUNT_REQUIRED" ||
                   reason === "AUTHENTICATED_USER_REQUIRED" ||
                   reason === "TRADING_ACCOUNT_NOT_FOUND_OR_NOT_OWNED" ||
                   reason === "DATA_CONNECTION_ACCOUNT_REQUIRED" ||
                   reason === "DATA_CONNECTION_REQUIRED" ||
                   reason === "DATA_PROVIDER_REALTIME_UNSUPPORTED") ? 400
                : reason === "RUNTIME_PERSISTENCE_FAILED" ? 503
                : reason.startsWith("CONNECTION_") ? 400
                : reason.includes("not found") ? 404
                : 500;
            return res.status(status).json({ success: false, error: "START_FAILED", message: reason });
        }
        logger.info(`Execution request processed for [${rawId}] in mode: ${normalizedMode}`, { timeframe: normalizedTf });
        // Return the real runtimeId so the UI can track this exact instance
        // (the runtimeId is composite: userId::strategy::SYMBOL::MODE).
        res.json({
            success: true,
            message: `Run initiated for ${rawId}. Engine handover in progress...`,
            payload: {
                runtimeId: result.runtimeId,
                accountId: account.accountId,
                mode: result.mode,
                symbol: result.symbol,
                dataConnectionId: result.dataConnectionId || null,
                alreadyRunning: !!result.alreadyRunning,
                params: result.params || {}
            }
        });
    } catch (err) {
        const code = String(err?.code || "");
        const status = (code === "DATA_CONNECTION_REQUIRED" ||
            code === "DATA_CONNECTION_SELECTION_REQUIRED" ||
            code === "DATA_CONNECTION_NOT_FOUND" ||
            code === "DATA_CONNECTION_AXIS_MISMATCH" ||
            code === "DATA_CONNECTION_LOOKUP_FAILED" ||
            code.startsWith("CONNECTION_")) ? 400
            : err.message.includes("not supported") || err.message.includes("declares no symbols") ? 400
            : err.message.includes("not found") ? 404
            : 500;
        res.status(status).json({ success: false, error: "START_FAILED", message: err.message, ...(code ? { reason: code } : {}) });
    }
});

// 3. TERMINATE STRATEGY (ACTIVE -> OFFLINE)
router.post("/stop/:id", async (req, res) => {
    try {
        const { id: rawId } = req.params;
        const id = toScopedStrategyId(req, rawId);
        if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
        // Allow an explicit runtimeId to be passed in the body (composite
        // userId::strategy::SYMBOL::MODE) for surgical single-instance stops.
        const explicitRuntimeId = req.body && req.body.runtimeId ? String(req.body.runtimeId) : null;
        // Only an explicit stop request reaches this route. Logout, account
        // switching and WebSocket disconnects never call stop.
        const ok = await runtimeService.stopStrategy(id, {
            ...(explicitRuntimeId ? { runtimeId: explicitRuntimeId } : {}),
            userId: getUserId(req) || undefined,
            source: "api_explicit_stop"
        });
        if (!ok) return res.status(404).json({ success: false, error: "STRATEGY_NOT_RUNNING", message: `No active runtime found for ${rawId}` });
        res.json({ success: true, message: `Stop signal processed for ${rawId}. Connections closing.` });
    } catch (err) {
        res.status(500).json({ success: false, error: "STOP_FAILED", message: err.message });
    }
});

// 3b. RESTART STRATEGY (reload code + preserve desired runtime state)
router.post("/restart/:id", async (req, res) => {
    try {
        const { id: rawId } = req.params;
        const id = toScopedStrategyId(req, rawId);
        if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
        await runtimeService.restartStrategy(id);
        res.json({ success: true, message: `Restart sequence completed for ${rawId}.` });
    } catch (err) {
        const status = err.message.includes("not found") ? 404 : 500;
        res.status(status).json({ success: false, error: "RESTART_FAILED", message: err.message });
    }
});

// 4. REAL-TIME PARAM TUNING
router.patch("/params/:id", async (req, res) => {
    try {
        const id = toScopedStrategyId(req, req.params.id);
        if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
        const { params } = req.body;
        if (!params || typeof params !== "object") {
            return res.status(400).json({ success: false, error: "INVALID_PARAMS" });
        }
        const result = await runtimeService.patchParams(id, params);
        if (result && result.success === false) {
            return res.status(400).json(result);
        }
        res.json({ success: true, ...result });
    } catch (err) {
        const status = err.message.includes("not found") ? 404 : 500;
        res.status(status).json({ success: false, error: "PATCH_PARAMS_FAILED", message: err.message });
    }
});

router.get("/config", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const persisted = await pgStore.getSystemSettingsForUser(userId);
        const payload = persisted?.payload || {};
        const run = payload.run && typeof payload.run === "object" ? payload.run : {};
        const capabilities = getExecutionModeCapabilities();
        const timeframes = Array.isArray(run.timeframes) && run.timeframes.length > 0
            ? run.timeframes
            : TIME.DEFAULT_TIMEFRAMES;
        const requestedTimeframe = String(run.defaultTimeframe || timeframes[0]);

        res.json({
            success: true,
            payload: {
                modes: capabilities.availableModes,
                defaultMode: capabilities.defaultMode,
                disabledModes: capabilities.disabledModes,
                timeframes,
                defaultTimeframe: timeframes.includes(requestedTimeframe) ? requestedTimeframe : timeframes[0]
            }
        });
    } catch {
        res.status(500).json({ success: false, error: "RUN_CONFIG_READ_FAILED" });
    }
});

// 5. RESTORE DEFAULT PARAMS
router.post("/params/:id/reset", async (req, res) => {
    try {
        const { id: rawId } = req.params;
        const id = toScopedStrategyId(req, rawId);
        if (!id) return res.status(400).json({ success: false, error: "INVALID_ID" });
        const result = await runtimeService.resetParams(id);
        res.json({ success: true, ...result });
    } catch (err) {
        const status = err.message.includes("not found") ? 404 : 500;
        res.status(status).json({ success: false, error: "RESET_PARAMS_FAILED", message: err.message });
    }
});

// GET DATASET METADATA for running strategy
router.get("/dataset/:id", (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        
        const scopedId = toScopedStrategyId(req, req.params.id);
        const instance = loaderFacade.getActiveInstance(scopedId);

        if (!instance) {
            return res.status(404).json({ success: false, error: "STRATEGY_NOT_FOUND" });
        }

        // Extract dataset information from the running strategy
        const dm = instance.dataManager;
        const dataSymbols = dm?.data && typeof dm.data.keys === "function"
            ? Array.from(dm.data.keys())
            : [];

        // Get dataset metadata from dataManager if available
        const datasetMeta = instance.datasetMeta || {};

        const payload = {
            symbols: instance.symbols || dataSymbols || [],
            timeframe: instance.timeframe || null,
            lookback: instance.lookback || null,
            mode: instance.mode || null,
            datasetName: datasetMeta.name || "Default Dataset",
            datasetId: datasetMeta.id || "N/A",
            uploadedAt: datasetMeta.uploadedAt || null,
            recordCount: datasetMeta.recordCount || 0,
            dateRange: datasetMeta.dateRange || { start: null, end: null },
            source: datasetMeta.source || "auto"
        };

        return res.json({ success: true, payload });
    } catch (err) {
        logger.error(`Failed to get dataset metadata: ${err.message}`);
        res.status(500).json({ success: false, error: "DATASET_FETCH_FAILED", message: err.message });
    }
});

module.exports = router;
