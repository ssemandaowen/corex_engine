"use strict";

const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const connectorSettingsService = require("@core/services/connectorSettingsService");
const userEngineSettingsService = require("@core/services/userEngineSettingsService");
const tradingAccountSettingsService = require("@core/services/tradingAccountSettingsService");
const { getExecutionModeCapabilities, assertExecutionModeAvailable } = require("@core/services/executionModeCapabilities");
const { TradingAccountRepository } = require("../../packages/corex-gateway/src/account/TradingAccountRepository");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const logger = require("@utils/logger");
const log = logger.createModuleLogger("SETTINGS_CONTROLLER");

const accountRepository = new TradingAccountRepository({ pool: db.getPool() });
const accountingExecutionService = require("@core/services/accountingExecutionService");

const router = require("express").Router();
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
router.get("/engine/schema", async (req, res) => {
    try {
        if (!req.user?.sub) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        return res.json({ success: true, payload: userEngineSettingsService.getSchema() });
    } catch (err) {
        return res.status(500).json({ success: false, error: "ENGINE_SETTINGS_SCHEMA_READ_FAILED" });
    }
});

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
        if (/USER_ENGINE_SETTINGS_|MAX_CONCURRENT_STRATEGIES_RANGE|DEFAULT_PAPER_BALANCE_RANGE|DEFAULT_TIMEFRAME_UNSUPPORTED|DEFAULT_MODE_UNAVAILABLE|NOTIFICATIONS_/.test(err.message)) {
            return res.status(400).json({ success: false, error: err.message, fields: err.fields || [] });
        }
        res.status(500).json({ success: false, error: "ENGINE_SETTINGS_UPDATE_FAILED" });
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

// Broker configuration fields (commission/slippage/leverage/marginCall/stopOut
// and related simulation parameters) are persisted in pgStore and read live by
// the Paper driver's config getters. Financial state (cash/equity/margin) is
// owned by CoreX Accounting and is read from the account-owned snapshot, not
// from pgStore cash/initialCash.

// Read financial state from the account-owned Accounting snapshot for the
// user's default account in the given mode. Returns null when no accounting
// snapshot is available (e.g. no PAPER account created yet).
async function getAccountingFinancials({ userId, mode, leverage = "1" }) {
    try {
        const defaultAccount = await accountRepository.getDefaultForUser(userId, mode);
        if (!defaultAccount) return null;
        const snapshot = await accountingExecutionService.getAccountSnapshot({
            userId,
            tradingAccountId: defaultAccount.accountId,
            mode: String(defaultAccount.type || mode).toUpperCase(),
            leverage,
        });
        if (!snapshot) return null;
        return {
            balance: snapshot.balance,
            equity: snapshot.equity,
            usedMargin: snapshot.usedMargin,
            availableMargin: snapshot.availableMargin,
            marginLevel: snapshot.marginLevel,
            valuationStatus: snapshot.valuationStatus,
            currency: snapshot.currency || "USD",
        };
    } catch (err) {
        log.warn("Accounting snapshot unavailable for account settings", {
            userId, mode, error: err.message,
        });
        return null;
    }
}

function defaultsFor(mode) {
    return getAccountDefaults(mode);
}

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

        // Broker config fields come from pgStore; financial state comes from Accounting.
        const config = { ...defaults, ...(persisted?.config || {}), mode };
        const leverage = String(config.leverage || 1);
        const financials = await getAccountingFinancials({ userId, mode, leverage });

        res.json({
            success: true,
            payload: {
                ...config,
                ...(financials || {
                    balance: null,
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
                initialCash: null,
                initialCapital: financials?.balance ?? null,
            },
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
        const readOnlyFinancialFields = ["balance", "cash", "initialCash", "initialCapital", "equity", "usedMargin", "availableMargin", "marginLevel"];
        const suppliedFinancialFields = readOnlyFinancialFields.filter((field) => Object.prototype.hasOwnProperty.call(patch, field));
        if (suppliedFinancialFields.length) {
            return res.status(400).json({ success: false, error: "ACCOUNTING_FINANCIALS_READ_ONLY", fields: suppliedFinancialFields });
        }
        const existing = await pgStore.getBrokerSettingsForUser(userId, mode);
        // Cash/initialCash are owned by CoreX Accounting and are not settable
        // through this endpoint. Only broker config fields are persisted here.
        const { initialCapital, initialCash: _ic, cash, ...configPatch } = patch;
        const nextConfig = { ...(existing?.config || {}), ...configPatch };

        const d = defaultsFor(mode);
        const result = await pgStore.upsertBrokerSettingsForUser(userId, mode, {
            cash: existing?.cash ?? d.initialCash,
            initialCash: existing?.initialCash ?? d.initialCash,
            config: nextConfig
        });
        const leverage = String((result.config?.leverage ?? d.leverage) || 1);
        const financials = await getAccountingFinancials({ userId, mode, leverage });

        res.json({
            success: true,
            payload: {
                ...getAccountDefaults(mode),
                ...result.config,
                mode,
                ...(financials || {
                    balance: null,
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
                initialCash: null,
                initialCapital: financials?.balance ?? null,
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_UPDATE_FAILED", message: err.message });
    }
});

router.post("/account/:mode/reset", async (req, res) => {
    try {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        let mode;
        try {
            mode = assertExecutionModeAvailable(req.params.mode || "paper").toLowerCase();
        } catch (error) {
            const status = error.code === "LIVE_EXECUTION_DISABLED" ? 409 : 400;
            return res.status(status).json({
                success: false,
                error: error.code,
                payload: getExecutionModeCapabilities()
            });
        }
        const defaults = getAccountDefaults(mode);
        const existing = await pgStore.getBrokerSettingsForUser(userId, mode);
        // Reset broker configuration to defaults. Cash/initialCash remain owned
        // by CoreX Accounting and are not reset through this endpoint.
        const result = await pgStore.upsertBrokerSettingsForUser(userId, mode, {
            cash: existing?.cash ?? defaults.initialCash,
            initialCash: existing?.initialCash ?? defaults.initialCash,
            config: {}
        });
        const financials = await getAccountingFinancials({ userId, mode, leverage: String(defaults.leverage) });

        res.json({
            success: true,
            message: "Account configuration reset to defaults",
            payload: {
                ...defaults,
                mode,
                ...(financials || {
                    balance: null,
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
                initialCash: null,
                initialCapital: financials?.balance ?? null,
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_RESET_FAILED", message: err.message });
    }
});

module.exports = router;
module.exports.accountRepository = accountRepository;
