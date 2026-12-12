"use strict";

/**
 * engine/services/runtimeConnectionSelection.js
 *
 * Selects the account-owned market-data connection for an execution runtime.
 *
 * Rules:
 * - An explicit connection ID is authoritative and must belong to the account.
 * - With no explicit ID, the account's single active data connection is used.
 * - Zero data connections fail with DATA_CONNECTION_REQUIRED; more than one
 *   fails with DATA_CONNECTION_SELECTION_REQUIRED. There is no process-wide
 *   provider fallback and no "pick the latest" behaviour.
 * - The resolved settings version is always returned so the start boundary can
 *   pin the exact revision the runtime is about to use.
 *
 * Credentials never pass through this module: summaries are read without
 * decrypting them and the resolver returns a secret-free snapshot.
 */

const { connectionsService } = require("corex-accounts");
const ConnectionRuntimeResolver = require("./connectionRuntimeResolver");
const logger = require("@utils/logger");

const log = logger.createModuleLogger("RUNTIME_CONNECTION_SELECTION");

const DATA_AXIS = "data";

function failure(reason, message, connections) {
    const result = { ok: false, reason, message };
    if (connections) result.connections = connections;
    return result;
}

function publicSummary(connection) {
    return {
        connectionId: connection.connectionId,
        connectorType: connection.connectorType,
        settingsVersion: connection.settingsVersion
    };
}

async function resolveSelected({ resolver, accountId, connection, settingsVersion }) {
    const expected = settingsVersion == null ? null : Number(settingsVersion);
    try {
        const resolved = await resolver.resolve({
            accountId,
            connectionId: connection.connectionId,
            purpose: DATA_AXIS,
            ...(expected == null ? {} : { expectedSettingsVersion: expected })
        });
        const snapshot = resolved?.snapshot || {};
        return {
            ok: true,
            accountId,
            connectionId: String(snapshot.connectionId || connection.connectionId),
            connectorType: String(snapshot.connectorType || connection.connectorType),
            settingsVersion: Number(snapshot.settingsVersion || connection.settingsVersion)
        };
    } catch (error) {
        log.error(
            `[CONNECTION_SELECT] account=${accountId} connection=${connection.connectionId} ` +
            `resolution failed: ${error.code || error.message}`
        );
        return failure(
            error.code || "DATA_CONNECTION_RESOLUTION_FAILED",
            error.message || "The selected data connection could not be resolved."
        );
    }
}

/**
 * @param {object} params
 * @param {string} params.accountId Account that owns the runtime.
 * @param {string} [params.connectionId] Explicit selection, when provided.
 * @param {number} [params.settingsVersion] Pinned revision, when resuming.
 * @param {object} [deps] Injection seam for tests.
 * @returns {Promise<{ok: true, accountId: string, connectionId: string, connectorType: string, settingsVersion: number}
 *   | {ok: false, reason: string, message?: string, connections?: Array}>}
 */
async function resolveRuntimeDataConnection({
    accountId,
    connectionId = null,
    settingsVersion = null
} = {}, deps = {}) {
    const account = String(accountId || "").trim();
    if (!account) {
        return failure("TRADING_ACCOUNT_REQUIRED", "A trading account is required to select a data connection.");
    }

    const connections = deps.connectionsService || connectionsService;
    const schemaOf = deps.getConnectorSchema || ((type) => {
        // Requiring the shim also guarantees provider-contributed data schemas
        // are registered before the axis check.
        return require("@core/services/connectorSettingsService").getSchema(type);
    });
    const resolver = deps.resolver || new ConnectionRuntimeResolver();

    let summaries;
    try {
        summaries = await connections.listConnectionSummaries(account);
    } catch (error) {
        log.error(`[CONNECTION_SELECT] account=${account} summary lookup failed: ${error.message}`);
        return failure("DATA_CONNECTION_LOOKUP_FAILED", "Account data connections could not be listed.");
    }

    const dataConnections = (summaries || []).filter((item) => {
        const schema = schemaOf(item.connectorType);
        return schema && schema.axis === DATA_AXIS;
    });

    const requestedId = String(connectionId || "").trim();
    if (requestedId) {
        const match = dataConnections.find((item) => item.connectionId === requestedId);
        if (!match) {
            const known = (summaries || []).some((item) => item.connectionId === requestedId);
            return failure(
                known ? "DATA_CONNECTION_AXIS_MISMATCH" : "DATA_CONNECTION_NOT_FOUND",
                known
                    ? "The selected connection is not an account-owned market-data connection."
                    : "The selected data connection is not active or does not belong to this account."
            );
        }
        return resolveSelected({ resolver, accountId: account, connection: match, settingsVersion });
    }

    if (dataConnections.length === 0) {
        return failure(
            "DATA_CONNECTION_REQUIRED",
            "This account has no active market-data connection. Add an account-owned data connection before starting a runtime."
        );
    }
    if (dataConnections.length > 1) {
        return failure(
            "DATA_CONNECTION_SELECTION_REQUIRED",
            "This account has multiple market-data connections. Select one explicitly to start the runtime.",
            dataConnections.map(publicSummary)
        );
    }

    return resolveSelected({
        resolver,
        accountId: account,
        connection: dataConnections[0],
        settingsVersion
    });
}

module.exports = { resolveRuntimeDataConnection };