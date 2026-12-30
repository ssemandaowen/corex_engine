"use strict";

const db = require("@core/services/postgres");
const logger = require("@utils/logger");
const log = logger.createModuleLogger("USER_ENGINE_SETTINGS");

const USER_ENGINE_SETTINGS_SCHEMA_VERSION = 1;
const USER_ENGINE_SETTINGS_SCHEMA = Object.freeze([
    Object.freeze({
        key: "maxConcurrentStrategies",
        scope: "user",
        section: "execution-defaults",
        label: "Maximum concurrent strategies",
        description: "Legacy persisted preference; the current runtime admission path does not consume this value.",
        type: "integer",
        min: 1,
        max: 100,
        default: 3,
        mutability: "editable",
        operationalStatus: "PERSISTED_ONLY",
        authority: "user_engine_settings.max_concurrent_strategies",
        applyPolicy: "NOT_WIRED",
    }),
    Object.freeze({
        key: "defaultPaperBalance",
        scope: "user",
        section: "account-defaults",
        label: "Default PAPER balance",
        description: "Legacy persisted preference; new account funding is initialized by CoreX Accounting and current account creation defaults.",
        type: "number",
        min: 0.01,
        max: 1000000000000,
        default: 100000,
        unit: "currency",
        mutability: "editable",
        operationalStatus: "PERSISTED_ONLY",
        authority: "user_engine_settings.default_paper_balance",
        applyPolicy: "NOT_WIRED",
    }),
    Object.freeze({
        key: "defaultTimeframe",
        scope: "user",
        section: "execution-defaults",
        label: "Default timeframe",
        description: "Saved as a user preference; callers must explicitly consume it when creating a run.",
        type: "enum",
        options: ["1m", "5m", "15m", "1h", "4h", "1d"],
        default: "1m",
        mutability: "editable",
        operationalStatus: "PERSISTED_ONLY",
        authority: "user_engine_settings.default_timeframe",
        applyPolicy: "NOT_WIRED",
    }),
    Object.freeze({
        key: "defaultMode",
        scope: "user",
        section: "execution-defaults",
        label: "Default operating mode",
        description: "Saved as a user preference. LIVE remains unavailable and is rejected.",
        type: "enum",
        options: ["PAPER", "BACKTEST"],
        default: "PAPER",
        mutability: "editable",
        operationalStatus: "PERSISTED_ONLY",
        authority: "user_engine_settings.default_mode",
        applyPolicy: "NOT_WIRED",
    }),
    Object.freeze({
        key: "riskMaxDailyLossPct",
        scope: "user",
        section: "legacy-risk",
        label: "Legacy maximum daily loss",
        description: "Deprecated user-wide field; not consumed by the universal account risk gate.",
        type: "number",
        mutability: "read-only",
        operationalStatus: "DEPRECATED_NOT_ENFORCED",
        authority: "user_engine_settings.risk_max_daily_loss_pct",
        applyPolicy: "NONE",
    }),
    Object.freeze({
        key: "riskMaxPositionPct",
        scope: "user",
        section: "legacy-risk",
        label: "Legacy maximum position size",
        description: "Deprecated user-wide field; not consumed by the universal account risk gate.",
        type: "number",
        mutability: "read-only",
        operationalStatus: "DEPRECATED_NOT_ENFORCED",
        authority: "user_engine_settings.risk_max_position_pct",
        applyPolicy: "NONE",
    }),
    Object.freeze({
        key: "notifications",
        scope: "user",
        section: "notifications",
        label: "Notification preferences",
        description: "Legacy opaque JSON; no typed delivery schema is currently implemented.",
        type: "object",
        mutability: "legacy",
        operationalStatus: "PERSISTED_ONLY",
        authority: "user_engine_settings.notifications_json",
        applyPolicy: "NOT_WIRED",
    }),
]);

class UserEngineSettingsService {
    async get(userId) {
        if (!userId) throw new Error("userId is required");

        const { rows } = await db.query(
            `SELECT *
             FROM user_engine_settings
             WHERE user_id = $1
             LIMIT 1`,
            [userId]
        );

        if (!rows?.[0]) {
            return this._defaults();
        }

        return this._fromRow(rows[0]);
    }

    async update(userId, patch = {}) {
        if (!userId) throw new Error("userId is required");
        this._validatePatch(patch);

        const current = await this.get(userId);
        const merged = this._merge(current, patch);

        const result = await db.query(
            `INSERT INTO user_engine_settings
                 (user_id, max_concurrent_strategies, default_paper_balance, default_timeframe,
                  default_mode, risk_max_daily_loss_pct, risk_max_position_pct,
                  notifications_json, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
             ON CONFLICT (user_id) DO UPDATE
             SET max_concurrent_strategies = EXCLUDED.max_concurrent_strategies,
                 default_paper_balance     = EXCLUDED.default_paper_balance,
                 default_timeframe         = EXCLUDED.default_timeframe,
                 default_mode              = EXCLUDED.default_mode,
                 risk_max_daily_loss_pct   = EXCLUDED.risk_max_daily_loss_pct,
                 risk_max_position_pct     = EXCLUDED.risk_max_position_pct,
                 notifications_json        = EXCLUDED.notifications_json,
                 updated_at                = NOW()
             RETURNING *`,
            [
                userId,
                merged.maxConcurrentStrategies,
                merged.defaultPaperBalance,
                merged.defaultTimeframe,
                merged.defaultMode,
                merged.riskMaxDailyLossPct,
                merged.riskMaxPositionPct,
                JSON.stringify(merged.notifications || {})
            ]
        );

        return this._fromRow(result.rows?.[0] || { user_id: userId, ...merged });
    }

    getSchema() {
        return {
            schemaVersion: USER_ENGINE_SETTINGS_SCHEMA_VERSION,
            scope: "user",
            fields: USER_ENGINE_SETTINGS_SCHEMA,
        };
    }

    _validatePatch(patch = {}) {
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
            throw new Error("USER_ENGINE_SETTINGS_INVALID_PATCH");
        }
        const allowed = new Set([
            "maxConcurrentStrategies",
            "defaultPaperBalance",
            "defaultTimeframe",
            "defaultMode",
            "riskMaxDailyLossPct",
            "riskMaxPositionPct",
            "notifications",
            "userId",
        ]);
        const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
        if (unknown.length) {
            const error = new Error("USER_ENGINE_SETTINGS_UNKNOWN_FIELDS");
            error.fields = unknown;
            throw error;
        }
        if (patch.maxConcurrentStrategies !== undefined
            && (!Number.isInteger(patch.maxConcurrentStrategies)
                || patch.maxConcurrentStrategies < 1
                || patch.maxConcurrentStrategies > 100)) {
            throw new Error("MAX_CONCURRENT_STRATEGIES_RANGE");
        }
        if (patch.defaultPaperBalance !== undefined
            && (typeof patch.defaultPaperBalance !== "number"
                || !Number.isFinite(patch.defaultPaperBalance)
                || patch.defaultPaperBalance < 0.01
                || patch.defaultPaperBalance > 1000000000000)) {
            throw new Error("DEFAULT_PAPER_BALANCE_RANGE");
        }
        if (patch.defaultTimeframe !== undefined
            && !["1m", "5m", "15m", "1h", "4h", "1d"].includes(patch.defaultTimeframe)) {
            throw new Error("DEFAULT_TIMEFRAME_UNSUPPORTED");
        }
        if (patch.defaultMode !== undefined
            && !["PAPER", "BACKTEST"].includes(String(patch.defaultMode).toUpperCase())) {
            throw new Error("DEFAULT_MODE_UNAVAILABLE");
        }
        if (patch.notifications !== undefined) {
            if (!patch.notifications || typeof patch.notifications !== "object" || Array.isArray(patch.notifications)) {
                throw new Error("NOTIFICATIONS_OBJECT_REQUIRED");
            }
            if (JSON.stringify(patch.notifications).length > 16384) {
                throw new Error("NOTIFICATIONS_PAYLOAD_TOO_LARGE");
            }
        }
        // riskMaxDailyLossPct and riskMaxPositionPct are accepted for
        // compatibility with older clients but are intentionally not writable.
    }

    _defaults() {
        return {
            schemaVersion: USER_ENGINE_SETTINGS_SCHEMA_VERSION,
            schema: USER_ENGINE_SETTINGS_SCHEMA,
            userId: null,
            maxConcurrentStrategies: 3,
            defaultPaperBalance: 100000,
            defaultTimeframe: "1m",
            defaultMode: "PAPER",
            riskMaxDailyLossPct: null,
            riskMaxPositionPct: null,
            notifications: {}
        };
    }

    _fromRow(row = {}) {
        return {
            schemaVersion: USER_ENGINE_SETTINGS_SCHEMA_VERSION,
            schema: USER_ENGINE_SETTINGS_SCHEMA,
            userId: row.user_id || null,
            maxConcurrentStrategies: Number(row.max_concurrent_strategies ?? 3),
            defaultPaperBalance: Number(row.default_paper_balance ?? 100000),
            defaultTimeframe: String(row.default_timeframe || "1m"),
            defaultMode: String(row.default_mode || "PAPER").toUpperCase(),
            riskMaxDailyLossPct: row.risk_max_daily_loss_pct !== null ? Number(row.risk_max_daily_loss_pct) : null,
            riskMaxPositionPct: row.risk_max_position_pct !== null ? Number(row.risk_max_position_pct) : null,
            notifications: (row.notifications_json && typeof row.notifications_json === "object")
                ? row.notifications_json
                : {}
        };
    }

    _merge(current = {}, patch = {}) {
        const out = { ...current };
        const map = {
            maxConcurrentStrategies: "maxConcurrentStrategies",
            defaultPaperBalance: "defaultPaperBalance",
            defaultTimeframe: "defaultTimeframe",
            defaultMode: "defaultMode",
            notifications: "notifications"
        };
        for (const [camel, snake] of Object.entries(map)) {
            if (patch[camel] !== undefined) out[snake] = patch[camel];
        }
        return out;
    }
}

module.exports = new UserEngineSettingsService();
