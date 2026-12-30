"use strict";

function codedError(code, cause) {
    const error = new Error(code);
    error.code = code;
    if (cause) error.cause = cause;
    return error;
}

class RuntimeDesiredStateRepository {
    constructor({ db } = {}) {
        if (!db || typeof db.query !== "function") {
            throw new TypeError("RuntimeDesiredStateRepository requires a db query adapter");
        }
        this.db = db;
    }

    async listActive() {
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return [];
        const { rows } = await this.db.query(
            `SELECT
                runtime_id,
                strategy_name,
                user_id,
                account_id,
                symbol,
                runtime_mode,
                params,
                to_jsonb(runtime_row)->>'data_connection_id' AS data_connection_id,
                NULLIF(to_jsonb(runtime_row)->>'data_connection_settings_version', '') AS data_connection_settings_version,
                to_jsonb(runtime_row)->>'data_connection_mode' AS data_connection_mode,
                NULLIF(to_jsonb(runtime_row)->>'risk_schema_version', '') AS risk_schema_version,
                NULLIF(to_jsonb(runtime_row)->>'risk_settings_version', '') AS risk_settings_version,
                NULLIF(to_jsonb(runtime_row)->>'risk_max_drawdown_pct', '') AS risk_max_drawdown_pct,
                NULLIF(to_jsonb(runtime_row)->>'risk_initial_allocation', '') AS risk_initial_allocation
             FROM strategy_runtimes AS runtime_row
             WHERE actual_state = 'ACTIVE'
             ORDER BY strategy_name ASC`
        );
        return (rows || []).map((row) => ({
            ...row,
            data_connection_id: row.data_connection_id || null,
            data_connection_settings_version: row.data_connection_settings_version == null
                ? null
                : Number(row.data_connection_settings_version),
            data_connection_mode: row.data_connection_mode || null,
            risk_schema_version: Number(row.risk_schema_version || 1),
            risk_settings_version: Number(row.risk_settings_version || 0),
            risk_max_drawdown_pct: Number(row.risk_max_drawdown_pct || 10),
            risk_initial_allocation: Number(row.risk_initial_allocation || 100000)
        }));
    }

    async save({
        runtimeId,
        strategyName,
        userId,
        accountId,
        symbol,
        mode,
        params,
        dataConnectionId = null,
        dataConnectionSettingsVersion = null,
        riskSettingsSnapshot = null,
        riskInitialAllocation = 100000
    }) {
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) {
            if (dataConnectionId) throw codedError("RUNTIME_PERSISTENCE_REQUIRED");
            return;
        }

        const values = [
            runtimeId,
            userId,
            accountId || null,
            strategyName,
            symbol,
            mode,
            JSON.stringify(params || {})
        ];
        const riskSchemaVersion = Number(riskSettingsSnapshot?.schemaVersion || 1);
        const riskSettingsVersion = Number(riskSettingsSnapshot?.settingsVersion || 0);
        const riskMaxDrawdownPct = Number(riskSettingsSnapshot?.maxDrawdownPct ?? 10);
        const normalizedRiskInitialAllocation = Number(riskInitialAllocation);
        if (!Number.isSafeInteger(riskSchemaVersion) || riskSchemaVersion < 1
            || !Number.isSafeInteger(riskSettingsVersion) || riskSettingsVersion < 0
            || !Number.isFinite(riskMaxDrawdownPct) || riskMaxDrawdownPct <= 0 || riskMaxDrawdownPct > 100
            || !Number.isFinite(normalizedRiskInitialAllocation) || normalizedRiskInitialAllocation <= 0) {
            throw codedError("RUNTIME_RISK_SETTINGS_SNAPSHOT_INVALID");
        }

        if (dataConnectionId) {
            const version = Number(dataConnectionSettingsVersion);
            if (!Number.isSafeInteger(version) || version < 1) {
                throw codedError("DATA_CONNECTION_SETTINGS_VERSION_REQUIRED");
            }

            try {
                await this.db.query(
                    `INSERT INTO strategy_runtimes (
                        runtime_id, user_id, account_id, strategy_name, symbol,
                        runtime_mode, actual_state, params, data_connection_id,
                        data_connection_settings_version, data_connection_mode,
                        risk_schema_version, risk_settings_version, risk_max_drawdown_pct, risk_initial_allocation, updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9, 'PINNED', $10, $11, $12, $13, NOW())
                     ON CONFLICT (runtime_id) DO UPDATE
                     SET account_id = EXCLUDED.account_id,
                         actual_state = 'ACTIVE',
                         params = EXCLUDED.params,
                         data_connection_id = EXCLUDED.data_connection_id,
                         data_connection_settings_version = EXCLUDED.data_connection_settings_version,
                         data_connection_mode = 'PINNED',
                         risk_schema_version = EXCLUDED.risk_schema_version,
                         risk_settings_version = EXCLUDED.risk_settings_version,
                         risk_max_drawdown_pct = EXCLUDED.risk_max_drawdown_pct,
                         risk_initial_allocation = EXCLUDED.risk_initial_allocation,
                         updated_at = NOW()`,
                    [...values, dataConnectionId, version, riskSchemaVersion, riskSettingsVersion, riskMaxDrawdownPct, normalizedRiskInitialAllocation]
                );
            } catch (error) {
                if (/risk_(schema_version|settings_version|max_drawdown_pct|initial_allocation)/i.test(error?.message || "")) {
                    throw codedError("RUNTIME_RISK_SETTINGS_SCHEMA_REQUIRED", error);
                }
                if (error?.code === "42703" || /data_connection_(id|settings_version)/i.test(error?.message || "")) {
                    throw codedError("RUNTIME_CONNECTION_PERSISTENCE_SCHEMA_REQUIRED", error);
                }
                throw error;
            }
            return;
        }

        try {
            await this.db.query(
                `INSERT INTO strategy_runtimes (
                    runtime_id, user_id, account_id, strategy_name, symbol,
                    runtime_mode, actual_state, params, data_connection_id,
                    data_connection_settings_version, data_connection_mode,
                    risk_schema_version, risk_settings_version, risk_max_drawdown_pct, risk_initial_allocation, updated_at
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, NULL, NULL, 'LEGACY', $8, $9, $10, $11, NOW())
                 ON CONFLICT (runtime_id) DO UPDATE
                 SET account_id = EXCLUDED.account_id,
                     actual_state = 'ACTIVE',
                     params = EXCLUDED.params,
                     data_connection_id = NULL,
                     data_connection_settings_version = NULL,
                     data_connection_mode = 'LEGACY',
                     risk_schema_version = EXCLUDED.risk_schema_version,
                     risk_settings_version = EXCLUDED.risk_settings_version,
                     risk_max_drawdown_pct = EXCLUDED.risk_max_drawdown_pct,
                     risk_initial_allocation = EXCLUDED.risk_initial_allocation,
                     updated_at = NOW()`,
                [...values, riskSchemaVersion, riskSettingsVersion, riskMaxDrawdownPct, normalizedRiskInitialAllocation]
            );
        } catch (error) {
            if (/risk_(schema_version|settings_version|max_drawdown_pct|initial_allocation)/i.test(error?.message || "")) {
                throw codedError("RUNTIME_RISK_SETTINGS_SCHEMA_REQUIRED", error);
            }
            if (error?.code !== "42703" && !/data_connection_(id|settings_version|mode)/i.test(error?.message || "")) {
                throw error;
            }
            // Compatibility with pre-036 databases: legacy starts remain
            // persistable, while explicitly pinned starts fail closed above.
            await this.db.query(
                `INSERT INTO strategy_runtimes (runtime_id, user_id, account_id, strategy_name, symbol, runtime_mode, actual_state, params, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, NOW())
                 ON CONFLICT (runtime_id) DO UPDATE
                 SET account_id = EXCLUDED.account_id, actual_state = 'ACTIVE', params = EXCLUDED.params, updated_at = NOW()`,
                values
            );
        }
    }

    async loadRuntimeState(runtimeId, userId) {
        const id = String(runtimeId || "").trim();
        const owner = String(userId || "").trim();
        if (!id || !owner) throw codedError("RUNTIME_STATE_OWNER_REQUIRED");
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return null;
        const { rows } = await this.db.query(
            "SELECT runtime_state_data FROM strategy_runtimes WHERE runtime_id = $1 AND user_id = $2 LIMIT 1",
            [id, owner]
        );
        return rows?.[0]?.runtime_state_data ?? null;
    }

    async saveRuntimeState(runtimeId, userId, data) {
        const id = String(runtimeId || "").trim();
        const owner = String(userId || "").trim();
        if (!id || !owner) throw codedError("RUNTIME_STATE_OWNER_REQUIRED");
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return false;
        const { rowCount = 0 } = await this.db.query(
            "UPDATE strategy_runtimes SET runtime_state_data = $1::jsonb, updated_at = NOW() WHERE runtime_id = $2 AND user_id = $3",
            [JSON.stringify(data && typeof data === "object" ? data : {}), id, owner]
        );
        if (rowCount !== 1) throw codedError("RUNTIME_STATE_PERSISTENCE_TARGET_MISSING");
        return true;
    }

    async markStopped(runtimeId) {
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return;
        await this.db.query(
            "UPDATE strategy_runtimes SET actual_state = 'STOPPED', updated_at = NOW() WHERE runtime_id = $1",
            [runtimeId]
        );
    }

    async markStoppedMany(runtimeIds) {
        const ids = Array.from(new Set((Array.isArray(runtimeIds) ? runtimeIds : [])
            .map((value) => String(value || "").trim())
            .filter(Boolean)));
        if (!ids.length) return;
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return;
        await this.db.query(
            "UPDATE strategy_runtimes SET actual_state = 'STOPPED', updated_at = NOW() WHERE runtime_id = ANY($1::text[])",
            [ids]
        );
    }

    async markStoppedManyForUser(runtimeIds, userId) {
        const ids = Array.from(new Set((Array.isArray(runtimeIds) ? runtimeIds : [])
            .map((value) => String(value || "").trim())
            .filter(Boolean)));
        const owner = String(userId || "").trim();
        if (!ids.length || !owner) return 0;
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return 0;
        const { rowCount = 0 } = await this.db.query(
            "UPDATE strategy_runtimes SET actual_state = 'STOPPED', updated_at = NOW() WHERE runtime_id = ANY($1::text[]) AND user_id = $2",
            [ids, owner]
        );
        return rowCount;
    }

    async markUnpinnedActiveStopped(runtimeId, dataConnectionMode) {
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return false;
        if (!["UNRESOLVED", "LEGACY"].includes(dataConnectionMode)) {
            throw new TypeError("Only UNRESOLVED or LEGACY runtime rows can be reconciled");
        }
        const { rowCount = 0 } = await this.db.query(
            `UPDATE strategy_runtimes
                SET actual_state = 'STOPPED', updated_at = NOW()
              WHERE runtime_id = $1
                AND actual_state = 'ACTIVE'
                AND data_connection_mode = $2`,
            [runtimeId, dataConnectionMode]
        );
        return rowCount > 0;
    }
}

module.exports = RuntimeDesiredStateRepository;
