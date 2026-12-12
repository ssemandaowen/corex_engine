"use strict";

// Mock pg pool
const mockQuery = jest.fn();
jest.mock("pg", () => ({
    Pool: jest.fn(() => ({
        query: mockQuery
    }))
}));

// Mock secretsVault — real maskSecrets implementation
jest.mock("@core/services/secretsVault", () => {
    const DEFAULT_SECRET_PATHS = [
        "ui.integrations.marketData.twelveDataApiKey",
        "ui.integrations.metaApi.token",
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
                `SELECT connection_id, credentials, config_json, settings_version FROM connections WHERE account_id = $1 AND connector_type = $2 AND status = 'active' LIMIT 1`,
                [accountId, connectorType]
            );
            if (!rows?.[0]) return null;
            const creds = typeof rows[0].credentials === "string" ? JSON.parse(rows[0].credentials) : rows[0].credentials;
            let secrets = {};
            try { secrets = creds && typeof creds === "object" ? this._decryptSecrets(creds) : {}; } catch (e) {}
            const config = typeof rows[0].config_json === "string" ? JSON.parse(rows[0].config_json) : (rows[0].config_json || {});
            return { connectionId: rows[0].connection_id, settingsVersion: rows[0].settings_version || 1, config, secrets };
        }
        async saveConnection(accountId, connectorType, config, credentials) {
            const encrypted = this._encryptSecrets(credentials);
            const sql = `INSERT INTO connections (connection_id, account_id, connector_type, credentials, config_json, settings_version) VALUES ($1, $2, $3, $4, $5, 1) ON CONFLICT (account_id, connector_type) DO UPDATE SET credentials = connections.credentials || EXCLUDED.credentials, config_json = EXCLUDED.config_json, settings_version = connections.settings_version + 1, status = 'active' RETURNING connection_id, settings_version`;
            const connectionId = require("crypto").randomUUID();
            await this._pool.query(sql, [connectionId, accountId, connectorType, JSON.stringify(encrypted), JSON.stringify(config)]);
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
    const schemas = {
        twelvedata: { axis: "data", config: {}, secrets: ["apiKey"] },
        yahoo: { axis: "data", config: {}, secrets: [] },
        file: { axis: "data", config: {}, secrets: [] },
        paper: { axis: "execution", config: {}, secrets: [] },
        metaapi: {
            axis: "execution",
            config: { accountId: { type: "string", required: true }, region: { type: "string", default: "mt4-us-01" } },
            secrets: ["token"]
        }
    };
    return {
        connectionsService: new ConnectionsService({ pool: { query: mockQuery } }),
        CONNECTOR_SCHEMAS: schemas,
        registerConnectorSchema: jest.fn(),
        getConnectorSchema: (type) => schemas[type] || null,
        listConnectorSchemas: () => Object.entries(schemas).map(([connectorType, schema]) => ({ connectorType, ...schema }))
    };
});

const connectorSettingsService = require("@core/services/connectorSettingsService");

describe("connectorSettingsService (accountId-based)", () => {
    beforeEach(() => {
        mockQuery.mockReset();
    });

    test("saveConnectorConfig takes accountId directly", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery.mockResolvedValueOnce({ rows: [{ connection_id: "conn1" }] });
        await connectorSettingsService.saveConnectorConfig(accId, "metaapi", { accountId: "ma-account" }, { token: "tok" });
        const params = mockQuery.mock.calls[0][1];
        expect(params[1]).toBe(accId);
        expect(params[2]).toBe("metaapi");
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
        mockQuery.mockResolvedValueOnce({ rows: [{ connection_id: "conn1" }] });
        mockQuery.mockResolvedValueOnce({ rows: [{ connection_id: "conn2" }] });
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: "secretA" } }] });
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: "secretB" } }] });
        await connectorSettingsService.saveConnectorConfig(accA, "metaapi", { accountId: "ma-account-a" }, { token: "secretA" });
        await connectorSettingsService.saveConnectorConfig(accB, "metaapi", { accountId: "ma-account-b" }, { token: "secretB" });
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

    test("listForUser exposes the registered data and execution connector catalogue", () => {
        const list = connectorSettingsService.listForUser();
        const types = list.map(l => l.connectorType);
        expect(types).toEqual(["twelvedata", "yahoo", "file", "paper", "metaapi"]);
        expect(list.find((item) => item.connectorType === "yahoo").schema.axis).toBe("data");
        expect(list.find((item) => item.connectorType === "metaapi").schema.axis).toBe("execution");
    });

    test("getPublicConfig returns hasSecrets=true and masked token for metaapi with secret saved", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RAW_TOKEN = "sk-raw-secret-token-DO-NOT-LEAK-12345";
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: RAW_TOKEN } }] });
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
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { apiKey: RAW_KEY } }] });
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

    test("getPublicConfig returns saved non-secret config and connection version without exposing credentials", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        mockQuery.mockResolvedValueOnce({
            rows: [{
                connection_id: "conn-123",
                settings_version: 7,
                config_json: { accountId: "ma-account", region: "mt4-us-01" },
                credentials: {}
            }]
        });
        const result = await connectorSettingsService.getPublicConfig(accId, "metaapi");
        expect(result).toEqual({
            hasSecrets: false,
            maskedKeys: {},
            config: { accountId: "ma-account", region: "mt4-us-01" },
            connectionId: "conn-123",
            settingsVersion: 7
        });
        expect(JSON.stringify(result)).not.toContain("credentials");
    });

    test("getPublicConfig uses the connector's specific secret schema, not DEFAULT_SECRET_PATHS", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RAW_TOKEN = "metaapi-token-DO-NOT-LEAK-abcdef";
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: RAW_TOKEN, apiKey: "not-a-twelvedata-key-just-noise" } }] });
        const result = await connectorSettingsService.getPublicConfig(accId, "metaapi");
        // metaapi schema declares only ["token"] as secrets — apiKey should NOT be masked here
        // because it's not part of the metaapi schema. The schema is the source of truth.
        expect(result.maskedKeys.token).toBe("<redacted>");
        const serialized = JSON.stringify(result);
        expect(serialized.includes(RAW_TOKEN)).toBe(false);
    });
});
