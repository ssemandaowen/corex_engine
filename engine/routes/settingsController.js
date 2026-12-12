"use strict";

const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const connectorSettingsService = require("@core/services/connectorSettingsService");
const userEngineSettingsService = require("@core/services/userEngineSettingsService");
const historicalCache = require("@core/services/historicalCache");
const { TradingAccountRepository } = require("../../packages/corex-gateway/src/account/TradingAccountRepository");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const logger = require("@utils/logger");
const log = logger.createModuleLogger("SETTINGS_CONTROLLER");

const accountRepository = new TradingAccountRepository({ pool: db.getPool() });

function sanitizeUser(user) {
    return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        status: user.status,
        lastLoginAt: user.last_login_at || userLoginAt || null,
        createdAt: user.created_at || user.createdAt || null,
        updatedAt: user.updated_at || user.updatedAt || null
    };
}

const validateBody = (schema) => (req, res, next) => {
    const errors = [];
    const body = req.body || {};
    for (const [key, rule] of Object.entries(schema)) {
        const val = body[key];
        if (rule.required && (val === undefined || val === null || val === "")) {
            errors.push(`${key} is required`);
        }
        if (val !== undefined && val !== null && rule.type && typeof val !== rule.type) {
            errors.push(`${key} must be of type ${rule.type}`);
        }
    }
    if (errors.length) return res.status(400).json({ success: false, error: "VALIDATION_ERROR", details: errors });
    next();
};

const router = require("express").Router();
const accountConnectorRouter = require("express").Router();

// Health / public
router.get("/health", (req, res) => {
    res.json({
        success: true,
        payload: {
            ok: true,
            uptime: process.uptime ? Math.floor(process.uptime()) : 0,
            version: process.env.COREX_VERSION || "0.1.0"
        }
    });
});

// Account-scoped connection resources. A trading account may own any number
// of connections, including multiple instances of the same provider.
async function getOwnedTradingAccount(accountId, userId) {
    if (!accountId || !userId) return null;
    const account = await accountRepository.getByAccountId(accountId);
    return account && account.userId === userId ? account : null;
}

accountConnectorRouter.get("/", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accounts = await accountRepository.listByUser(userId);
        res.json({ success: true, payload: accounts });
    } catch (err) {
        res.status(500).json({ success: false, error: "TRADING_ACCOUNTS_READ_FAILED", message: err.message });
    }
});

accountConnectorRouter.post("/", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const type = String(req.body?.type || "").trim().toLowerCase();
        const label = typeof req.body?.label === "string" ? req.body.label.trim().slice(0, 80) : null;
        if (!["paper", "live"].includes(type)) {
            return res.status(400).json({ success: false, error: "INVALID_ACCOUNT_TYPE" });
        }
        // Live accounts are created unbound and cannot execute until a supported
        // broker connection is attached and verified.
        const result = await accountRepository.create({ userId, type, label });
        if (!result.ok) {
            const status = result.reasonCode === "ACCOUNT_LIMIT_EXCEEDED" ? 409 : 400;
            return res.status(status).json({ success: false, error: result.error, reasonCode: result.reasonCode });
        }
        return res.status(201).json({ success: true, payload: result.account });
    } catch (err) {
        log.error("Trading account creation failed", { userId: req.user?.sub, error: err.message });
        return res.status(500).json({ success: false, error: "TRADING_ACCOUNT_CREATE_FAILED" });
    }
});

accountConnectorRouter.patch("/:accountId/default", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const result = await accountRepository.setDefault(userId, accountId);
        if (!result.ok) return res.status(400).json({ success: false, error: result.error, reasonCode: result.reasonCode });
        return res.json({ success: true, payload: result.account });
    } catch (err) {
        return res.status(500).json({ success: false, error: "TRADING_ACCOUNT_DEFAULT_FAILED" });
    }
});

accountConnectorRouter.patch("/:accountId/restore", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const account = await getOwnedTradingAccount(accountId, userId);
        if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        const result = await accountRepository.restore(accountId);
        if (!result.ok) {
            const status = result.reasonCode === "ACCOUNT_LIMIT_EXCEEDED" ? 409 : 400;
            return res.status(status).json({ success: false, error: result.error, reasonCode: result.reasonCode });
        }
        return res.json({ success: true, payload: result.account });
    } catch (err) {
        log.error("Trading account restore failed", { accountId: req.params.accountId, error: err.message });
        return res.status(500).json({ success: false, error: "TRADING_ACCOUNT_RESTORE_FAILED" });
    }
});

accountConnectorRouter.patch("/:accountId/archive", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const account = await getOwnedTradingAccount(accountId, userId);
        if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        const activeRuntimes = RuntimeRegistry.all().filter((runtime) =>
            runtime.accountId === accountId &&
            !["STOPPED", "DISABLED", "FAILED", "ERROR"].includes(String(runtime.actualState || "").toUpperCase())
        );
        if (activeRuntimes.length) {
            return res.status(409).json({
                success: false,
                error: "ACCOUNT_HAS_ACTIVE_RUNTIMES",
                runtimeIds: activeRuntimes.map((runtime) => runtime.runtimeId)
            });
        }
        const result = await accountRepository.archive(accountId);
        if (!result.ok) return res.status(400).json({ success: false, error: result.error, reasonCode: result.reasonCode });
        return res.json({ success: true, payload: result.account });
    } catch (err) {
        return res.status(500).json({ success: false, error: "TRADING_ACCOUNT_ARCHIVE_FAILED" });
    }
});

accountConnectorRouter.get("/connector-types", async (req, res) => {
    try {
        if (!req.user?.sub) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        res.json({ success: true, payload: connectorSettingsService.listForUser() });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTOR_CATALOG_READ_FAILED", message: err.message });
    }
});

accountConnectorRouter.get("/:accountId/connections", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const connections = await connectorSettingsService.listConnections(accountId, { includeRevoked: true });
        res.json({ success: true, payload: connections.map((item) => connectorSettingsService.toPublicConnection(item)) });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTIONS_READ_FAILED", message: err.message });
    }
});

accountConnectorRouter.post("/:accountId/connections", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const type = String(req.body?.connectorType || "").toLowerCase();
        if (!connectorSettingsService.getSchema(type)) {
            return res.status(400).json({ success: false, error: "UNKNOWN_CONNECTOR_TYPE" });
        }
        const saved = await connectorSettingsService.saveConnectorConfig(
            accountId, type, req.body?.config || {}, req.body?.secrets || {}
        );
        const connection = await connectorSettingsService.getConnectionById(saved.connectionId, accountId);
        res.status(201).json({ success: true, payload: connectorSettingsService.toPublicConnection(connection) });
    } catch (err) {
        const status = /CONNECTOR_CONFIG_|CONNECTOR_SECRET_|UNKNOWN_CONNECTOR_TYPE|missing required field/.test(err.message) ? 400 : 500;
        res.status(status).json({ success: false, error: "CONNECTION_CREATE_FAILED", message: err.message });
    }
});

accountConnectorRouter.get("/:accountId/connections/:connectionId", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const connection = await connectorSettingsService.getConnectionById(req.params.connectionId, accountId);
        if (!connection) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
        res.json({ success: true, payload: connectorSettingsService.toPublicConnection(connection) });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTION_READ_FAILED", message: err.message });
    }
});

accountConnectorRouter.put("/:accountId/connections/:connectionId", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const current = await connectorSettingsService.getConnectionById(req.params.connectionId, accountId);
        if (!current) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
        const saved = await connectorSettingsService.saveConnectorConfig(
            accountId, current.connectorType, req.body?.config || {}, req.body?.secrets || {}, current.connectionId
        );
        const updated = await connectorSettingsService.getConnectionById(saved.connectionId, accountId);
        res.json({ success: true, payload: connectorSettingsService.toPublicConnection(updated) });
    } catch (err) {
        const status = /CONNECTOR_CONFIG_|CONNECTOR_SECRET_|UNKNOWN_CONNECTOR_TYPE|missing required field/.test(err.message) ? 400 : 500;
        res.status(status).json({ success: false, error: "CONNECTION_UPDATE_FAILED", message: err.message });
    }
});

accountConnectorRouter.delete("/:accountId/connections/:connectionId", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const revoked = await connectorSettingsService.revokeConnection(req.params.connectionId, accountId);
        if (!revoked) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
        res.json({ success: true, payload: { connectionId: req.params.connectionId, status: "revoked" } });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTION_REVOKE_FAILED", message: err.message });
    }
});

// Legacy provider-type addressing remains for compatibility. New code should use
// connectionId routes above so same-provider instances are never ambiguous.
accountConnectorRouter.put("/:accountId/connectors/:type", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!accountId) return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });

        const account = await accountRepository.getByAccountId(accountId);
        if (!account || account.userId !== userId) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }

        const type = String(req.params.type || "").toLowerCase();
        const schema = connectorSettingsService.getSchema(type);
        if (!schema) return res.status(404).json({ success: false, error: "UNKNOWN_CONNECTOR_TYPE" });

        const config = req.body?.config || {};
        const secrets = req.body?.secrets || {};
        const existing = await connectorSettingsService.getConnectorConfig(accountId, type);
        const saved = await connectorSettingsService.saveConnectorConfig(
            accountId, type, config, secrets, existing?.connectionId || null
        );
        res.json({ success: true, payload: saved, message: "Connector config saved" });
    } catch (err) {
        const status = /CONNECTOR_CONFIG_|CONNECTOR_SECRET_|UNKNOWN_CONNECTOR_TYPE|missing required field/.test(err.message) ? 400 : 500;
        res.status(status).json({ success: false, error: "CONNECTOR_SAVE_FAILED", message: err.message });
    }
});

accountConnectorRouter.get("/:accountId/connectors/:type", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const accountId = String(req.params.accountId || "");
        if (!accountId) return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });

        const account = await accountRepository.getByAccountId(accountId);
        if (!account || account.userId !== userId) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }

        const type = String(req.params.type || "").toLowerCase();
        const result = await connectorSettingsService.getPublicConfig(accountId, type);
        res.json({ success: true, payload: result });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTOR_READ_FAILED", message: err.message });
    }
});

// Convenience read-only route: GET /api/settings/connectors/:type resolves via default account.
// Requires ?mode=paper|live. No PUT fallback exists — writes must always specify accountId explicitly.
router.get("/connectors/:type", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const type = String(req.params.type || "").toLowerCase();
        const mode = String(req.query.mode || "").toLowerCase();
        if (!mode || !["paper", "live"].includes(mode)) {
            return res.status(400).json({ success: false, error: "mode query param required (paper|live)" });
        }

        const defaultAccount = await accountRepository.getDefaultForUser(userId, mode);
        if (!defaultAccount) return res.status(404).json({ success: false, error: "NO_DEFAULT_ACCOUNT" });

        const result = await connectorSettingsService.getPublicConfig(defaultAccount.accountId, type);
        res.json({ success: true, payload: result });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTOR_READ_FAILED", message: err.message });
    }
});

router.get("/connectors", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const mode = String(req.query.mode || "").toLowerCase();
        if (!mode || !["paper", "live"].includes(mode)) {
            return res.status(400).json({ success: false, error: "mode query param required (paper|live)" });
        }

        const defaultAccount = await accountRepository.getDefaultForUser(userId, mode);
        if (!defaultAccount) return res.json({ success: true, payload: [] });

        const types = connectorSettingsService.listForUser();
        const out = [];
        for (const t of types) {
            const pub = await connectorSettingsService.getPublicConfig(defaultAccount.accountId, t.connectorType);
            out.push({
                connectorType: t.connectorType,
                schema: t.schema,
                isActive: pub?.hasSecrets ? true : false,
                hasSecrets: pub?.hasSecrets || false,
                maskedKeys: pub?.maskedKeys || {},
                config: pub?.config || {}
            });
        }
        res.json({ success: true, payload: out });
    } catch (err) {
        res.status(500).json({ success: false, error: "CONNECTORS_READ_FAILED", message: err.message });
    }
});

// Engine settings
router.get("/engine", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const settings = await userEngineSettingsService.get(userId);
        res.json({ success: true, payload: settings });
    } catch (err) {
        res.status(500).json({ success: false, error: "ENGINE_SETTINGS_READ_FAILED", message: err.message });
    }
});

router.patch("/engine", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const patch = req.body?.settings || req.body || {};
        const result = await userEngineSettingsService.update(userId, patch);
        res.json({ success: true, payload: result });
    } catch (err) {
        res.status(500).json({ success: false, error: "ENGINE_SETTINGS_UPDATE_FAILED", message: err.message });
    }
});

// Account settings
// NOTE: this reads/writes user_broker_settings directly (via pgStore), NOT a
// live broker instance — settings persist regardless of whether a strategy is
// currently running in this mode, and get picked up by RuntimeLifecycle.boot()
// the next time a runtime starts in this mode (see engine/core/runtime/RuntimeLifecycle.js).
const getAccountDefaults = (mode) => ({
    mode,
    balance: 100000,
    initialCash: 100000,
    currency: "USD",
    riskFloor: null,
    // Simulation-only fields (Paper); Live ignores these since real fills are real.
    commissionPct: 0,
    slippageBps: mode === "paper" ? 5 : undefined,
    spreadBps: mode === "paper" ? 2 : undefined,
    executionLatency: 0,
    fillPolicy: "instant",
    // Risk guardrails (both modes).
    leverage: 1,
    marginCall: null,
    stopOut: null,
    baseCurrency: "USD"
});

router.get("/account/:mode", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const mode = String(req.params.mode || "paper").toLowerCase();
        if (!["paper", "live"].includes(mode)) {
            return res.status(400).json({ success: false, error: "INVALID_MODE" });
        }
        const defaults = getAccountDefaults(mode);
        const persisted = await pgStore.getBrokerSettingsForUser(userId, mode);
        if (!persisted) {
            return res.json({ success: true, payload: defaults });
        }
        res.json({
            success: true,
            payload: {
                ...defaults,
                ...(persisted.config || {}),
                mode,
                balance: persisted.cash || defaults.balance,
                initialCash: persisted.initialCash || defaults.initialCash,
                initialCapital: persisted.initialCash || defaults.initialCash
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_READ_FAILED", message: err.message });
    }
});

router.patch("/account/:mode", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const mode = String(req.params.mode || "paper").toLowerCase();
        if (!["paper", "live"].includes(mode)) {
            return res.status(400).json({ success: false, error: "INVALID_MODE" });
        }
        const patch = req.body || {};
        const existing = await pgStore.getBrokerSettingsForUser(userId, mode);
        const initialCash = patch.initialCapital ?? patch.initialCash ?? existing?.initialCash ?? getAccountDefaults(mode).initialCash;
        // Everything except cash/initialCash is freeform broker config —
        // merged and read live by PaperBroker/LiveBroker's config getters.
        const { initialCapital, initialCash: _ic, cash, ...configPatch } = patch;
        const nextConfig = { ...(existing?.config || {}), ...configPatch };

        const result = await pgStore.upsertBrokerSettingsForUser(userId, mode, {
            cash: cash ?? existing?.cash ?? initialCash,
            initialCash,
            config: nextConfig
        });
        res.json({
            success: true,
            payload: {
                ...getAccountDefaults(mode),
                ...result.config,
                mode,
                balance: result.cash,
                initialCash: result.initialCash,
                initialCapital: result.initialCash
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_UPDATE_FAILED", message: err.message });
    }
});

router.post("/account/:mode/reset", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const mode = String(req.params.mode || "paper").toLowerCase();
        if (!["paper", "live"].includes(mode)) {
            return res.status(400).json({ success: false, error: "INVALID_MODE" });
        }
        const defaults = getAccountDefaults(mode);
        const result = await pgStore.upsertBrokerSettingsForUser(userId, mode, {
            cash: defaults.initialCash,
            initialCash: defaults.initialCash,
            config: {}
        });
        res.json({
            success: true,
            message: "Account reset to defaults",
            payload: {
                ...defaults,
                mode,
                balance: result.cash,
                initialCash: result.initialCash,
                initialCapital: result.initialCash
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_RESET_FAILED", message: err.message });
    }
});

module.exports = router;
module.exports.accountConnectorRouter = accountConnectorRouter;
