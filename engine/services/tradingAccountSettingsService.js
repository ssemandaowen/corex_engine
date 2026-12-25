"use strict";

const db = require("@core/services/postgres");

const DEFAULT_MAX_DRAWDOWN_PCT = 10;
const SCHEMA_VERSION = 1;

const SETTINGS_SCHEMA = Object.freeze([
    Object.freeze({
        key: "maxDrawdownPct",
        scope: "account",
        section: "risk",
        group: "capital-protection",
        label: "Maximum drawdown",
        description: "Maximum decline from the runtime's initial allocation before new entries are blocked.",
        type: "number",
        unit: "percent",
        min: 0.1,
        max: 100,
        step: 0.1,
        default: DEFAULT_MAX_DRAWDOWN_PCT,
        required: true,
        nullable: false,
        sensitive: false,
        mutability: "editable",
        authority: "trading_account_settings.max_drawdown_pct",
        applyPolicy: "next-runtime",
        validation: "MAX_DRAWDOWN_PCT_RANGE",
    }),
]);

class TradingAccountSettingsService {
    async get(accountId) {
        if (!accountId) throw new Error("ACCOUNT_ID_REQUIRED");
        const { rows } = await db.query(
            `SELECT schema_version, settings_version, max_drawdown_pct, updated_at
             FROM trading_account_settings
             WHERE account_id = $1`,
            [accountId]
        );
        const row = rows?.[0] || null;
        const maxDrawdownPct = row
            ? Number(row.max_drawdown_pct)
            : DEFAULT_MAX_DRAWDOWN_PCT;
        return {
            schemaVersion: Number(row?.schema_version || SCHEMA_VERSION),
            settingsVersion: Number(row?.settings_version || 0),
            values: { maxDrawdownPct },
            effective: {
                maxDrawdownPct,
                applyPolicy: "NEXT_RUNTIME",
            },
            provenance: {
                maxDrawdownPct: row ? "ACCOUNT_SETTING" : "ENGINE_DEFAULT",
            },
            updatedAt: row?.updated_at || null,
            schema: SETTINGS_SCHEMA,
        };
    }

    async update(accountId, patch = {}, expectedSettingsVersion) {
        if (!accountId) throw new Error("ACCOUNT_ID_REQUIRED");
        if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
            throw new Error("ACCOUNT_SETTINGS_INVALID_PATCH");
        }
        const unknown = Object.keys(patch).filter((key) => key !== "maxDrawdownPct");
        if (unknown.length) {
            const error = new Error("ACCOUNT_SETTINGS_UNKNOWN_FIELDS");
            error.fields = unknown;
            throw error;
        }
        if (!Number.isInteger(expectedSettingsVersion) || expectedSettingsVersion < 0) {
            throw new Error("ACCOUNT_SETTINGS_EXPECTED_VERSION_REQUIRED");
        }
        if (typeof patch.maxDrawdownPct !== "number"
            || !Number.isFinite(patch.maxDrawdownPct)
            || patch.maxDrawdownPct < 0.1
            || patch.maxDrawdownPct > 100) {
            throw new Error("MAX_DRAWDOWN_PCT_RANGE");
        }

        const client = await db.getPool().connect();
        try {
            await client.query("BEGIN");
            const account = await client.query(
                `SELECT account_id, status
                 FROM trading_accounts
                 WHERE account_id = $1
                 FOR UPDATE`,
                [accountId]
            );
            if (!account.rows?.[0]) {
                const error = new Error("ACCOUNT_NOT_FOUND");
                error.code = "ACCOUNT_NOT_FOUND";
                throw error;
            }
            if (String(account.rows[0].status).toLowerCase() !== "active") {
                const error = new Error("ACCOUNT_NOT_ACTIVE");
                error.code = "ACCOUNT_NOT_ACTIVE";
                throw error;
            }

            const currentResult = await client.query(
                `SELECT settings_version
                 FROM trading_account_settings
                 WHERE account_id = $1
                 FOR UPDATE`,
                [accountId]
            );
            const currentVersion = Number(currentResult.rows?.[0]?.settings_version || 0);
            if (currentVersion !== expectedSettingsVersion) {
                const error = new Error("ACCOUNT_SETTINGS_VERSION_CONFLICT");
                error.code = "ACCOUNT_SETTINGS_VERSION_CONFLICT";
                error.expectedSettingsVersion = expectedSettingsVersion;
                error.currentSettingsVersion = currentVersion;
                throw error;
            }

            const nextVersion = currentVersion + 1;
            await client.query(
                `INSERT INTO trading_account_settings
                    (account_id, schema_version, settings_version, max_drawdown_pct, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, NOW(), NOW())
                 ON CONFLICT (account_id) DO UPDATE
                 SET schema_version = EXCLUDED.schema_version,
                     settings_version = EXCLUDED.settings_version,
                     max_drawdown_pct = EXCLUDED.max_drawdown_pct,
                     updated_at = NOW()`,
                [accountId, SCHEMA_VERSION, nextVersion, patch.maxDrawdownPct]
            );
            await client.query("COMMIT");
            return this.get(accountId);
        } catch (error) {
            try { await client.query("ROLLBACK"); } catch (_) {}
            throw error;
        } finally {
            client.release();
        }
    }

    async getEffectiveForRuntime(accountId) {
        if (!accountId || (typeof db.hasDbConfig === "function" && !db.hasDbConfig())) return {
            schemaVersion: SCHEMA_VERSION,
            settingsVersion: 0,
            maxDrawdownPct: DEFAULT_MAX_DRAWDOWN_PCT,
            provenance: "ENGINE_DEFAULT",
        };
        const settings = await this.get(accountId);
        return {
            schemaVersion: settings.schemaVersion,
            settingsVersion: settings.settingsVersion,
            maxDrawdownPct: settings.values.maxDrawdownPct,
            provenance: settings.provenance.maxDrawdownPct,
        };
    }
}

module.exports = new TradingAccountSettingsService();
module.exports.SETTINGS_SCHEMA = SETTINGS_SCHEMA;
module.exports.DEFAULT_MAX_DRAWDOWN_PCT = DEFAULT_MAX_DRAWDOWN_PCT;
