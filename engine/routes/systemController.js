"use strict";

const express = require("express");
const router = express.Router();
const os = require("os");
const { bus, EVENTS } = require("@events/bus");
const runtimeService = require("@core/services/runtimeService");
const { getMarketStatus, marketConnectivityLabel } = require("@core/services/marketStatus");
const broadcaster = require("@core/services/broadcaster");
const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const brokerPersistence = require("@core/services/brokerPersistence");
const configService = require("@core/services/configService");
const integrationRuntime = require("@core/services/integrationRuntime");
const engine = require("@core/core/engine");
const { runHealthCheck } = require("@core/services/healthCheck");
const logger = require("@utils/logger");
const { MODES, TIME } = require("@config/constants");
const { getExecutionModeCapabilities, assertExecutionModeAvailable } = require("@core/services/executionModeCapabilities");
const secretsVault = require("@core/services/secretsVault");
const { requireAdmin } = require("@core/middleware/roleGuard");
const RuntimeRegistry = require("@core/core/runtime/RuntimeRegistry");
const jobWorkerSupervisor = require("@core/services/jobWorkerSupervisor");
const dataCuller = require("@core/services/dataCuller");

const SECRET_REDACTED = "<redacted>";

const getAtPath = (obj, path) => {
    const parts = String(path || "").split(".").filter(Boolean);
    let cur = obj;
    for (const p of parts) {
        if (!cur || typeof cur !== "object") return undefined;
        cur = cur[p];
    }
    return cur;
};

const setAtPath = (obj, path, value) => {
    const parts = String(path || "").split(".").filter(Boolean);
    if (!parts.length) return false;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i += 1) {
        const k = parts[i];
        if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
        cur = cur[k];
    }
    cur[parts[parts.length - 1]] = value;
    return true;
};

let lastCpuUsage = process.cpuUsage();
let lastCpuTime = Date.now();

// getMarketStatus and marketConnectivityLabel moved to engine/services/marketStatus.js

const getUserId = (req) => String(req.user?.sub || "").trim();
const normalizeConnector = (raw) => {
    if (!raw || typeof raw !== "object") return null;
    const receiverId = raw.receiverId || raw.receiver_id || null;
    const terminalId = raw.terminalId || raw.terminal_id || null;
    const accountId = raw.accountId || raw.account_id || null;
    const provider = raw.provider || null;
    if (!receiverId && !terminalId && !accountId) return null;
    return {
        receiverId: receiverId ? String(receiverId).trim() : null,
        terminalId: terminalId ? String(terminalId).trim() : null,
        accountId: accountId ? String(accountId).trim() : null,
        provider: provider ? String(provider).trim() : null
    };
};
const connectorKey = (connector) => {
    if (!connector) return null;
    if (connector.receiverId) return `receiver:${connector.receiverId}`;
    if (connector.terminalId) return `terminal:${connector.terminalId}${connector.accountId ? `:${connector.accountId}` : ""}`;
    if (connector.accountId) return `account:${connector.accountId}`;
    return null;
};

/**
 * SYSTEM & ACCOUNT DOMAIN
 * Handles Tab 1: Home (Pulse) and Tab 6: Settings/Account
 */

// 1. GET SYSTEM HEARTBEAT (For Home Tab "Traffic Lights")
router.get("/heartbeat", async (req, res) => {
    const uptime = process.uptime();
    const memory = process.memoryUsage();
    const cores = os.cpus()?.length || 1;

    const currentCpuUsage = process.cpuUsage();
    const currentTime = Date.now();
    const cpuUsageDelta = process.cpuUsage(lastCpuUsage);
    const timeDelta = (currentTime - lastCpuTime) * 1000;
    const processCpuPct = timeDelta > 0 ? ((cpuUsageDelta.user + cpuUsageDelta.system) / timeDelta) * 100 : 0;

    lastCpuUsage = currentCpuUsage;
    lastCpuTime = currentTime;

    const load = os.loadavg()[0] || 0;
    const systemCpuPct = (load / cores) * 100;
    const cpuPct = Math.min(100, Math.max(0, systemCpuPct > 0 ? systemCpuPct : (processCpuPct / cores)));

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const ramPct = totalMem > 0 ? (usedMem / totalMem) * 100 : 0;

    const marketStatus = getMarketStatus({ userId: getUserId(req) || undefined });

    let dbStatus = "DISABLED";
    if (db.hasDbConfig()) {
        try {
            await db.query("SELECT 1");
            dbStatus = "CONNECTED";
        } catch {
            dbStatus = "DISCONNECTED";
        }
    }
    const workerStatus = jobWorkerSupervisor.isRunning() ? "CONNECTED" : "OFFLINE";

    res.json({
        success: true,
        payload: {
            status: "OPERATIONAL",
            uptime: `${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m`,
            uptimeSeconds: Math.floor(uptime),
            db: dbStatus,
            worker: workerStatus,
            resources: {
                cpu: load.toFixed(2),
                cpuPct: cpuPct.toFixed(1),
                ram: `${(memory.heapUsed / 1024 / 1024).toFixed(2)} MB`,
                ramUsedMb: (usedMem / 1024 / 1024).toFixed(0),
                ramTotalMb: (totalMem / 1024 / 1024).toFixed(0),
                ramPct: ramPct.toFixed(1)
            },
            connectivity: {
                marketData: marketConnectivityLabel(marketStatus),
                marketDataDetail: marketStatus,
                latency: marketStatus.lastLatency || 0
            }
        }
    });
});

// Feed metrics & health telemetry
router.get("/feed/metrics", (req, res) => {
    try {
        const marketStatus = getMarketStatus({ userId: getUserId(req) || undefined });
        const brokerInfo = {
            provider: marketStatus.provider || "No active runtime provider",
            source: marketStatus.source || "runtime-provider-instances",
            connected: !!marketStatus.connected,
            websocketEnabled: !!marketStatus.websocketEnabled,
            state: marketConnectivityLabel(marketStatus),
            lastLatency: Number(marketStatus.lastLatency || 0),
            reconnectAttempts: Number(marketStatus.reconnectAttempts || 0),
            nextReconnectAt: Number(marketStatus.nextReconnectAt || 0),
            lastDisconnectAt: Number(marketStatus.lastDisconnectAt || 0),
            lastDisconnectReason: marketStatus.lastDisconnectReason || null,
            lastError: marketStatus.lastError || null,
            lastClose: marketStatus.lastClose || null,
            lastConnectedAt: Number(marketStatus.lastConnectedAt || 0),
            connectionAttempts: Number(marketStatus.connectionAttempts || 0),
            symbols: Array.isArray(marketStatus.symbols) ? marketStatus.symbols : [],
            providers: Array.isArray(marketStatus.providers) ? marketStatus.providers : [],
            runtimeStatuses: Array.isArray(marketStatus.runtimeStatuses) ? marketStatus.runtimeStatuses : []
        };

        const engineMetrics = engine.getFeedMetrics();

        res.json({
            success: true,
            payload: {
                broker: brokerInfo,
                engine: engineMetrics
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "FEED_METRICS_FAILED", message: err.message });
    }
});

// Data Culler diagnostics are restricted to administrators. Successful periodic
// cycles are debug-level; failures remain visible at warning/error level.
router.get("/maintenance/data-culler", requireAdmin, (_req, res) => {
    return res.json({ success: true, payload: dataCuller.getStatus() });
});

// Control Gates: DB + MT5 + Strategy Hash Integrity
router.get("/health/control-gates", async (req, res) => {
    try {
        const report = await runHealthCheck();
        const soft = String(req.query?.soft || "").trim().toLowerCase() === "true";
        const status = report.ok || soft ? 200 : 503;
        res.status(status).json({ success: report.ok, payload: report });
    } catch (err) {
        res.status(500).json({ success: false, error: "HEALTH_CHECK_FAILED", message: err.message });
    }
});

const getBrokerByMode = (mode = "paper", userId = undefined) =>
    runtimeService.getBrokerForMode(mode, userId);

const normalizeMode = (mode = "paper") => (String(mode || "paper").toLowerCase() === "live" ? "live" : "paper");

router.get("/account/modes", async (req, res) => {
    const capabilities = getExecutionModeCapabilities();
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const persisted = await pgStore.getSystemSettingsForUser(userId);
        const requestedMode = normalizeMode(persisted?.payload?.ui?.activeAccountMode || "paper");
        return res.json({
            success: true,
            payload: {
                active: requestedMode === "live" ? "paper" : requestedMode,
                available: capabilities.availableModes.map((mode) => mode.toLowerCase()),
                disabled: capabilities.disabledModes.map((entry) => ({
                    mode: entry.mode.toLowerCase(),
                    reasonCode: entry.reasonCode
                }))
            }
        });
    } catch {
        return res.json({
            success: true,
            payload: {
                active: "paper",
                available: capabilities.availableModes.map((mode) => mode.toLowerCase()),
                disabled: capabilities.disabledModes.map((entry) => ({
                    mode: entry.mode.toLowerCase(),
                    reasonCode: entry.reasonCode
                }))
            }
        });
    }
});

router.patch("/account/mode", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        let mode;
        try {
            mode = assertExecutionModeAvailable(req.body?.mode || "paper").toLowerCase();
        } catch (error) {
            const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
            return res.status(status).json({
                success: false,
                error: error.code,
                payload: getExecutionModeCapabilities()
            });
        }
        const existing = await pgStore.getSystemSettingsForUser(userId);
        const payload = existing?.payload && typeof existing.payload === "object" ? existing.payload : {};
        const next = {
            ...payload,
            ui: {
                ...(payload.ui || {}),
                activeAccountMode: mode
            }
        };
        await pgStore.upsertSystemSettingsForUser(userId, next);
        await configService.refresh();
        bus.emit(EVENTS.SYSTEM.CONFIG_REFRESH, { source: "api.account.mode", updated: { activeAccountMode: mode } });
        const capabilities = getExecutionModeCapabilities();
        res.json({
            success: true,
            payload: {
                active: mode,
                available: capabilities.availableModes.map((value) => value.toLowerCase()),
                disabled: capabilities.disabledModes.map((entry) => ({
                    mode: entry.mode.toLowerCase(),
                    reasonCode: entry.reasonCode
                }))
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_MODE_UPDATE_FAILED" });
    }
});

// 2. ACCOUNT BALANCES (For Account Tab)
router.get("/account/:mode/balance", async (req, res) => {
    try {
        const mode = String(req.params.mode || "").toLowerCase();
        const userId = getUserId(req);

        // FIX 5: Check RuntimeRegistry first for live broker data
        const allRuntimes = RuntimeRegistry.forUser(userId);
        const activeEntry = allRuntimes?.find(e => String(e.mode || "").toLowerCase() === mode);
        
        if (activeEntry && activeEntry.broker) {
            // Strategy is running — get live data from the active broker
            let snapshot = activeEntry.broker.getAccountSnapshot();
            return res.json({ success: true, payload: snapshot });
        }

        // Fallback: get from broker store (DB or static instance)
        const broker = getBrokerByMode(mode, userId);
        if (!broker) return res.status(501).json({ success: false, error: "BROKER_NOT_AVAILABLE" });
        let snapshot = broker.getAccountSnapshot();
        res.json({ success: true, payload: snapshot });
    } catch (err) {
        res.status(500).json({ success: false, error: "Broker unreachable" });
    }
});

// NOTE: Removed paramless /account/balance route — callers must use /account/:mode/balance

// PAPER ACCOUNT SETTINGS
/**
 * PATCH /account/:mode/settings
 * 
 * UPDATE BROKER SETTINGS (Cash, Config)
 * 
 * INTEGRATION FLOW (Event-Driven Persistence):
 * ==============================================
 * 1. Client sends PATCH with { cash, config, ...}
 * 2. Route calls broker.setCash(val) and broker.updateConfig(config)
 * 3. Broker methods update internal state and call this._emitBrokerState()
 * 4. _emitBrokerState() emits EVENTS.BROKER.STATE_CHANGED
 * 5. brokerPersistence service listens and persists to database
 * 6. Route returns response immediately (persistence continues async)
 * 
 * KEY POINT: Broker methods emit events; brokerPersistence service
 * listens and writes to DB. Route doesn't call pgStore directly.
 * 
 * FALLBACK: If event emission fails, route can call
 * brokerPersistence.persistBrokerSettings() directly.
 * 
 * See: docs/BROKER_PERSISTENCE_INTEGRATION.md
 * See: examples/IntegratedStrategy.js
 */
router.patch("/account/:mode/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        let mode;
        try {
            mode = assertExecutionModeAvailable(req.params.mode).toLowerCase();
        } catch (error) {
            const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
            return res.status(status).json({
                success: false,
                error: error.code,
                payload: getExecutionModeCapabilities()
            });
        }
        const broker = getBrokerByMode(mode, userId);
        if (!broker) return res.status(501).json({ success: false, error: "BROKER_NOT_AVAILABLE" });
        const { cash, initialCash, config, seed } = req.body || {};

        // Call broker methods — each emits EVENTS.BROKER.STATE_CHANGED
        // brokerPersistence service listens automatically
        if (config && typeof config === "object") {
            // broker.updateConfig() emits event with config payload
            const next = { ...config };
            broker.updateConfig(next);
        }
        if (cash != null || seed != null) {
            // broker.setCash() emits event with cash payload
            const val = (cash ?? seed);
            const ok = broker.setCash(val);
            if (!ok) return res.status(400).json({ success: false, error: "INVALID_CASH" });
        }
        if (initialCash != null || seed != null) {
            // broker.setInitialCash() emits event with initialCash payload
            const val = (initialCash ?? seed);
            const ok = broker.setInitialCash(val);
            if (!ok) return res.status(400).json({ success: false, error: "INVALID_INITIAL_CASH" });
        }
        const snapshot = broker.getAccountSnapshot();
        
        // FALLBACK: Direct persistence call (if event emission failed)
        // In normal cases, broker methods above already triggered persistence
        // This is just a safety net; it won't duplicate because events
        // have already been fired and handled
        try {
            bus.emit(EVENTS.BROKER.STATE_CHANGED, {
                userId,
                mode,
                payload: {
                    cash: snapshot.cash,
                    initialCash: snapshot.initialCash,
                    config: snapshot.config || {}
                }
            });
        } catch (err) {
            // If event emission fails, persist directly
            await brokerPersistence.persistBrokerSettings(userId, mode, {
                cash: snapshot.cash,
                initialCash: snapshot.initialCash,
                config: snapshot.config || {}
            });
        }
        res.json({ success: true, payload: snapshot });
    } catch (err) {
        res.status(500).json({ success: false, error: "UPDATE_FAILED" });
    }
});

// NOTE: Removed paramless /account/settings route — callers must use /account/:mode/settings

/**
 * POST /account/:mode/reset
 * 
 * RESET BROKER ACCOUNT TO INITIAL STATE
 * 
 * INTEGRATION FLOW (Event-Driven Persistence):
 * ==============================================
 * 1. Client sends POST with { initialCash }
 * 2. Route calls broker.resetAccount(initialCash)
 * 3. Broker method resets all trades/positions and calls _emitBrokerState()
 * 4. _emitBrokerState() emits EVENTS.BROKER.STATE_CHANGED
 * 5. brokerPersistence service listens and persists to database
 * 6. Route also calls brokerPersistence.persistBrokerSettings() as safety net
 * 7. Route returns response immediately
 * 
 * KEY POINT: Broker.resetAccount() already emits the event in step 4.
 * The explicit brokerPersistence.persistBrokerSettings() call in step 6
 * is just a fallback to ensure persistence (won't duplicate if event fired).
 * 
 * See: docs/BROKER_PERSISTENCE_INTEGRATION.md
 * See: docs/PERSISTENCE_FLOW.md
 */
router.post("/account/:mode/reset", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        let mode;
        try {
            mode = assertExecutionModeAvailable(req.params.mode).toLowerCase();
        } catch (error) {
            const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
            return res.status(status).json({
                success: false,
                error: error.code,
                payload: getExecutionModeCapabilities()
            });
        }
        const broker = getBrokerByMode(mode, userId);
        if (!broker) return res.status(501).json({ success: false, error: "BROKER_NOT_AVAILABLE" });
        const { initialCash } = req.body || {};
        
        // broker.resetAccount() emits EVENTS.BROKER.STATE_CHANGED
        // brokerPersistence service listens and persists to DB
        broker.resetAccount(initialCash);
        
        const snapshot = broker.getAccountSnapshot();
        
        // FALLBACK: Direct persistence call (safety net)
        // In normal cases, resetAccount() above already triggered persistence
        await brokerPersistence.persistBrokerSettings(userId, mode, {
            cash: snapshot.cash,
            initialCash: snapshot.initialCash,
            config: snapshot.config || {}
        });
        res.json({ success: true, payload: snapshot });
    } catch (err) {
        res.status(500).json({ success: false, error: "RESET_FAILED" });
    }
});

// NOTE: Removed paramless /account/reset route — callers must use /account/:mode/reset
// Legacy global settings mutation was process-local, non-persistent and
// incorrectly available to every authenticated user. Use PATCH /settings:
// user UI preferences are user-scoped; global engine settings are admin-only.
router.post("/settings/update", requireAdmin, (_req, res) => {
    return res.status(410).json({
        success: false,
        error: "SETTINGS_UPDATE_DEPRECATED",
        message: "Use PATCH /settings; global engine settings require admin privileges."
    });
});

router.get("/account/:mode/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const mode = String(req.params.mode || "").toLowerCase();
        const broker = getBrokerByMode(mode, userId);
        if (!broker) return res.status(501).json({ success: false, error: "BROKER_NOT_AVAILABLE" });

        const snapshot = broker.getAccountSnapshot?.() || {};
        const persisted = await pgStore.getBrokerSettingsForUser(userId, mode);
        res.json({
            success: true,
            payload: {
                mode: mode.toUpperCase(),
                cash: Number(snapshot.cash ?? persisted?.cash ?? 0),
                initialCash: Number(snapshot.initialCash ?? persisted?.initialCash ?? 0),
                config: snapshot.config || persisted?.config || {},
                persisted
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "SETTINGS_READ_FAILED", message: err.message });
    }
});

router.get("/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const runtime = engine.getSettings();
        const persisted = await pgStore.getSystemSettingsForUser(userId);

        // Never return integration secrets to the UI once stored.
        const safePersisted = persisted && typeof persisted === "object"
            ? { ...persisted, payload: secretsVault.maskSecrets({ ...(persisted.payload || {}) }) }
            : persisted;

        res.json({ success: true, payload: { runtime, persisted: safePersisted } });
    } catch (err) {
        res.status(500).json({ success: false, error: "SETTINGS_READ_FAILED", message: err.message });
    }
});

router.patch("/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const settings = req.body?.settings;
        if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
            return res.status(400).json({ success: false, error: "SETTINGS_OBJECT_REQUIRED" });
        }
        const persist = req.body?.persist !== false;
        const uiSettings = settings.ui && typeof settings.ui === "object" ? settings.ui : null;
        const engineSettings = settings.engine && typeof settings.engine === "object"
            ? { ...settings.engine }
            : { ...settings };
        delete engineSettings.ui;
        delete engineSettings.engine;
        const hasEngineSettings = Object.keys(engineSettings).length > 0;
        const isAdmin = String(req.user?.role || "").toLowerCase() === "admin";

        // Engine settings mutate process-wide runtime behavior. A normal user
        // may only update their own UI preferences, never global engine state.
        if (hasEngineSettings && !isAdmin) {
            return res.status(403).json({ success: false, error: "ADMIN_REQUIRED", message: "Engine settings are administrator-controlled" });
        }

        const updated = hasEngineSettings ? engine.updateSettings(engineSettings) : engine.getSettings();
        if (persist && uiSettings) {
            const existingUser = await pgStore.getSystemSettingsForUser(userId);
            const userPayload = existingUser?.payload && typeof existingUser.payload === "object" ? existingUser.payload : {};
            const nextUserPayload = {
                ...userPayload,
                ui: { ...(userPayload.ui || {}), ...uiSettings }
            };
            for (const secretPath of secretsVault.DEFAULT_SECRET_PATHS || []) {
                const incoming = getAtPath(nextUserPayload, secretPath);
                if (incoming === SECRET_REDACTED || incoming === "") {
                    const previous = getAtPath(userPayload, secretPath);
                    setAtPath(nextUserPayload, secretPath, typeof previous === "string" && previous ? previous : "");
                }
            }
            secretsVault.encryptObjectSecrets(nextUserPayload);
            await pgStore.upsertSystemSettingsForUser(userId, nextUserPayload);
        }

        if (persist && hasEngineSettings) {
            const existingGlobal = await pgStore.getSystemSettings();
            const globalPayload = existingGlobal?.payload && typeof existingGlobal.payload === "object" ? existingGlobal.payload : {};
            const nextGlobalPayload = {
                ...globalPayload,
                engine: { ...(globalPayload.engine || {}), ...updated }
            };
            for (const secretPath of secretsVault.DEFAULT_SECRET_PATHS || []) {
                const incoming = getAtPath(nextGlobalPayload, secretPath);
                if (incoming === SECRET_REDACTED || incoming === "") {
                    const previous = getAtPath(globalPayload, secretPath);
                    setAtPath(nextGlobalPayload, secretPath, typeof previous === "string" && previous ? previous : "");
                }
            }
            secretsVault.encryptObjectSecrets(nextGlobalPayload);
            await pgStore.upsertSystemSettings(nextGlobalPayload);
        }

        if (hasEngineSettings && persist) {
            await configService.refresh();
            await integrationRuntime.refresh();
            bus.emit(EVENTS.SYSTEM.CONFIG_REFRESH, { source: "api", updated, userId });
        } else if (hasEngineSettings) {
            bus.emit(EVENTS.SYSTEM.CONFIG_REFRESH, { source: "api.runtime-only", updated, userId, persisted: false });
        }
        res.json({ success: true, payload: updated });
    } catch (err) {
        res.status(500).json({ success: false, error: "SETTINGS_UPDATE_FAILED", message: err.message });
    }
});

const getDefaultRunSettings = () => {
    const capabilities = getExecutionModeCapabilities();
    return {
        modes: [...capabilities.availableModes],
        defaultMode: capabilities.defaultMode,
        timeframes: TIME.DEFAULT_TIMEFRAMES,
        defaultTimeframe: TIME.DEFAULT_TIMEFRAMES[0]
    };
};

router.get("/run/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const persisted = await pgStore.getSystemSettingsForUser(userId);
        const payload = persisted?.payload || {};
        const run = payload.run && typeof payload.run === "object" ? payload.run : {};
        const defaults = getDefaultRunSettings();
        const capabilities = getExecutionModeCapabilities();
        const timeframes = Array.isArray(run.timeframes) && run.timeframes.length > 0
            ? run.timeframes
            : defaults.timeframes;
        const defaultTimeframe = String(run.defaultTimeframe || defaults.defaultTimeframe);

        return res.json({
            success: true,
            payload: {
                modes: defaults.modes,
                defaultMode: defaults.defaultMode,
                disabledModes: capabilities.disabledModes,
                timeframes,
                defaultTimeframe: timeframes.includes(defaultTimeframe) ? defaultTimeframe : timeframes[0]
            }
        });
    } catch {
        res.status(500).json({ success: false, error: "RUN_SETTINGS_READ_FAILED" });
    }
});

router.patch("/run/settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const run = req.body?.settings && typeof req.body.settings === "object" ? req.body.settings : {};
        const persist = req.body?.persist !== false;
        const capabilities = getExecutionModeCapabilities();

        if (run.modes !== undefined) {
            if (!Array.isArray(run.modes)) {
                return res.status(400).json({ success: false, error: "EXECUTION_MODES_INVALID" });
            }
            try {
                run.modes.forEach((mode) => assertExecutionModeAvailable(mode));
            } catch (error) {
                const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
                return res.status(status).json({
                    success: false,
                    error: error.code,
                    payload: capabilities
                });
            }
        }
        if (run.defaultMode !== undefined) {
            try {
                assertExecutionModeAvailable(run.defaultMode);
            } catch (error) {
                const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
                return res.status(status).json({
                    success: false,
                    error: error.code,
                    payload: capabilities
                });
            }
        }
        if (run.allowedModes !== undefined) {
            if (!Array.isArray(run.allowedModes)) {
                return res.status(400).json({ success: false, error: "EXECUTION_MODES_INVALID" });
            }
            try {
                run.allowedModes.forEach((mode) => assertExecutionModeAvailable(mode));
            } catch (error) {
                const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
                return res.status(status).json({
                    success: false,
                    error: error.code,
                    payload: capabilities
                });
            }
        }

        const existing = await pgStore.getSystemSettingsForUser(userId);
        const payload = existing?.payload && typeof existing.payload === "object" ? existing.payload : {};
        const defaults = getDefaultRunSettings();
        const nextRun = {
            ...(payload.run || defaults),
            ...run,
            modes: defaults.modes,
            defaultMode: defaults.defaultMode
        };
        delete nextRun.allowedModes;
        const nextPayload = { ...payload, run: nextRun };
        if (persist) await pgStore.upsertSystemSettingsForUser(userId, nextPayload);
        await configService.refresh();
        await integrationRuntime.refresh();
        bus.emit(EVENTS.SYSTEM.CONFIG_REFRESH, { source: "api.run.settings", updated: nextRun });
        res.json({
            success: true,
            payload: { ...nextRun, disabledModes: capabilities.disabledModes }
        });
    } catch {
        res.status(500).json({ success: false, error: "RUN_SETTINGS_UPDATE_FAILED" });
    }
});

// 4. THE "CLEAR STATE" BUTTON (Emergency Reset)
router.post("/maintenance/reset-states", requireAdmin, (req, res) => {
    try {
        const stateManager = require("@utils/stateController");
        stateManager.resetAll(); // Clears stuck transitions
        
        bus.emit(EVENTS.SYSTEM.ERROR, { message: "System states manually reset by admin." });
        
        res.json({ success: true, message: "All strategy states cleared to OFFLINE." });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get("/connectors", async (req, res) => { 
    try { 
        const userId = getUserId(req); 
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" }); 
        const persisted = await pgStore.getSystemSettingsForUser(userId); 
        const payload = persisted?.payload && typeof persisted.payload === "object" ? persisted.payload : {}; 
        const connectors = payload.connectors && typeof payload.connectors === "object" ? payload.connectors : {}; 
        res.json({ success: true, payload: connectors }); 
    } catch (err) { 
        res.status(500).json({ success: false, error: "CONNECTOR_READ_FAILED", message: err.message }); 
    } 
}); 
 
router.patch("/connectors/:strategyId", async (req, res) => { 
    try { 
        const userId = getUserId(req); 
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" }); 
        const strategyId = String(req.params.strategyId || "").trim(); 
        if (!strategyId) return res.status(400).json({ success: false, error: "STRATEGY_ID_REQUIRED" }); 
 
        const connector = normalizeConnector(req.body?.connector); 
        const allowShared = req.body?.allowShared === true; 
        const persisted = await pgStore.getSystemSettingsForUser(userId); 
        const payload = persisted?.payload && typeof persisted.payload === "object" ? persisted.payload : {}; 
        const connectors = payload.connectors && typeof payload.connectors === "object" ? payload.connectors : {}; 
        const byStrategy = connectors.byStrategy && typeof connectors.byStrategy === "object" ? connectors.byStrategy : {}; 
 
        const nextByStrategy = { ...byStrategy }; 
        if (!connector) { 
            delete nextByStrategy[strategyId]; 
        } else { 
            const key = connectorKey(connector); 
            if (!allowShared && key) { 
                const conflicts = Object.entries(nextByStrategy).find(([sid, cfg]) => { 
                    if (!cfg || sid === strategyId) return false; 
                    return connectorKey(cfg) === key; 
                }); 
                if (conflicts) { 
                    return res.status(409).json({ 
                        success: false, 
                        error: `CONNECTOR_IN_USE:${conflicts[0]}`, 
                        message: `Connector already assigned to ${conflicts[0]}`, 
                        payload: { 
                            strategyId: conflicts[0], 
                            connector: conflicts[1] 
                        } 
                    }); 
                } 
            } 
            nextByStrategy[strategyId] = connector; 
        } 
 
        const nextPayload = { 
            ...payload, 
            connectors: { 
                ...connectors, 
                byStrategy: nextByStrategy 
            } 
        }; 
        await pgStore.upsertSystemSettingsForUser(userId, nextPayload); 
        res.json({ success: true, payload: nextPayload.connectors }); 
    } catch (err) { 
        res.status(500).json({ success: false, error: "CONNECTOR_UPDATE_FAILED", message: err.message }); 
    } 
}); 

// WS Health Check
router.get("/ws-health", (req, res) => {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const clients = typeof broadcaster.getClientCountForUser === "function"
        ? broadcaster.getClientCountForUser(userId)
        : (broadcaster?.wss?.clients ? broadcaster.wss.clients.size : 0);
    res.json({
        success: true,
        payload: {
            enabled: !!broadcaster?.wss,
            clients
        }
    });
});

// ─── Docs routes ─────────────────────────────────────────────────────────────
// Serves markdown documentation files from the docs/guide directory.
// Files are read from disk on every request — no caching so edits are live.
// WS broadcast on file change is handled by the broadcaster (DOC_UPDATED event).

const docsFs   = require("fs");
const docsPath = require("path");

const DOCS_DIR = docsPath.resolve(process.cwd(), "docs", "guide");

// Map of slug → filename for clean URLs
const DOC_FILES = {
    "readme":          "README.md",
    "scripting":       "COREX_SCRIPTING.md",
    "backtesting":     "BACKTESTING.md",
    "connectors":      "CONNECTORS.md",
    "maintenance":     "MAINTENANCE.md",
};

router.get("/docs", (req, res) => {
    // Return doc index — list of available docs with slug, title, size
    try {
        const items = Object.entries(DOC_FILES).map(([slug, filename]) => {
            const filepath = docsPath.join(DOCS_DIR, filename);
            let size = 0;
            let exists = false;
            try {
                const stat = docsFs.statSync(filepath);
                size = stat.size;
                exists = true;
            } catch { /* file missing */ }
            return { slug, filename, exists, size };
        });
        return res.json({ success: true, payload: items });
    } catch (err) {
        return res.status(500).json({ success: false, error: "DOCS_LIST_FAILED", message: err.message });
    }
});

router.get("/docs/:slug", (req, res) => {
    const slug = String(req.params.slug || "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const filename = DOC_FILES[slug];
    if (!filename) {
        return res.status(404).json({ success: false, error: "DOC_NOT_FOUND" });
    }
    const filepath = docsPath.join(DOCS_DIR, filename);
    try {
        const content = docsFs.readFileSync(filepath, "utf8");
        return res.json({ success: true, payload: { slug, filename, content } });
    } catch (err) {
        if (err.code === "ENOENT") {
            return res.status(404).json({ success: false, error: "DOC_FILE_MISSING", message: `${filename} not found` });
        }
        return res.status(500).json({ success: false, error: "DOC_READ_FAILED", message: err.message });
    }
});

// Watch docs dir and broadcast DOC_UPDATED on change
// Called once at startup — idempotent (guards against double-registration)
let _docsWatcherStarted = false;
function startDocsWatcher() {
    if (_docsWatcherStarted) return;
    _docsWatcherStarted = true;
    try {
        if (!docsFs.existsSync(DOCS_DIR)) {
            docsFs.mkdirSync(DOCS_DIR, { recursive: true });
        }
        docsFs.watch(DOCS_DIR, { persistent: false }, (eventType, changedFile) => {
            if (!changedFile || !changedFile.endsWith(".md")) return;
            const slug = Object.entries(DOC_FILES).find(([, fn]) => fn === changedFile)?.[0] || null;
            if (!slug) return;
            try {
                bus.emit(EVENTS.SYSTEM.LOG,
                    { level: "info", module: "DOCS", message: `Doc updated: ${changedFile}`, slug },
                    { category: "system", channel: "system" }
                );
                // Broadcast DOC_UPDATED so the UI can hot-reload the panel
                broadcaster.transmit("DOC_UPDATED", { slug, filename: changedFile }, { channel: "system" });
            } catch { /* non-fatal */ }
        });
    } catch (err) {
        logger.warn(`[DOCS] Watcher not started: ${err.message}`);
    }
}

// Start watcher when this module loads (safe — only runs once)
setImmediate(startDocsWatcher);

// Chart / view settings persistence per user
// Stored in user_engine_settings as JSON under key "chartSettings"

router.get("/chart-settings", async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const settings = await pgStore.getSystemSettingsForUser(userId);
        const payload  = settings?.payload || {};
        return res.json({ success: true, payload: payload.chartSettings || {} });
    } catch (err) {
        return res.status(500).json({ success: false, error: "CHART_SETTINGS_READ_FAILED", message: err.message });
    }
});

router.patch("/chart-settings", async (req, res) => {
    try {
        const userId  = getUserId(req);
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const patch   = req.body && typeof req.body === "object" ? req.body : {};
        const current = await pgStore.getSystemSettingsForUser(userId);
        const existing = current?.payload || {};
        const next = {
            ...existing,
            chartSettings: {
                ...(existing.chartSettings || {}),
                ...patch,
            }
        };
        await pgStore.upsertSystemSettingsForUser(userId, next);
        return res.json({ success: true, payload: next.chartSettings });
    } catch (err) {
        return res.status(500).json({ success: false, error: "CHART_SETTINGS_UPDATE_FAILED", message: err.message });
    }
});

router.get("/db/summary", requireAdmin, async (req, res) => {
    try {
        res.json({ success: true, payload: await pgStore.getSummary() });
    } catch (err) {
        res.status(500).json({ success: false, error: "DB_SUMMARY_FAILED", message: err.message });
    }
});

router.get("/db/users", requireAdmin, async (req, res) => {
    try {
        res.json({ success: true, payload: await pgStore.listUsers() });
    } catch (err) {
        res.status(500).json({ success: false, error: "DB_USERS_READ_FAILED", message: err.message });
    }
});

router.post("/db/users", requireAdmin, async (req, res) => {
    try {
        const { hashPassword } = require("@core/services/authService");
        const password = String(req.body?.password || "");
        if (!password) {
            return res.status(400).json({ success: false, error: "PASSWORD_REQUIRED" });
        }
        const passwordHash = await hashPassword(password);
        const created = await pgStore.createUser({ ...(req.body || {}), passwordHash });
        res.json({ success: true, payload: created });
    } catch (err) {
        res.status(400).json({ success: false, error: "DB_USER_CREATE_FAILED", message: err.message });
    }
});

router.get("/db/accounts", requireAdmin, async (req, res) => {
    try {
        res.json({ success: true, payload: await pgStore.listAccounts() });
    } catch (err) {
        res.status(500).json({ success: false, error: "DB_ACCOUNTS_READ_FAILED", message: err.message });
    }
});

router.post("/db/accounts", requireAdmin, async (req, res) => {
    try {
        const account = await pgStore.upsertAccount(req.body || {});
        res.json({ success: true, payload: account });
    } catch (err) {
        res.status(400).json({ success: false, error: "DB_ACCOUNT_UPSERT_FAILED", message: err.message });
    }
});

router.get("/db/quota/:userId", requireAdmin, async (req, res) => {
    try {
        const quota = await pgStore.getQuota(String(req.params.userId || ""));
        if (!quota) return res.status(404).json({ success: false, error: "QUOTA_NOT_FOUND" });
        res.json({ success: true, payload: quota });
    } catch (err) {
        res.status(500).json({ success: false, error: "DB_QUOTA_READ_FAILED", message: err.message });
    }
});

router.patch("/db/quota/:userId", requireAdmin, async (req, res) => {
    try {
        const quota = await pgStore.upsertQuota(String(req.params.userId || ""), req.body || {});
        res.json({ success: true, payload: quota });
    } catch (err) {
        res.status(400).json({ success: false, error: "DB_QUOTA_UPDATE_FAILED", message: err.message });
    }
});

module.exports = router;