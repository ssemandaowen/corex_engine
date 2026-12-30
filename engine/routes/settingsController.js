"use strict";

const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const connectorSettingsService = require("@core/services/connectorSettingsService");
const userEngineSettingsService = require("@core/services/userEngineSettingsService");
const tradingAccountSettingsService = require("@core/services/tradingAccountSettingsService");
const pluginInstallationRepository = require("@core/services/pluginInstallationService");
const { getExecutionModeCapabilities, assertExecutionModeAvailable } = require("@core/services/executionModeCapabilities");
const { TradingAccountRepository } = require("../../packages/corex-gateway/src/account/TradingAccountRepository");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const logger = require("@utils/logger");
const log = logger.createModuleLogger("SETTINGS_CONTROLLER");

const accountRepository = new TradingAccountRepository({ pool: db.getPool() });
const accountingExecutionService = require("@core/services/accountingExecutionService");
const { PAPER_BROKER_DEFAULTS } = require("@config/constants");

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

async function handleAccountCashMovement(req, res, eventType) {
    const userId = req.user?.sub;
    const accountId = String(req.params.accountId || "");
    if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    const account = await getOwnedTradingAccount(accountId, userId);
    if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
    if (account.status !== "active") {
        return res.status(409).json({ success: false, error: "ACCOUNT_NOT_ACTIVE" });
    }
    if (account.type !== "paper") {
        return res.status(409).json({ success: false, error: "LIVE_FUNDS_OPERATIONS_NOT_READY" });
    }

    const leverage = String(PAPER_BROKER_DEFAULTS.LEVERAGE || "1");
    try {
        const movement = await accountingExecutionService.postCashMovement({
            userId,
            tradingAccountId: accountId,
            mode: "PAPER",
            leverage,
            eventType,
            amount: req.body?.amount,
            currency: req.body?.currency,
            reason: req.body?.reason,
            reference: req.body?.reference,
            idempotencyKey: req.body?.idempotencyKey,
        });
        let accounting = null;
        try {
            accounting = await accountingExecutionService.getAccountSnapshot({
                userId,
                tradingAccountId: accountId,
                mode: "PAPER",
                leverage,
            });
        } catch (refreshError) {
            log.warn("Cash movement posted but accounting refresh is pending", {
                accountId,
                journalId: movement.journalId,
                errorCode: refreshError.code || "ACCOUNTING_SNAPSHOT_READ_FAILED",
            });
        }
        return res.status(200).json({
            success: true,
            message: eventType === "DEPOSIT"
                ? "Manual deposit recorded in the CoreX ledger. No external payment was initiated."
                : "Manual withdrawal recorded in the CoreX ledger. No external payment was initiated.",
            payload: { movement, accounting, refreshPending: !accounting },
        });
    } catch (err) {
        const code = err.code || err.message;
        const conflicts = new Set([
            "ACCOUNTING_BOOK_NOT_FOUND",
            "ACCOUNTING_WITHDRAWAL_EXCEEDS_CASH",
            "ACCOUNTING_WITHDRAWAL_EXCEEDS_AVAILABLE_MARGIN",
            "ACCOUNTING_VALUATION_UNAVAILABLE",
        ]);
        const invalid = new Set([
            "ACCOUNTING_CASH_MOVEMENT_TYPE_UNSUPPORTED",
            "ACCOUNTING_CASH_MOVEMENT_DETAILS_REQUIRED",
            "ACCOUNTING_CASH_MOVEMENT_REFERENCE_INVALID",
            "ACCOUNTING_CASH_MOVEMENT_IDEMPOTENCY_REQUIRED",
            "ACCOUNTING_CASH_MOVEMENT_AMOUNT_INVALID",
            "ACCOUNTING_CURRENCY_UNSUPPORTED",
            "CURRENCY_UNKNOWN",
            "IDEMPOTENCY_REQUIRED",
            "IDENTITY_INVALID",
            "VALIDATION_FAILED",
        ]);
        if (conflicts.has(code)) return res.status(409).json({ success: false, error: code });
        if (invalid.has(code)) return res.status(400).json({ success: false, error: code });
        if (code === "ACCOUNTING_BOOK_SCOPE_MISMATCH") {
            return res.status(403).json({ success: false, error: code });
        }
        log.error("Account cash movement failed", { accountId, eventType, errorCode: code });
        return res.status(500).json({ success: false, error: "ACCOUNT_CASH_MOVEMENT_FAILED" });
    }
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

        let initialCash = null;
        let accountCurrency = "USD";
        if (type === "paper") {
            initialCash = String(req.body?.initialCash ?? PAPER_BROKER_DEFAULTS.INITIAL_CASH);
            accountCurrency = String(req.body?.currency || "USD").trim().toUpperCase();
            if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(initialCash)) {
                return res.status(400).json({ success: false, error: "INVALID_INITIAL_CASH" });
            }
            if (!/^[A-Z]{3}$/.test(accountCurrency)) {
                return res.status(400).json({ success: false, error: "INVALID_ACCOUNT_CURRENCY" });
            }
        }

        // A PAPER account is born with its isolated ledger book and opening
        // balance. LIVE accounts remain unbound until a supported broker
        // connection is attached and verified.
        const result = await accountRepository.create({ userId, type, label });
        if (!result.ok) {
            const status = result.reasonCode === "ACCOUNT_LIMIT_EXCEEDED" ? 409 : 400;
            return res.status(status).json({ success: false, error: result.error, reasonCode: result.reasonCode });
        }

        let accounting = null;
        if (type === "paper") {
            try {
                accounting = await accountingExecutionService.ensurePaperAccount({
                    userId,
                    tradingAccountId: result.account.accountId,
                    initialCash,
                    accountCurrency,
                    reportingCurrency: accountCurrency,
                });
            } catch (error) {
                try { await accountRepository.archive(result.account.accountId); } catch (archiveError) {
                    log.error("Failed to archive PAPER account after accounting initialization failure", {
                        accountId: result.account.accountId,
                        error: archiveError.message,
                    });
                }
                log.error("PAPER account accounting initialization failed", {
                    accountId: result.account.accountId,
                    code: error.code || error.message,
                });
                return res.status(503).json({
                    success: false,
                    error: "PAPER_ACCOUNT_ACCOUNTING_INITIALIZATION_FAILED",
                    accountId: result.account.accountId,
                });
            }
        }

        return res.status(201).json({
            success: true,
            payload: {
                ...result.account,
                ...(accounting ? {
                    accounting: {
                        bookId: accounting.bookId,
                        currency: accounting.currency,
                        balance: accounting.balance,
                        equity: accounting.equity,
                        valuationStatus: accounting.valuationStatus,
                    },
                } : {}),
            },
        });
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

accountConnectorRouter.get("/:accountId/accounting", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const account = await getOwnedTradingAccount(accountId, userId);
        if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });

        const mode = String(account.type || "").toUpperCase();
        const snapshot = await accountingExecutionService.getAccountSnapshot({
            userId,
            tradingAccountId: accountId,
            mode,
            leverage: String(mode === "PAPER" ? PAPER_BROKER_DEFAULTS.LEVERAGE : 1),
        });
        if (!snapshot) return res.status(404).json({ success: false, error: "ACCOUNTING_BOOK_NOT_FOUND" });
        return res.json({ success: true, payload: snapshot });
    } catch (err) {
        log.error("Trading account accounting snapshot failed", {
            accountId: req.params.accountId,
            error: err.code || err.message,
        });
        return res.status(500).json({ success: false, error: "ACCOUNTING_SNAPSHOT_READ_FAILED" });
    }
});

accountConnectorRouter.get("/:accountId/settings", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const settings = await tradingAccountSettingsService.get(accountId);
        return res.json({ success: true, payload: settings });
    } catch (err) {
        log.error("Trading account settings read failed", {
            accountId: req.params.accountId,
            error: err.code || err.message,
        });
        return res.status(500).json({ success: false, error: "ACCOUNT_SETTINGS_READ_FAILED" });
    }
});

accountConnectorRouter.patch("/:accountId/settings", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        if (!await getOwnedTradingAccount(accountId, userId)) {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        const settings = await tradingAccountSettingsService.update(
            accountId,
            req.body?.settings || {},
            req.body?.expectedSettingsVersion
        );
        return res.json({ success: true, payload: settings });
    } catch (err) {
        if (err.code === "ACCOUNT_SETTINGS_VERSION_CONFLICT") {
            return res.status(409).json({
                success: false,
                error: err.code,
                expectedSettingsVersion: err.expectedSettingsVersion,
                currentSettingsVersion: err.currentSettingsVersion,
            });
        }
        if (err.code === "ACCOUNT_NOT_FOUND") {
            return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        }
        if (err.code === "ACCOUNT_NOT_ACTIVE") {
            return res.status(409).json({ success: false, error: err.code });
        }
        if (/ACCOUNT_SETTINGS_|MAX_DRAWDOWN_PCT_RANGE/.test(err.message)) {
            return res.status(400).json({ success: false, error: err.message, fields: err.fields || [] });
        }
        log.error("Trading account settings update failed", {
            accountId: req.params.accountId,
            error: err.code || err.message,
        });
        return res.status(500).json({ success: false, error: "ACCOUNT_SETTINGS_UPDATE_FAILED" });
    }
});

accountConnectorRouter.get("/:accountId/funds/movements", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const account = await getOwnedTradingAccount(accountId, userId);
        if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });
        if (account.type !== "paper") {
            return res.status(409).json({ success: false, error: "LIVE_FUNDS_OPERATIONS_NOT_READY" });
        }
        const limit = req.query?.limit === undefined ? 50 : Number(req.query.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            return res.status(400).json({ success: false, error: "ACCOUNTING_CASH_HISTORY_LIMIT_INVALID" });
        }
        const movements = await accountingExecutionService.getCashMovements({
            userId,
            tradingAccountId: accountId,
            mode: "PAPER",
            limit,
        });
        return res.json({ success: true, payload: { movements, limit } });
    } catch (err) {
        const code = err.code || err.message;
        if (code === "ACCOUNTING_BOOK_NOT_FOUND") {
            return res.status(404).json({ success: false, error: code });
        }
        if (code === "ACCOUNTING_CASH_HISTORY_LIMIT_INVALID") {
            return res.status(400).json({ success: false, error: code });
        }
        log.error("Account cash movement history read failed", {
            accountId: req.params.accountId,
            errorCode: code,
        });
        return res.status(500).json({ success: false, error: "ACCOUNT_CASH_HISTORY_READ_FAILED" });
    }
});

accountConnectorRouter.post("/:accountId/funds/deposit", async (req, res) => (
    handleAccountCashMovement(req, res, "DEPOSIT")
));

accountConnectorRouter.post("/:accountId/funds/withdrawal", async (req, res) => (
    handleAccountCashMovement(req, res, "WITHDRAWAL")
));

accountConnectorRouter.get("/:accountId/diagnostics", async (req, res) => {
    try {
        const userId = req.user?.sub;
        const accountId = String(req.params.accountId || "");
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        const account = await getOwnedTradingAccount(accountId, userId);
        if (!account) return res.status(404).json({ success: false, error: "ACCOUNT_NOT_FOUND" });

        const [settings, connections] = await Promise.all([
            tradingAccountSettingsService.get(accountId),
            connectorSettingsService.listConnections(accountId, { includeRevoked: true }),
        ]);
        const runtimes = RuntimeRegistry.all()
            .filter((runtime) => runtime.accountId === accountId)
            .map((runtime) => {
                const risk = runtime.riskSettingsSnapshot || null;
                const dataPin = runtime.dataConnectionSnapshot || null;
                return {
                    runtimeId: runtime.runtimeId,
                    strategyName: runtime.strategyName,
                    symbol: runtime.symbol,
                    mode: runtime.mode,
                    actualState: runtime.actualState,
                    startedAt: runtime.startedAt,
                    risk: risk ? {
                        schemaVersion: risk.schemaVersion,
                        settingsVersion: risk.settingsVersion,
                        maxDrawdownPct: risk.maxDrawdownPct,
                        initialAllocation: runtime.riskInitialAllocation,
                        provenance: risk.provenance || "RUNTIME_PIN",
                        differsFromCurrent:
                            Number(risk.schemaVersion || 1) !== settings.schemaVersion
                            || Number(risk.settingsVersion || 0) !== settings.settingsVersion,
                    } : null,
                    dataConnection: dataPin ? {
                        connectionId: dataPin.connectionId,
                        connectorType: dataPin.connectorType,
                        settingsVersion: dataPin.settingsVersion,
                    } : null,
                };
            });

        let accounting = { status: "UNAVAILABLE" };
        try {
            const snapshot = await accountingExecutionService.getAccountSnapshot({
                userId,
                tradingAccountId: accountId,
                mode: String(account.type || "").toUpperCase(),
                leverage: String(String(account.type || "").toUpperCase() === "PAPER" ? PAPER_BROKER_DEFAULTS.LEVERAGE : 1),
            });
            if (snapshot) {
                accounting = {
                    status: "AVAILABLE",
                    valuationStatus: snapshot.valuationStatus,
                    currency: snapshot.currency,
                    bookId: snapshot.bookId,
                    asOf: snapshot.asOf || snapshot.updatedAt || null,
                };
            }
        } catch (error) {
            accounting = { status: "ERROR", errorCode: error.code || "ACCOUNTING_SNAPSHOT_READ_FAILED" };
        }

        return res.json({
            success: true,
            payload: {
                generatedAt: new Date().toISOString(),
                account: {
                    accountId: account.accountId,
                    type: account.type,
                    label: account.label,
                    status: account.status,
                    isDefault: account.isDefault,
                },
                settings: {
                    schemaVersion: settings.schemaVersion,
                    settingsVersion: settings.settingsVersion,
                    values: settings.values,
                    effective: settings.effective,
                    provenance: settings.provenance,
                    updatedAt: settings.updatedAt,
                },
                connections: (connections || []).map((item) => connectorSettingsService.toPublicConnection(item)),
                runtimes,
                accounting,
            },
        });
    } catch (err) {
        log.error("Trading account diagnostics read failed", {
            accountId: req.params.accountId,
            error: err.code || err.message,
        });
        return res.status(500).json({ success: false, error: "ACCOUNT_DIAGNOSTICS_READ_FAILED" });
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
        if (!result.ok) {
            const status = result.reasonCode === "ACCOUNT_HAS_ACTIVE_RUNTIMES" ? 409 : 400;
            return res.status(status).json({
                success: false,
                error: result.error,
                reasonCode: result.reasonCode,
                ...(result.runtimeIds ? { runtimeIds: result.runtimeIds } : {}),
            });
        }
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
        if (!await pluginInstallationRepository.isInstalled(userId, type)) {
            return res.status(409).json({ success: false, error: "PLUGIN_NOT_INSTALLED" });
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
        if (!await pluginInstallationRepository.isInstalled(userId, current.connectorType)) {
            return res.status(409).json({ success: false, error: "PLUGIN_NOT_INSTALLED" });
        }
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
        const deleted = await connectorSettingsService.deleteConnection(req.params.connectionId, accountId);
        if (!deleted) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
        res.json({ success: true, payload: deleted });
    } catch (err) {
        if (err.code === "CONNECTION_HAS_DEPENDENT_RUNTIMES") {
            return res.status(409).json({
                success: false,
                error: err.code,
                runtimeIds: err.runtimeIds || [],
            });
        }
        log.error("Provider connection permanent deletion failed", {
            accountId: req.params.accountId,
            connectionId: req.params.connectionId,
            error: err.code || err.message,
        });
        res.status(500).json({ success: false, error: "CONNECTION_DELETE_FAILED" });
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
                    balance: defaults.balance,
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
                initialCapital: financials?.balance ?? persisted?.initialCash ?? defaults.initialCash,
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
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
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
                    equity: null,
                    usedMargin: null,
                    availableMargin: null,
                    marginLevel: null,
                    valuationStatus: "UNAVAILABLE",
                }),
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, error: "ACCOUNT_RESET_FAILED", message: err.message });
    }
});

module.exports = router;
module.exports.accountConnectorRouter = accountConnectorRouter;
module.exports.accountRepository = accountRepository;
