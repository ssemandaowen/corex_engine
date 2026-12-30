"use strict";

const crypto = require("crypto");

function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (!value || typeof value !== "object") return value;
    return Object.keys(value).sort().reduce((out, key) => {
        out[key] = stableValue(value[key]);
        return out;
    }, {});
}

function deepFreeze(value) {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
    return value;
}

function normalizeConfig(connectorType, config, schema) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
        throw codedError("CONNECTION_CONFIG_INVALID");
    }

    const fields = schema?.config || {};
    const unknown = Object.keys(config).filter((key) => !Object.prototype.hasOwnProperty.call(fields, key));
    if (unknown.length) throw codedError("CONNECTION_CONFIG_UNKNOWN_FIELDS");

    const normalized = {};
    for (const [key, definition] of Object.entries(fields)) {
        const value = Object.prototype.hasOwnProperty.call(config, key) ? config[key] : definition.default;
        if (value === undefined || value === null || value === "") {
            if (definition.required) throw codedError("CONNECTION_CONFIG_REQUIRED_FIELD");
            continue;
        }
        if (definition.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
            throw codedError("CONNECTION_CONFIG_INVALID_FIELD");
        }
        if (definition.type !== "number" && typeof value !== definition.type) {
            throw codedError("CONNECTION_CONFIG_INVALID_FIELD");
        }
        normalized[key] = value;
    }
    return normalized;
}

function codedError(code) {
    const error = new Error(code);
    error.code = code;
    return error;
}

/**
 * Resolves one explicitly selected, account-owned provider connection.
 *
 * The snapshot is safe to persist with a job/runtime. Credentials are decrypted
 * server-side material and must only be passed directly to a provider adapter;
 * never serialize, log, emit, or attach them to a job payload.
 */
class ConnectionRuntimeResolver {
    constructor({ settingsService, providerManifest, connectorSchemas, installationRepository } = {}) {
        this.settingsService = settingsService || require("@core/services/connectorSettingsService");
        this.providerManifest = providerManifest || require("../../packages/corex-market-data/src/ProviderManifest");
        this.connectorSchemas = connectorSchemas || this.settingsService.CONNECTOR_SCHEMAS || {};
        this.installationRepository = installationRepository || require("@core/services/pluginInstallationService");
    }

    async resolve({ accountId, connectionId, purpose, expectedSettingsVersion } = {}) {
        const account = String(accountId || "").trim();
        const id = String(connectionId || "").trim();
        const axis = String(purpose || "").trim().toLowerCase();

        if (!account) throw codedError("CONNECTION_ACCOUNT_REQUIRED");
        if (!id) throw codedError("CONNECTION_ID_REQUIRED");
        if (!["data", "execution"].includes(axis)) throw codedError("CONNECTION_PURPOSE_INVALID");

        // Exact ID + account scope is mandatory. A recovering runtime resolves
        // its immutable historical revision, never the connection's latest edit.
        const pinnedVersion = expectedSettingsVersion == null ? null : Number(expectedSettingsVersion);
        const connection = pinnedVersion == null
            ? await this.settingsService.getConnectionById(id, account)
            : await this.settingsService.getConnectionVersion(id, account, pinnedVersion);
        if (!connection) {
            throw codedError(pinnedVersion == null ? "CONNECTION_NOT_FOUND" : "CONNECTION_SETTINGS_VERSION_UNAVAILABLE");
        }
        if (String(connection.accountId) !== account) throw codedError("CONNECTION_ACCOUNT_MISMATCH");
        if (connection.status !== "active") throw codedError("CONNECTION_NOT_ACTIVE");
        if (connection.credentialsComplete === false) throw codedError("CONNECTION_VERSION_CREDENTIALS_UNAVAILABLE");
        if (connection.credentialsEncrypted === false) throw codedError("CONNECTION_CREDENTIALS_NOT_ENCRYPTED");

        const manifest = this.providerManifest.getManifest(connection.connectorType);
        if (!manifest) throw codedError("CONNECTION_PROVIDER_UNREGISTERED");
        if (manifest.axis !== axis) throw codedError("CONNECTION_PROVIDER_PURPOSE_MISMATCH");
        if (!await this.installationRepository.isInstalledForAccount(account, connection.connectorType)) {
            throw codedError("CONNECTION_PLUGIN_NOT_INSTALLED");
        }

        const schema = this.connectorSchemas[connection.connectorType];
        if (!schema) throw codedError("CONNECTION_SCHEMA_UNAVAILABLE");
        const config = normalizeConfig(connection.connectorType, connection.config || {}, schema);
        const secretFields = Array.isArray(schema.secrets) ? schema.secrets : [];
        const credentials = connection.secrets && typeof connection.secrets === "object"
            ? connection.secrets
            : {};
        const unknownCredentials = Object.keys(credentials).filter((key) => !secretFields.includes(key));
        if (unknownCredentials.length) throw codedError("CONNECTION_CREDENTIAL_SCHEMA_MISMATCH");

        for (const key of manifest.credentialKeys || []) {
            if (typeof credentials[key] !== "string" || !credentials[key].trim()) {
                throw codedError("CONNECTION_CREDENTIAL_REQUIRED");
            }
        }

        const settingsVersion = Number(connection.settingsVersion);
        if (!Number.isSafeInteger(settingsVersion) || settingsVersion < 1) {
            throw codedError("CONNECTION_SETTINGS_VERSION_INVALID");
        }
        if (expectedSettingsVersion != null && Number(expectedSettingsVersion) !== settingsVersion) {
            throw codedError("CONNECTION_SETTINGS_VERSION_MISMATCH");
        }

        const canonicalConfig = stableValue(config);
        const configHash = crypto
            .createHash("sha256")
            .update(JSON.stringify(canonicalConfig))
            .digest("hex");

        const snapshot = deepFreeze({
            connectionId: id,
            accountId: account,
            connectorType: connection.connectorType,
            purpose: axis,
            settingsVersion,
            providerManifestVersion: String(manifest.version),
            config: canonicalConfig,
            configHash
        });

        // Credentials are intentionally separate from the serializable snapshot.
        // Clone before freezing so callers cannot mutate the service's object.
        const privateCredentials = deepFreeze({ ...credentials });
        return Object.freeze({ snapshot, credentials: privateCredentials });
    }
}

module.exports = ConnectionRuntimeResolver;
