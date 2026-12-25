"use strict";

// Mock pg pool
const mockQuery = jest.fn();
jest.mock("@core/services/postgres", () => ({
    query: (...args) => mockQuery(...args),
    withTransaction: (callback) => callback({ query: (...args) => mockQuery(...args) }),
}));
jest.mock("pg", () => ({
    Pool: jest.fn(() => ({
        query: mockQuery
    }))
}));
const mockReservationsForConnection = jest.fn(() => []);
const mockRegisteredEntries = jest.fn(() => []);
const mockClaimConnectionDeletion = jest.fn(() => "deletion-token");
const mockReleaseConnectionDeletion = jest.fn(() => true);
jest.mock("../core/runtime/RuntimeRegistry", () => ({
    all: jest.fn(() => []),
    registeredEntries: (...args) => mockRegisteredEntries(...args),
    reservationsForConnection: (...args) => mockReservationsForConnection(...args),
    claimConnectionDeletion: (...args) => mockClaimConnectionDeletion(...args),
    releaseConnectionDeletion: (...args) => mockReleaseConnectionDeletion(...args),
}));

// Mock secretsVault — real maskSecrets implementation
jest.mock("@core/services/secretsVault", () => {
    const DEFAULT_SECRET_PATHS = [
        "ui.integrations.marketData.twelveDataApiKey",
        "ui.integrations.metaApi.token",
        "ui.integrations.mt5Bridge.bridgeToken",
        "ui.integrations.mt5Bridge.httpToken",
        "ui.integrations.mt5Bridge.http_token"
    ];
    function _getAtPath(obj, dotPath) {
        if (!obj || typeof obj !== "object") return undefined;
        const parts = String(dotPath).split(".");
        let cur = obj;
        for (const p of parts) {
            if (cur == null || typeof cur !== "object" || !(p in cur)) return undefined;
            cur = cur[p];
        }
        return cur;
    }
    function _setAtPath(obj, dotPath, value) {
        const parts = String(dotPath).split(".");
        let cur = obj;
        for (let i = 0; i < parts.length - 1; i++) {
            if (cur == null || typeof cur !== "object") return;
            if (!(parts[i] in cur) || cur[parts[i]] == null || typeof cur[parts[i]] !== "object") {
                cur[parts[i]] = {};
            }
            cur = cur[parts[i]];
        }
        if (cur != null) cur[parts[parts.length - 1]] = value;
    }
    return {
        encryptString: jest.fn((s) => `enc:${s}`),
        decryptString: jest.fn((s) => s.replace("enc:", "")),
        isEncryptedString: jest.fn((s) => s.startsWith("enc:")),
        maskSecrets: (obj, secretPaths = DEFAULT_SECRET_PATHS) => {
            if (!obj || typeof obj !== "object") return obj;
            const cloned = JSON.parse(JSON.stringify(obj));
            for (const p of secretPaths || []) {
                const v = _getAtPath(cloned, p);
                if (typeof v !== "string" || !v) continue;
                _setAtPath(cloned, p, "<redacted>");
            }
            return cloned;
        }
    };
});

// Mock corex-accounts to avoid BrokerPersistenceService instantiating a real pg Pool at module load
jest.mock("corex-accounts", () => {
    class ConnectionsService {
        constructor({ pool } = {}) {
            this._pool = pool || { query: async () => ({ rows: [] }) };
        }
        async getConnection(accountId, connectorType) {
            const { rows } = await this._pool.query(
                `SELECT credentials FROM connections WHERE account_id = $1 AND connector_type = $2 AND status = 'active' LIMIT 1`,
                [accountId, connectorType]
            );
            if (!rows?.[0]) return null;
            const creds = typeof rows[0].credentials === "string" ? JSON.parse(rows[0].credentials) : rows[0].credentials;
            let secrets = {};
            try { secrets = creds && typeof creds === "object" ? this._decryptSecrets(creds) : {}; } catch (e) {}
            return { config: {}, secrets };
        }
        async saveConnection(accountId, connectorType, credentials) {
            const encrypted = this._encryptSecrets(credentials);
            const sql = `INSERT INTO connections (connection_id, account_id, connector_type, credentials) VALUES ($1, $2, $3, $4) ON CONFLICT (account_id, connector_type) DO UPDATE SET credentials = EXCLUDED.credentials, status = 'active' RETURNING connection_id`;
            const connectionId = require("crypto").randomUUID();
            await this._pool.query(sql, [connectionId, accountId, connectorType, JSON.stringify(encrypted)]);
        }
        _encryptSecrets(secrets = {}) {
            const out = {};
            for (const [key, value] of Object.entries(secrets)) {
                if (value === undefined || value === null || value === "") continue;
                out[key] = require("@core/services/secretsVault").encryptString(String(value));
            }
            return out;
        }
        _decryptSecrets(encryptedObj = {}) {
            const out = {};
            const vault = require("@core/services/secretsVault");
            for (const [key, value] of Object.entries(encryptedObj)) {
                if (!value || typeof value !== "string") continue;
                if (!vault.isEncryptedString(value)) { out[key] = value; continue; }
                out[key] = vault.decryptString(value);
            }
            return out;
        }
    }
    return {
        connectionsService: new ConnectionsService({ pool: { query: mockQuery } }),
        CONNECTOR_SCHEMAS: {
            twelvedata: {
                config: {},
                secrets: ["apiKey"]
            },
            metaapi: {
                config: { accountId: { type: "string", required: true }, region: { type: "string", default: "mt4-us-01" } },
                secrets: ["token"]
            }
        }
    };
});

const connectorSettingsService = require("@core/services/connectorSettingsService");

describe("connectorSettingsService (accountId-based)", () => {
    beforeEach(() => {
        mockQuery.mockReset();
        mockReservationsForConnection.mockReset().mockReturnValue([]);
        mockRegisteredEntries.mockReset().mockReturnValue([]);
        mockClaimConnectionDeletion.mockReset().mockReturnValue("deletion-token");
        mockReleaseConnectionDeletion.mockReset().mockReturnValue(true);
    });

    test("saveConnectorConfig takes accountId directly", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery.mockResolvedValue({ rows: [] });
        await connectorSettingsService.saveConnectorConfig(accId, "metaapi", { accountId: "meta-account-1" }, { token: "tok" });
        const insert = mockQuery.mock.calls.find(([sql]) => sql.includes("INSERT INTO connections"));
        expect(insert[1][1]).toBe(accId);
        expect(insert[1][2]).toBe("metaapi");
        expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    test("getConnectorConfig takes accountId directly", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: "secret" } }] });
        const result = await connectorSettingsService.getConnectorConfig(accId, "metaapi");
        const params = mockQuery.mock.calls[0][1];
        expect(params[0]).toBe(accId);
        expect(params[1]).toBe("metaapi");
        expect(result.secrets.token).toBe("secret");
    });

    test("two different accounts can each hold an independent metaapi connection", async () => {
        const accA = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const accB = "cx_pap_01HZX89K329RVTNABCDEF5678";
        mockQuery.mockImplementation(async (sql, params) => {
            if (sql.includes("FROM connections") && sql.includes("connector_type")) {
                const accountId = params[0];
                return { rows: [{
                    connection_id: accountId === accA ? "conn1" : "conn2",
                    account_id: accountId,
                    connector_type: "metaapi",
                    credentials: { token: accountId === accA ? "secretA" : "secretB" },
                    config_json: { accountId: accountId === accA ? "meta-a" : "meta-b" },
                    status: "active",
                    settings_version: 1,
                }] };
            }
            return { rows: [] };
        });
        await connectorSettingsService.saveConnectorConfig(accA, "metaapi", { accountId: "meta-a" }, { token: "secretA" });
        await connectorSettingsService.saveConnectorConfig(accB, "metaapi", { accountId: "meta-b" }, { token: "secretB" });
        const connA = await connectorSettingsService.getConnectorConfig(accA, "metaapi");
        const connB = await connectorSettingsService.getConnectorConfig(accB, "metaapi");
        expect(connA.secrets.token).toBe("secretA");
        expect(connB.secrets.token).toBe("secretB");
    });

    test("getSchema returns null for pruned connector types mt5_bridge and oanda", () => {
        expect(connectorSettingsService.getSchema("mt5_bridge")).toBeNull();
        expect(connectorSettingsService.getSchema("oanda")).toBeNull();
    });

    test("getSchema returns schema for valid connector types", () => {
        expect(connectorSettingsService.getSchema("metaapi")).toBeDefined();
        expect(connectorSettingsService.getSchema("twelvedata")).toBeDefined();
    });

    test("listForUser returns only twelvedata and metaapi", () => {
        const list = connectorSettingsService.listForUser();
        const types = list.map(l => l.connectorType);
        expect(types).toEqual(["metaapi", "twelvedata"]);
    });

    test("getPublicConfig returns hasSecrets=true and masked token for metaapi with secret saved", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RAW_TOKEN = "sk-raw-secret-token-DO-NOT-LEAK-12345";
        mockQuery.mockResolvedValueOnce({ rows: [{ connector_type: "metaapi", account_id: accId, credentials: { token: RAW_TOKEN }, config_json: {} }] });
        const result = await connectorSettingsService.getPublicConfig(accId, "metaapi");
        expect(result.hasSecrets).toBe(true);
        expect(result.maskedKeys.token).toBe("<redacted>");
        // Raw value must not appear anywhere in the serialized result.
        const serialized = JSON.stringify(result);
        expect(serialized.includes(RAW_TOKEN)).toBe(false);
    });

    test("getPublicConfig returns hasSecrets=true and masked apiKey for twelvedata with secret saved", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RAW_KEY = "twelvedata-raw-key-DO-NOT-LEAK-67890";
        mockQuery.mockResolvedValueOnce({ rows: [{ connector_type: "twelvedata", account_id: accId, credentials: { apiKey: RAW_KEY }, config_json: {} }] });
        const result = await connectorSettingsService.getPublicConfig(accId, "twelvedata");
        expect(result.hasSecrets).toBe(true);
        expect(result.maskedKeys.apiKey).toBe("<redacted>");
        const serialized = JSON.stringify(result);
        expect(serialized.includes(RAW_KEY)).toBe(false);
    });

    test("getPublicConfig returns hasSecrets=false and empty maskedKeys when no connection exists", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery.mockResolvedValueOnce({ rows: [] });
        const result = await connectorSettingsService.getPublicConfig(accId, "metaapi");
        expect(result.hasSecrets).toBe(false);
        expect(result.maskedKeys).toEqual({});
        expect(result.config).toEqual({});
    });

    test("getPublicConfig uses the connector's specific secret schema, not DEFAULT_SECRET_PATHS", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RAW_TOKEN = "metaapi-token-DO-NOT-LEAK-abcdef";
        mockQuery.mockResolvedValueOnce({ rows: [{ connector_type: "metaapi", account_id: accId, credentials: { token: RAW_TOKEN, apiKey: "not-a-twelvedata-key-just-noise" }, config_json: {} }] });
        const result = await connectorSettingsService.getPublicConfig(accId, "metaapi");
        // metaapi schema declares only ["token"] as secrets — apiKey should NOT be masked here
        // because it's not part of the metaapi schema. The schema is the source of truth.
        expect(result.maskedKeys.token).toBe("<redacted>");
        const serialized = JSON.stringify(result);
        expect(serialized.includes(RAW_TOKEN)).toBe(false);
    });

    test("deleteConnection blocks a persisted desired-ACTIVE runtime even when it is absent from this process", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery
            .mockResolvedValueOnce({ rows: [{
                connection_id: "conn-1", account_id: accId, connector_type: "twelvedata",
                credentials: { apiKey: "enc:secret" }, config_json: {}, status: "active", settings_version: 1,
            }] })
            .mockResolvedValueOnce({ rows: [{
                runtime_id: "runtime-1", desired_state: "ACTIVE", actual_state: "STOPPED",
                data_connection_id: "conn-1", data_connection_settings_version: 3,
                execution_connection_id: null, execution_settings_version: null,
            }] });

        await expect(connectorSettingsService.deleteConnection("conn-1", accId))
            .rejects.toMatchObject({ code: "CONNECTION_HAS_DEPENDENT_RUNTIMES", runtimeIds: ["runtime-1"] });
        expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    test("deleteConnection blocks an in-flight runtime reservation for the selected connection", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery
            .mockResolvedValueOnce({ rows: [{
                connection_id: "conn-1", account_id: accId, connector_type: "twelvedata",
                credentials: { apiKey: "enc:secret" }, config_json: {}, status: "active", settings_version: 1,
            }] })
            .mockResolvedValueOnce({ rows: [] });
        mockReservationsForConnection.mockReturnValue([{
            runtimeId: "runtime-starting", desiredState: "ACTIVE", actualState: "STARTING",
            dataConnectionId: "conn-1", dataConnectionSettingsVersion: 1,
        }]);

        await expect(connectorSettingsService.deleteConnection("conn-1", accId))
            .rejects.toMatchObject({ code: "CONNECTION_HAS_DEPENDENT_RUNTIMES", runtimeIds: ["runtime-starting"] });
        expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    test("deleteConnection blocks a registered STOPPING runtime that the live-only list omits", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery
            .mockResolvedValueOnce({ rows: [{
                connection_id: "conn-1", account_id: accId, connector_type: "twelvedata",
            }] })
            .mockResolvedValueOnce({ rows: [] });
        mockRegisteredEntries.mockReturnValue([{
            runtimeId: "runtime-stopping", desiredState: "STOPPED", actualState: "STOPPING",
            dataConnectionId: "conn-1",
        }]);

        await expect(connectorSettingsService.deleteConnection("conn-1", accId))
            .rejects.toMatchObject({ code: "CONNECTION_HAS_DEPENDENT_RUNTIMES", runtimeIds: ["runtime-stopping"] });
        expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    test("deleteConnection audits persisted stopped runtimes before revoking the connection", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const auditCalls = [];
        mockQuery.mockImplementation(async (sql, params) => {
            if (sql.includes("FROM connections WHERE connection_id")) {
                return { rows: [{
                    connection_id: "conn-1", account_id: accId, connector_type: "twelvedata",
                    credentials: { apiKey: "enc:secret" }, config_json: {}, status: "active", settings_version: 3,
                }] };
            }
            if (sql.includes("FROM strategy_runtimes")) {
                return { rows: [{
                    runtime_id: "runtime-stopped", desired_state: "STOPPED", actual_state: "STOPPED",
                    data_connection_id: "conn-1", data_connection_settings_version: 3,
                    execution_connection_id: null, execution_settings_version: null,
                }] };
            }
            if (sql.includes("INSERT INTO connection_deletion_runtime_audit")) {
                auditCalls.push({ sql, params });
                return { rows: [], rowCount: 1 };
            }
            if (sql.includes("UPDATE connections SET status = 'revoked'")) {
                return { rows: [], rowCount: 1 };
            }
            return { rows: [] };
        });

        const result = await connectorSettingsService.deleteConnection("conn-1", accId);

        expect(result).toMatchObject({ connectionId: "conn-1", deleted: true, status: "revoked" });
        expect(auditCalls).toHaveLength(1);
        expect(auditCalls[0].params).toEqual(["conn-1", accId, "twelvedata", "runtime-stopped", 3, "STOPPED"]);
        expect(mockQuery).toHaveBeenCalledWith(
            expect.stringContaining("UPDATE connections SET status = 'revoked'"),
            ["conn-1", accId]
        );
        expect(mockClaimConnectionDeletion).toHaveBeenCalledWith("conn-1");
        expect(mockReleaseConnectionDeletion).toHaveBeenCalledWith("conn-1", "deletion-token");
    });
});
