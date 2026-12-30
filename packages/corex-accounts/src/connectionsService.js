"use strict";

const { Pool } = require("pg");
const secretsVault = require("@core/services/secretsVault");
const logger = require("@utils/logger");
const log = logger.createModuleLogger("CONNECTOR_SETTINGS");

const CONNECTOR_SCHEMAS = {
    // Execution connectors are owned by corex-accounts. Data connector schemas
    // are contributed by corex-market-data plugins during engine bootstrap.
    paper: { axis: "execution", config: {}, secrets: [] },
    metaapi: {
        axis: "execution",
        config: {
            accountId: { type: "string", required: true },
            region: { type: "string", default: "mt4-us-01" }
        },
        secrets: ["token"]
    }
};

function validateConnectorSchema(connectorType, schema) {
    if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(String(connectorType || ""))) {
        throw new Error("CONNECTOR_TYPE_INVALID");
    }
    if (!schema || !["data", "execution"].includes(schema.axis)) {
        throw new Error("CONNECTOR_AXIS_INVALID");
    }
    if (!schema.config || typeof schema.config !== "object" || Array.isArray(schema.config)) {
        throw new Error("CONNECTOR_CONFIG_SCHEMA_INVALID");
    }
    if (!Array.isArray(schema.secrets) || schema.secrets.some((key) => typeof key !== "string" || !key)) {
        throw new Error("CONNECTOR_SECRET_SCHEMA_INVALID");
    }
    for (const [key, field] of Object.entries(schema.config)) {
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || !field || typeof field !== "object") {
            throw new Error("CONNECTOR_CONFIG_FIELD_INVALID");
        }
        if (field.type && !["string", "number", "boolean"].includes(field.type)) {
            throw new Error("CONNECTOR_CONFIG_FIELD_TYPE_INVALID");
        }
    }
    return Object.freeze({
        axis: schema.axis,
        config: Object.freeze({ ...schema.config }),
        secrets: Object.freeze([...new Set(schema.secrets)]),
        version: String(schema.version || "1")
    });
}

/**
 * Register a connector contributed by a provider package during engine startup.
 * The catalogue is assembled from registered capabilities, not frontend constants.
 */
function registerConnectorSchema(connectorType, schema, { replace = false } = {}) {
    const id = String(connectorType || "").trim().toLowerCase();
    const normalized = validateConnectorSchema(id, schema);
    if (Object.prototype.hasOwnProperty.call(CONNECTOR_SCHEMAS, id) && !replace) {
        throw new Error("CONNECTOR_TYPE_ALREADY_REGISTERED");
    }
    CONNECTOR_SCHEMAS[id] = normalized;
    return normalized;
}

function getConnectorSchema(connectorType) {
    return CONNECTOR_SCHEMAS[String(connectorType || "").trim().toLowerCase()] || null;
}

function listConnectorSchemas() {
    return Object.entries(CONNECTOR_SCHEMAS).map(([connectorType, schema]) => ({
        connectorType,
        ...schema,
        config: { ...schema.config },
        secrets: [...schema.secrets]
    }));
}

class ConnectionsService {
    constructor({ pool } = {}) {
        this._pool = pool || this._createPool();
    }

    _createPool() {
        return new Pool({
            host: process.env.PGHOST,
            port: Number(process.env.PGPORT || 5432),
            user: process.env.PGUSER,
            password: process.env.PGPASSWORD,
            database: process.env.PGDATABASE,
            max: 5,
        });
    }

    _mapConnectionRow(row) {
        if (!row) return null;
        const creds = typeof row.credentials === "string" ? JSON.parse(row.credentials) : row.credentials;
        if (!creds || typeof creds !== "object" || Array.isArray(creds)) {
            throw new Error("CONNECTION_CREDENTIAL_SCHEMA_INVALID");
        }
        const storedCredentials = creds;
        const credentialsEncrypted = Object.values(storedCredentials).every((value) =>
            typeof value === "string" && secretsVault.isEncryptedString(value)
        );
        let secrets = {};
        try {
            secrets = this._decryptSecrets(storedCredentials);
        } catch (err) {
            log.warn(`Failed to decrypt secrets for connection ${row.connection_id}: ${err.message}`);
            throw new Error("CONNECTION_CREDENTIAL_DECRYPTION_FAILED");
        }
        const config = typeof row.config_json === "string" ? JSON.parse(row.config_json) : (row.config_json || {});
        return {
            connectionId: row.connection_id,
            accountId: row.account_id,
            connectorType: row.connector_type,
            status: row.status,
            settingsVersion: Number(row.settings_version || 1),
            credentialsComplete: row.credentials_complete == null ? true : Boolean(row.credentials_complete),
            credentialsEncrypted,
            config,
            secrets
        };
    }

    async getConnection(accountId, connectorType) {
        if (!accountId || !connectorType) throw new Error("accountId and connectorType are required");
        const { rows } = await this._pool.query(
            `SELECT connection_id, account_id, connector_type, status, credentials, config_json, settings_version
             FROM connections
             WHERE account_id = $1 AND connector_type = $2 AND status = 'active'
             ORDER BY created_at DESC, connection_id DESC
             LIMIT 1`,
            [accountId, connectorType]
        );
        return this._mapConnectionRow(rows?.[0]);
    }

    async getConnectionById(connectionId, accountId) {
        if (!connectionId) throw new Error("connectionId is required");
        const values = [connectionId];
        let accountClause = "";
        if (accountId) {
            values.push(accountId);
            accountClause = " AND account_id = $2";
        }
        const { rows } = await this._pool.query(
            `SELECT connection_id, account_id, connector_type, status, credentials, config_json, settings_version
             FROM connections WHERE connection_id = $1${accountClause} LIMIT 1`,
            values
        );
        return this._mapConnectionRow(rows?.[0]);
    }

    async getConnectionVersion(connectionId, accountId, settingsVersion) {
        if (!connectionId || !accountId) throw new Error("connectionId and accountId are required");
        const version = Number(settingsVersion);
        if (!Number.isSafeInteger(version) || version < 1) throw new Error("CONNECTION_SETTINGS_VERSION_INVALID");
        const { rows } = await this._pool.query(
            `SELECT c.connection_id, c.account_id, c.connector_type, c.status,
                    v.credentials, v.config_json, v.settings_version
             FROM connections c
             JOIN connection_settings_versions v
               ON v.connection_id = c.connection_id
             WHERE c.connection_id = $1
               AND c.account_id = $2
               AND v.settings_version = $3
             LIMIT 1`,
            [connectionId, accountId, version]
        );
        return this._mapConnectionRow(rows?.[0]);
    }

    async listConnections(accountId, { includeRevoked = false, includeDisabled = true } = {}) {
        if (!accountId) throw new Error("accountId is required");
        const { rows } = await this._pool.query(
            `SELECT connection_id, account_id, connector_type, status, credentials, config_json, settings_version
             FROM connections WHERE account_id = $1 ${includeRevoked ? "" : (includeDisabled ? "AND status IN ('active', 'disabled')" : "AND status = 'active'")}
             ORDER BY created_at ASC, connection_id ASC`,
            [accountId]
        );
        return (rows || []).map((row) => this._mapConnectionRow(row));
    }

    /**
     * List account-owned connections without reading or decrypting credentials.
     * Runtime selection only needs identity and axis; secrets must never be
     * pulled into a selection/decision path.
     */
    async listConnectionSummaries(accountId, { includeRevoked = false } = {}) {
        if (!accountId) throw new Error("accountId is required");
        const { rows } = await this._pool.query(
            `SELECT connection_id, account_id, connector_type, status, settings_version
             FROM connections WHERE account_id = $1 ${includeRevoked ? "" : "AND status = 'active'"}
             ORDER BY created_at ASC, connection_id ASC`,
            [accountId]
        );
        return (rows || []).map((row) => ({
            connectionId: row.connection_id,
            accountId: row.account_id,
            connectorType: row.connector_type,
            status: row.status,
            settingsVersion: Number(row.settings_version || 1)
        }));
    }

    async updateConnectionConfig(connectionId, accountId, config = {}) {
        if (!connectionId || !accountId) throw new Error("connectionId and accountId are required");
        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            const currentResult = await client.query(
                `SELECT connector_type, credentials, settings_version
                 FROM connections
                 WHERE connection_id = $1 AND account_id = $2
                 FOR UPDATE`,
                [connectionId, accountId]
            );
            const current = currentResult.rows?.[0];
            if (!current) throw new Error("CONNECTION_NOT_FOUND");
            const normalizedConfig = this._normalizeConfig(current.connector_type, config);
            const storedCredentials = typeof current.credentials === "string"
                ? JSON.parse(current.credentials)
                : (current.credentials || {});
            const allEncrypted = Object.values(storedCredentials).every((value) =>
                typeof value === "string" && secretsVault.isEncryptedString(value)
            );
            if (!allEncrypted) throw new Error("CONNECTION_CREDENTIALS_NOT_ENCRYPTED");

            const updated = await client.query(
                `UPDATE connections
                 SET config_json = $3::jsonb, settings_version = settings_version + 1
                 WHERE connection_id = $1 AND account_id = $2
                 RETURNING connection_id, settings_version`,
                [connectionId, accountId, JSON.stringify(normalizedConfig)]
            );
            const result = updated.rows?.[0];
            if (!result) throw new Error("CONNECTION_NOT_FOUND");
            await client.query(
                `INSERT INTO connection_settings_versions
                    (connection_id, settings_version, config_json, credentials)
                 VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
                [connectionId, Number(result.settings_version), JSON.stringify(normalizedConfig), JSON.stringify(storedCredentials)]
            );
            await client.query("COMMIT");
            return { connectionId, settingsVersion: Number(result.settings_version) };
        } catch (error) {
            try { await client.query("ROLLBACK"); } catch (_) {}
            throw error;
        } finally {
            client.release();
        }
    }

    async updateConnectionStatus(connectionId, accountId, status) {
        if (!connectionId || !accountId) throw new Error("connectionId and accountId are required");
        const nextStatus = String(status || "").trim().toLowerCase();
        if (!["active", "disabled"].includes(nextStatus)) throw new Error("CONNECTION_STATUS_INVALID");
        const { rows } = await this._pool.query(
            `UPDATE connections
             SET status = $3
             WHERE connection_id = $1 AND account_id = $2 AND status <> 'revoked'
             RETURNING connection_id, status`,
            [connectionId, accountId, nextStatus]
        );
        if (!rows?.[0]) throw new Error("CONNECTION_NOT_FOUND");
        return { connectionId, status: rows[0].status };
    }

    async revokeConnection(connectionId, accountId) {
        if (!connectionId || !accountId) throw new Error("connectionId and accountId are required");
        const { rowCount } = await this._pool.query(
            `UPDATE connections SET status = 'revoked'
             WHERE connection_id = $1 AND account_id = $2 AND status <> 'revoked'`,
            [connectionId, accountId]
        );
        return rowCount > 0;
    }

    /**
     * Permanently delete an account-owned connection and all encrypted settings
     * revisions. Non-stopped runtime pins block deletion; stopped runtime pins
     * are detached only after a non-secret audit record is written.
     */
    async deleteConnection(connectionId, accountId) {
        if (!connectionId || !accountId) throw new Error("connectionId and accountId are required");
        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            const connectionResult = await client.query(
                `SELECT connection_id, account_id, connector_type
                 FROM connections
                 WHERE connection_id = $1 AND account_id = $2
                 FOR UPDATE`,
                [connectionId, accountId]
            );
            const connection = connectionResult.rows?.[0];
            if (!connection) {
                await client.query("COMMIT");
                return false;
            }

            const runtimeResult = await client.query(
                `SELECT runtime_id, actual_state, data_connection_settings_version
                 FROM strategy_runtimes
                 WHERE data_connection_id = $1 AND account_id = $2
                 FOR UPDATE`,
                [connectionId, accountId]
            );
            const runtimes = runtimeResult.rows || [];
            const dependentRuntimeIds = runtimes
                .filter((runtime) => String(runtime.actual_state || "").toUpperCase() !== "STOPPED")
                .map((runtime) => runtime.runtime_id);
            if (dependentRuntimeIds.length) {
                const error = new Error("CONNECTION_HAS_DEPENDENT_RUNTIMES");
                error.code = "CONNECTION_HAS_DEPENDENT_RUNTIMES";
                error.runtimeIds = dependentRuntimeIds;
                throw error;
            }

            if (runtimes.length) {
                await client.query(
                    `INSERT INTO connection_deletion_runtime_audit
                        (connection_id, account_id, connector_type, runtime_id,
                         settings_version, runtime_state, deletion_reason)
                     SELECT $1, $2, $3, runtime_id, data_connection_settings_version,
                            actual_state, 'USER_REQUEST'
                     FROM strategy_runtimes
                     WHERE data_connection_id = $1 AND account_id = $2
                     ON CONFLICT (connection_id, runtime_id) DO NOTHING`,
                    [connectionId, accountId, connection.connector_type]
                );
                await client.query(
                    `UPDATE strategy_runtimes
                     SET data_connection_mode = 'UNRESOLVED',
                         data_connection_id = NULL,
                         data_connection_settings_version = NULL,
                         updated_at = NOW()
                     WHERE data_connection_id = $1 AND account_id = $2`,
                    [connectionId, accountId]
                );
            }

            await client.query(
                "SELECT set_config('corex.allow_connection_settings_version_delete', 'on', true)"
            );
            await client.query(
                "DELETE FROM connection_settings_versions WHERE connection_id = $1",
                [connectionId]
            );
            const deleted = await client.query(
                "DELETE FROM connections WHERE connection_id = $1 AND account_id = $2",
                [connectionId, accountId]
            );
            if (!deleted.rowCount) throw new Error("CONNECTION_DELETE_RACE");
            await client.query("COMMIT");
            return { connectionId, deleted: true, detachedRuntimeCount: runtimes.length };
        } catch (error) {
            try { await client.query("ROLLBACK"); } catch (_) {}
            throw error;
        } finally {
            client.release();
        }
    }

    _normalizeConfig(connectorType, config = {}) {
        const schema = getConnectorSchema(connectorType);
        if (!schema) throw new Error("UNKNOWN_CONNECTOR_TYPE");
        if (!config || typeof config !== "object" || Array.isArray(config)) {
            throw new Error("CONNECTOR_CONFIG_INVALID");
        }

        const fields = schema.config || {};
        const unknown = Object.keys(config).filter((key) => !Object.prototype.hasOwnProperty.call(fields, key));
        if (unknown.length) throw new Error(`CONNECTOR_CONFIG_UNKNOWN_FIELDS: ${unknown.join(", ")}`);

        const normalized = {};
        for (const [key, definition] of Object.entries(fields)) {
            const value = Object.prototype.hasOwnProperty.call(config, key) ? config[key] : definition.default;
            if (value === undefined || value === null || value === "") {
                if (definition.required) throw new Error(`CONNECTOR_CONFIG_REQUIRED_FIELD: ${key}`);
                continue;
            }
            if (definition.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
                throw new Error(`CONNECTOR_CONFIG_INVALID_FIELD: ${key}`);
            }
            if (definition.type !== "number" && typeof value !== definition.type) {
                throw new Error(`CONNECTOR_CONFIG_INVALID_FIELD: ${key}`);
            }
            normalized[key] = value;
        }
        return normalized;
    }

    async saveConnection(accountId, connectorType, config = {}, credentials = {}, connectionId = null) {
        if (!accountId || !connectorType) throw new Error("accountId and connectorType are required");
        const normalizedConfig = this._normalizeConfig(connectorType, config);
        const allowedSecrets = getConnectorSchema(connectorType).secrets || [];
        const unknownSecrets = Object.keys(credentials || {}).filter((key) => !allowedSecrets.includes(key));
        if (unknownSecrets.length) throw new Error(`CONNECTOR_SECRET_UNKNOWN_FIELDS: ${unknownSecrets.join(", ")}`);

        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            let id = connectionId;
            let settingsVersion = 1;
            let encryptedCredentials;

            if (connectionId) {
                const current = await client.query(
                    `SELECT credentials, settings_version
                     FROM connections
                     WHERE connection_id = $1 AND account_id = $2 AND connector_type = $3
                     FOR UPDATE`,
                    [connectionId, accountId, connectorType]
                );
                if (!current.rows?.[0]) throw new Error("CONNECTION_NOT_FOUND");

                const stored = typeof current.rows[0].credentials === "string"
                    ? JSON.parse(current.rows[0].credentials)
                    : (current.rows[0].credentials || {});
                encryptedCredentials = this._encryptSecrets({ ...stored, ...(credentials || {}) });

                const updated = await client.query(
                    `UPDATE connections
                     SET credentials = $3::jsonb,
                         config_json = $4::jsonb,
                         settings_version = settings_version + 1,
                         status = 'active'
                     WHERE connection_id = $1 AND account_id = $2 AND connector_type = $5
                     RETURNING connection_id, settings_version`,
                    [connectionId, accountId, JSON.stringify(encryptedCredentials), JSON.stringify(normalizedConfig), connectorType]
                );
                if (!updated.rows?.[0]) throw new Error("CONNECTION_NOT_FOUND");
                id = updated.rows[0].connection_id;
                settingsVersion = Number(updated.rows[0].settings_version);
            } else {
                id = require("crypto").randomUUID();
                encryptedCredentials = this._encryptSecrets(credentials || {});
                const inserted = await client.query(
                    `INSERT INTO connections
                        (connection_id, account_id, connector_type, credentials, config_json, settings_version)
                     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 1)
                     RETURNING connection_id, settings_version`,
                    [id, accountId, connectorType, JSON.stringify(encryptedCredentials), JSON.stringify(normalizedConfig)]
                );
                id = inserted.rows?.[0]?.connection_id || id;
                settingsVersion = Number(inserted.rows?.[0]?.settings_version || 1);
            }

            await client.query(
                `INSERT INTO connection_settings_versions
                    (connection_id, settings_version, config_json, credentials)
                 VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
                [id, settingsVersion, JSON.stringify(normalizedConfig), JSON.stringify(encryptedCredentials)]
            );
            await client.query("COMMIT");
            return { connectionId: id, settingsVersion };
        } catch (error) {
            try { await client.query("ROLLBACK"); } catch (_) {}
            throw error;
        } finally {
            client.release();
        }
    }

    _encryptSecrets(secrets = {}) {
        const out = {};
        for (const [key, value] of Object.entries(secrets)) {
            if (value === undefined || value === null || value === "") continue;
            const strVal = String(value);
            const encrypted = secretsVault.encryptString(strVal);
            if (!secretsVault.isEncryptedString(encrypted)) {
                throw new Error("CONNECTION_ENCRYPTION_KEY_REQUIRED");
            }
            out[key] = encrypted;
        }
        return out;
    }

    _decryptSecrets(encryptedObj = {}) {
        const out = {};
        for (const [key, value] of Object.entries(encryptedObj)) {
            if (!value || typeof value !== "string") continue;
            if (!secretsVault.isEncryptedString(value)) {
                out[key] = value;
                continue;
            }
            out[key] = secretsVault.decryptString(value);
        }
        return out;
    }
}

module.exports = {
    ConnectionsService: new ConnectionsService(),
    CONNECTOR_SCHEMAS,
    registerConnectorSchema,
    getConnectorSchema,
    listConnectorSchemas
};
