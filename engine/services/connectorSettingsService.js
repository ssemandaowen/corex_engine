"use strict";

const crypto = require("crypto");
const db = require("@core/services/postgres");
const secretsVault = require("@core/services/secretsVault");

const CONNECTOR_SCHEMAS = Object.freeze({
    twelvedata: Object.freeze({
        config: Object.freeze({}),
        secrets: Object.freeze(["apiKey"]),
    }),
    metaapi: Object.freeze({
        config: Object.freeze({
            accountId: Object.freeze({ type: "string", required: true }),
            region: Object.freeze({ type: "string", default: "mt4-us-01" }),
        }),
        secrets: Object.freeze(["token"]),
    }),
});

function parseObject(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch (_) { return {}; }
    }
    return {};
}

function normalizeConfig(type, input = {}) {
    const schema = CONNECTOR_SCHEMAS[type];
    if (!schema) throw new Error("UNKNOWN_CONNECTOR_TYPE");
    const raw = parseObject(input);
    const allowed = new Set(Object.keys(schema.config || {}));
    if (Object.keys(raw).some((key) => !allowed.has(key))) throw new Error("CONNECTOR_CONFIG_UNKNOWN_FIELD");
    const output = {};
    for (const [key, rule] of Object.entries(schema.config || {})) {
        const value = Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : rule.default;
        if (value === undefined || value === null || value === "") {
            if (rule.required) throw new Error("CONNECTOR_CONFIG_REQUIRED_" + key.toUpperCase());
            continue;
        }
        if (rule.type === "boolean" && typeof value !== "boolean") throw new Error("CONNECTOR_CONFIG_TYPE_" + key.toUpperCase());
        if (rule.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) throw new Error("CONNECTOR_CONFIG_TYPE_" + key.toUpperCase());
        if (rule.type === "string" && (typeof value !== "string" || !value.trim())) throw new Error("CONNECTOR_CONFIG_TYPE_" + key.toUpperCase());
        output[key] = value;
    }
    return output;
}

function decryptSecrets(value) {
    const encrypted = parseObject(value);
    const output = {};
    for (const [key, item] of Object.entries(encrypted)) {
        if (typeof item !== "string" || !item) continue;
        output[key] = secretsVault.isEncryptedString(item) ? secretsVault.decryptString(item) : item;
    }
    return output;
}

function encryptSecrets(value) {
    const output = {};
    for (const [key, item] of Object.entries(parseObject(value))) {
        if (item !== undefined && item !== null && item !== "") output[key] = secretsVault.encryptString(String(item));
    }
    return output;
}

function credentialsComplete(type, secrets) {
    return (CONNECTOR_SCHEMAS[type]?.secrets || []).every((key) =>
        typeof secrets?.[key] === "string" && secrets[key].trim().length > 0
    );
}

function credentialsEncrypted(type, encrypted) {
    return (CONNECTOR_SCHEMAS[type]?.secrets || []).every((key) =>
        typeof encrypted?.[key] === "string" && secretsVault.isEncryptedString(encrypted[key])
    );
}

function maskSecretFields(secrets, secretFields) {
    const masked = {};
    for (const key of secretFields || []) {
        if (typeof secrets?.[key] === "string" && secrets[key].length > 0) masked[key] = "<redacted>";
    }
    return masked;
}

function normalizeConnection(row) {
    if (!row) return null;
    const connectorType = String(row.connector_type || row.connectorType || "").toLowerCase();
    const encrypted = parseObject(row.credentials);
    const secrets = decryptSecrets(encrypted);
    return {
        connectionId: row.connection_id || row.connectionId,
        accountId: row.account_id || row.accountId,
        connectorType,
        status: row.status || "active",
        config: parseObject(row.config_json || row.config),
        secrets,
        settingsVersion: Number(row.settings_version || row.settingsVersion || 1),
        createdAt: row.created_at || row.createdAt || null,
        credentialsComplete: credentialsComplete(connectorType, secrets),
        credentialsEncrypted: credentialsEncrypted(connectorType, encrypted),
    };
}

async function getConnectionById(connectionId, accountId) {
    const id = String(connectionId || "").trim();
    const account = String(accountId || "").trim();
    if (!id || !account) throw new Error("CONNECTION_SCOPE_REQUIRED");
    const result = await db.query(
        "SELECT connection_id, account_id, connector_type, credentials, config_json, status, settings_version, created_at " +
        "FROM connections WHERE connection_id = $1 AND account_id = $2 LIMIT 1",
        [id, account]
    );
    return normalizeConnection(result.rows?.[0]);
}

async function getConnectionVersion(connectionId, accountId, settingsVersion) {
    const id = String(connectionId || "").trim();
    const account = String(accountId || "").trim();
    const version = Number(settingsVersion);
    if (!id || !account || !Number.isSafeInteger(version) || version < 1) throw new Error("CONNECTION_VERSION_SCOPE_INVALID");
    const result = await db.query(
        "SELECT c.connection_id, c.account_id, c.connector_type, c.status, c.created_at, " +
        "v.config_json, v.credentials, v.settings_version " +
        "FROM connections c JOIN connection_settings_versions v ON v.connection_id = c.connection_id " +
        "WHERE c.connection_id = $1 AND c.account_id = $2 AND v.settings_version = $3 LIMIT 1",
        [id, account, version]
    );
    return normalizeConnection(result.rows?.[0]);
}

async function listConnections(accountId, { includeRevoked = false } = {}) {
    const account = String(accountId || "").trim();
    if (!account) throw new Error("CONNECTION_ACCOUNT_REQUIRED");
    const result = await db.query(
        "SELECT connection_id, account_id, connector_type, credentials, config_json, status, settings_version, created_at " +
        "FROM connections WHERE account_id = $1 AND ($2::boolean OR status = 'active') " +
        "ORDER BY created_at DESC, connection_id",
        [account, Boolean(includeRevoked)]
    );
    return (result.rows || []).map(normalizeConnection);
}

async function getConnectorConfig(accountId, connectorType) {
    const account = String(accountId || "").trim();
    const type = String(connectorType || "").trim().toLowerCase();
    if (!account || !type) throw new Error("CONNECTION_SCOPE_REQUIRED");
    const result = await db.query(
        "SELECT connection_id, account_id, connector_type, credentials, config_json, status, settings_version, created_at " +
        "FROM connections WHERE account_id = $1 AND connector_type = $2 AND status = 'active' " +
        "ORDER BY created_at DESC LIMIT 1",
        [account, type]
    );
    return normalizeConnection(result.rows?.[0]);
}

async function saveConnectorConfig(accountId, connectorType, config = {}, secrets = {}, connectionId = null) {
    const account = String(accountId || "").trim();
    const type = String(connectorType || "").trim().toLowerCase();
    if (!account) throw new Error("CONNECTION_ACCOUNT_REQUIRED");
    const schema = CONNECTOR_SCHEMAS[type];
    if (!schema) throw new Error("UNKNOWN_CONNECTOR_TYPE");
    const normalizedConfig = normalizeConfig(type, config);
    const incomingSecrets = parseObject(secrets);
    const allowedSecrets = new Set(schema.secrets || []);
    if (Object.keys(incomingSecrets).some((key) => !allowedSecrets.has(key))) throw new Error("CONNECTOR_SECRET_UNKNOWN_FIELD");

    return db.withTransaction(async (client) => {
        let existing = null;
        if (connectionId) {
            const current = await client.query(
                "SELECT connection_id, account_id, connector_type, credentials, settings_version " +
                "FROM connections WHERE connection_id = $1 AND account_id = $2 FOR UPDATE",
                [String(connectionId), account]
            );
            existing = current.rows?.[0] || null;
            if (!existing) throw new Error("CONNECTION_NOT_FOUND");
            if (String(existing.connector_type).toLowerCase() !== type) throw new Error("CONNECTION_TYPE_MISMATCH");
        }
        const priorSecrets = decryptSecrets(existing?.credentials || {});
        const mergedSecrets = { ...priorSecrets, ...incomingSecrets };
        if (!credentialsComplete(type, mergedSecrets)) throw new Error("CONNECTOR_SECRET_REQUIRED");
        const encryptedCredentials = encryptSecrets(mergedSecrets);
        const nextVersion = Number(existing?.settings_version || 0) + 1;
        const id = existing?.connection_id || crypto.randomUUID();

        if (existing) {
            await client.query(
                "UPDATE connections SET credentials = $3::jsonb, config_json = $4::jsonb, " +
                "settings_version = $5, status = 'active' WHERE connection_id = $1 AND account_id = $2",
                [id, account, JSON.stringify(encryptedCredentials), JSON.stringify(normalizedConfig), nextVersion]
            );
        } else {
            await client.query(
                "INSERT INTO connections (connection_id, account_id, connector_type, credentials, config_json, settings_version, status) " +
                "VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, 'active')",
                [id, account, type, JSON.stringify(encryptedCredentials), JSON.stringify(normalizedConfig), nextVersion]
            );
        }
        await client.query(
            "INSERT INTO connection_settings_versions (connection_id, settings_version, config_json, credentials) " +
            "VALUES ($1, $2, $3::jsonb, $4::jsonb)",
            [id, nextVersion, JSON.stringify(normalizedConfig), JSON.stringify(encryptedCredentials)]
        );
        return { connectionId: id, settingsVersion: nextVersion };
    });
}

function toPublicConnection(connection) {
    if (!connection) return null;
    const schema = CONNECTOR_SCHEMAS[connection.connectorType] || { secrets: [] };
    const masked = maskSecretFields(parseObject(connection.secrets), schema.secrets || []);
    return {
        connectionId: connection.connectionId,
        accountId: connection.accountId,
        connectorType: connection.connectorType,
        status: connection.status,
        config: connection.config || {},
        settingsVersion: connection.settingsVersion,
        createdAt: connection.createdAt,
        hasSecrets: credentialsComplete(connection.connectorType, connection.secrets),
        maskedKeys: masked,
        credentialsComplete: connection.credentialsComplete,
        credentialsEncrypted: connection.credentialsEncrypted,
    };
}

async function getPublicConfig(accountId, connectorType) {
    const connection = await getConnectorConfig(accountId, connectorType);
    if (!connection) return { hasSecrets: false, maskedKeys: {}, config: {} };
    const schema = CONNECTOR_SCHEMAS[connection.connectorType] || { secrets: [] };
    return {
        hasSecrets: credentialsComplete(connection.connectorType, connection.secrets),
        maskedKeys: maskSecretFields(connection.secrets || {}, schema.secrets || []),
        config: connection.config || {},
    };
}

async function deleteConnection(connectionId, accountId) {
    const connection = await getConnectionById(connectionId, accountId);
    if (!connection) return null;
    const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
    const runtimes = RuntimeRegistry.all().filter((runtime) => {
        const dataId = runtime.dataConnectionId || runtime.profile?.dataConnectionId;
        const executionId = runtime.executionConnectionId || runtime.profile?.executionConnectionId;
        return dataId === connection.connectionId || executionId === connection.connectionId;
    });
    const active = runtimes.filter((runtime) =>
        !["STOPPED", "DISABLED", "FAILED"].includes(String(runtime.actualState || runtime.state || "").toUpperCase())
    );
    if (active.length) {
        const error = new Error("CONNECTION_HAS_DEPENDENT_RUNTIMES");
        error.code = "CONNECTION_HAS_DEPENDENT_RUNTIMES";
        error.runtimeIds = active.map((runtime) => runtime.runtimeId);
        throw error;
    }
    await db.withTransaction(async (client) => {
        for (const runtime of runtimes) {
            const dataId = runtime.dataConnectionId || runtime.profile?.dataConnectionId;
            await client.query(
                "INSERT INTO connection_deletion_runtime_audit " +
                "(connection_id, account_id, connector_type, runtime_id, settings_version, runtime_state, deletion_reason) " +
                "VALUES ($1, $2, $3, $4, $5, $6, 'USER_REQUEST') " +
                "ON CONFLICT (connection_id, runtime_id) DO NOTHING",
                [
                    connection.connectionId, connection.accountId, connection.connectorType,
                    runtime.runtimeId,
                    dataId === connection.connectionId
                        ? (runtime.dataConnectionSnapshot?.settingsVersion ?? runtime.profile?.dataConnectionSettingsVersion ?? null)
                        : (runtime.executionSettingsVersion ?? runtime.profile?.executionSettingsVersion ?? null),
                    String(runtime.actualState || runtime.state || "UNKNOWN"),
                ]
            );
        }
        await client.query(
            "UPDATE connections SET status = 'revoked' WHERE connection_id = $1 AND account_id = $2",
            [connection.connectionId, connection.accountId]
        );
    });
    return { connectionId: connection.connectionId, deleted: true, status: "revoked" };
}

function listForUser() {
    return Object.keys(CONNECTOR_SCHEMAS).sort().map((connectorType) => ({
        connectorType, schema: CONNECTOR_SCHEMAS[connectorType],
    }));
}

function getSchema(connectorType) {
    return CONNECTOR_SCHEMAS[String(connectorType || "").toLowerCase()] || null;
}

function getAllSchemas() {
    return { ...CONNECTOR_SCHEMAS };
}

module.exports = {
    CONNECTOR_SCHEMAS,
    getConnectorConfig,
    saveConnectorConfig,
    getPublicConfig,
    listForUser,
    getSchema,
    getAllSchemas,
    listConnections,
    getConnectionById,
    getConnectionVersion,
    toPublicConnection,
    deleteConnection,
};
