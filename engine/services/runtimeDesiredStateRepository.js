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
                to_jsonb(runtime_row)->>'data_connection_mode' AS data_connection_mode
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
            data_connection_mode: row.data_connection_mode || null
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
        dataConnectionSettingsVersion = null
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
                        data_connection_settings_version, data_connection_mode, updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, $8, $9, 'PINNED', NOW())
                     ON CONFLICT (runtime_id) DO UPDATE
                     SET account_id = EXCLUDED.account_id,
                         actual_state = 'ACTIVE',
                         params = EXCLUDED.params,
                         data_connection_id = EXCLUDED.data_connection_id,
                         data_connection_settings_version = EXCLUDED.data_connection_settings_version,
                         data_connection_mode = 'PINNED',
                         updated_at = NOW()`,
                    [...values, dataConnectionId, version]
                );
            } catch (error) {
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
                    data_connection_settings_version, data_connection_mode, updated_at
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', $7, NULL, NULL, 'LEGACY', NOW())
                 ON CONFLICT (runtime_id) DO UPDATE
                 SET account_id = EXCLUDED.account_id,
                     actual_state = 'ACTIVE',
                     params = EXCLUDED.params,
                     data_connection_id = NULL,
                     data_connection_settings_version = NULL,
                     data_connection_mode = 'LEGACY',
                     updated_at = NOW()`,
                values
            );
        } catch (error) {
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

    async markStopped(runtimeId) {
        if (typeof this.db.hasDbConfig === "function" && !this.db.hasDbConfig()) return;
        await this.db.query(
            "UPDATE strategy_runtimes SET actual_state = 'STOPPED', updated_at = NOW() WHERE runtime_id = $1",
            [runtimeId]
        );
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
