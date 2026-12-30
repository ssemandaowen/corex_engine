"use strict";

const { connectionsService, CONNECTOR_SCHEMAS, registerConnectorSchema, getConnectorSchema, listConnectorSchemas } = require("corex-accounts");
const { registerAccountConnectorSchemas } = require("@data");
const secretsVault = require("@core/services/secretsVault");

// Data connector fields/secrets are contributed by trusted provider plugins;
// account storage owns persistence/encryption, not the provider catalogue.
registerAccountConnectorSchemas((connectorType, schema) =>
    registerConnectorSchema(connectorType, schema, { replace: true })
);

// Shim class to maintain backward compatibility with original ConnectorSettingsService.
// All functions take accountId directly — no userId-based resolution or fallback logic.
class Shim {
    constructor() {
        this.CONNECTOR_SCHEMAS = CONNECTOR_SCHEMAS;
    }

    async getConnectorConfig(accountId, connectorType) {
        return await connectionsService.getConnection(accountId, connectorType);
    }

    async saveConnectorConfig(accountId, connectorType, config, secrets, connectionId = null) {
        return await connectionsService.saveConnection(accountId, connectorType, config, secrets, connectionId);
    }

    async getConnectionById(connectionId, accountId) {
        return connectionsService.getConnectionById(connectionId, accountId);
    }

    async getConnectionVersion(connectionId, accountId, settingsVersion) {
        return connectionsService.getConnectionVersion(connectionId, accountId, settingsVersion);
    }

    async listConnections(accountId, options) {
        return connectionsService.listConnections(accountId, options);
    }

    async revokeConnection(connectionId, accountId) {
        return connectionsService.revokeConnection(connectionId, accountId);
    }

    async deleteConnection(connectionId, accountId) {
        return connectionsService.deleteConnection(connectionId, accountId);
    }

    toPublicConnection(raw) {
        if (!raw) return null;
        const schema = getConnectorSchema(raw.connectorType);
        const secretFields = Array.isArray(schema?.secrets) ? schema.secrets : [];
        const maskedKeys = raw.secrets && Object.keys(raw.secrets).length
            ? secretsVault.maskSecrets(raw.secrets, secretFields)
            : {};
        const configFields = Object.keys(schema?.config || {});
        const config = {};
        for (const field of configFields) {
            if (Object.prototype.hasOwnProperty.call(raw.config || {}, field)) config[field] = raw.config[field];
        }
        return {
            connectionId: raw.connectionId,
            accountId: raw.accountId,
            connectorType: raw.connectorType,
            axis: schema?.axis || null,
            status: raw.status,
            settingsVersion: raw.settingsVersion,
            hasSecrets: Object.keys(raw.secrets || {}).length > 0,
            maskedKeys,
            config
        };
    }

    async getPublicConfig(accountId, connectorType) {
        const raw = await connectionsService.getConnection(accountId, connectorType);
        const schema = getConnectorSchema(connectorType);
        if (!schema) {
            return { hasSecrets: false, maskedKeys: {}, config: {} };
        }
        const secretFields = Array.isArray(schema.secrets) ? schema.secrets : [];
        if (!raw) {
            return { hasSecrets: false, maskedKeys: {}, config: {}, connectionId: null, settingsVersion: null };
        }
        const hasSecrets = Boolean(raw.secrets && Object.keys(raw.secrets).length > 0);
        const maskedKeys = hasSecrets ? secretsVault.maskSecrets(raw.secrets, secretFields) : {};
        const configFields = schema.config && typeof schema.config === "object" ? Object.keys(schema.config) : [];
        const publicConfig = {};
        for (const f of configFields) {
            if (Object.prototype.hasOwnProperty.call(raw, "config") && raw.config && Object.prototype.hasOwnProperty.call(raw.config, f)) {
                publicConfig[f] = raw.config[f];
            }
        }
        return {
            hasSecrets,
            maskedKeys,
            config: publicConfig,
            connectionId: raw.connectionId || null,
            settingsVersion: raw.settingsVersion || null
        };
    }

    listForUser() {
        return listConnectorSchemas().map((connector) => ({
            connectorType: connector.connectorType,
            axis: connector.axis,
            version: connector.version,
            schema: { axis: connector.axis, config: connector.config, secrets: connector.secrets }
        }));
    }
    getSchema(connectorType) { return getConnectorSchema(connectorType); }
    getAllSchemas() { return Object.fromEntries(listConnectorSchemas().map((item) => [item.connectorType, item])); }
}

module.exports = new Shim();
module.exports.CONNECTOR_SCHEMAS = CONNECTOR_SCHEMAS;
