"use strict";

// Mock pg pool and transaction client
const mockQuery = jest.fn();
const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockConnect = jest.fn(async () => ({ query: mockClientQuery, release: mockRelease }));
jest.mock("pg", () => ({
    Pool: jest.fn(() => ({
        query: mockQuery,
        connect: mockConnect
    }))
}));

// Mock secretsVault
jest.mock("@core/services/secretsVault", () => ({
    encryptString: jest.fn((s) => `enc:${s}`),
    decryptString: jest.fn((s) => s.replace("enc:", "")),
    isEncryptedString: jest.fn((s) => s.startsWith("enc:"))
}));

// Import AFTER mocks
const { connectionsService, CONNECTOR_SCHEMAS, registerConnectorSchema, getConnectorSchema, listConnectorSchemas } = require("../index");
const {
    TWELVEDATA_ACCOUNT_CONNECTOR_SCHEMA: TWELVEDATA_SCHEMA,
    YAHOO_ACCOUNT_CONNECTOR_SCHEMA: YAHOO_SCHEMA
} = require("../../corex-market-data/src/ProviderConnectorSchemas");

describe("corex-accounts connectionsService", () => {
    beforeAll(() => {
        registerConnectorSchema("twelvedata", TWELVEDATA_SCHEMA);
        registerConnectorSchema("yahoo", YAHOO_SCHEMA);
    });
    beforeEach(() => {
        mockQuery.mockReset();
        mockClientQuery.mockReset();
        mockClientQuery.mockResolvedValue({ rows: [] });
        mockRelease.mockReset();
        mockConnect.mockClear();
    });

    test("CONNECTOR_SCHEMAS covers every declared data and execution provider", () => {
        const keys = Object.keys(CONNECTOR_SCHEMAS).sort();
        expect(keys).toEqual(["metaapi", "paper", "twelvedata", "yahoo"]);
        expect(keys).not.toContain("mt5_bridge");
        expect(keys).not.toContain("oanda");
        expect(CONNECTOR_SCHEMAS.twelvedata).toMatchObject({ axis: "data", config: {}, secrets: ["apiKey"] });
        expect(CONNECTOR_SCHEMAS.yahoo).toMatchObject({ axis: "data", secrets: [] });
        expect(CONNECTOR_SCHEMAS.paper).toMatchObject({ axis: "execution", secrets: [] });
        expect(CONNECTOR_SCHEMAS.metaapi.axis).toBe("execution");
    });

    test("provider packages can register additional connector schemas at startup", () => {
        registerConnectorSchema("custom_exchange", {
            axis: "execution",
            config: { endpoint: { type: "string", required: true } },
            secrets: ["accessToken"],
            version: "2"
        });
        expect(getConnectorSchema("custom_exchange")).toMatchObject({
            axis: "execution",
            version: "2",
            config: { endpoint: { type: "string", required: true } },
            secrets: ["accessToken"]
        });
        expect(listConnectorSchemas().some((item) => item.connectorType === "custom_exchange")).toBe(true);
        expect(() => registerConnectorSchema("custom_exchange", {
            axis: "execution", config: {}, secrets: []
        })).toThrow("CONNECTOR_TYPE_ALREADY_REGISTERED");
        delete CONNECTOR_SCHEMAS.custom_exchange;
    });

    test("rejects unsafe connector schemas before they enter the catalogue", () => {
        expect(() => registerConnectorSchema("bad_connector", {
            axis: "unknown", config: {}, secrets: []
        })).toThrow("CONNECTOR_AXIS_INVALID");
    });

    test("Twelve Data rejects retired per-connection polling and rate-limit settings", async () => {
        await expect(
            connectionsService.saveConnection(
                "cx_pap_abc",
                "twelvedata",
                { wsEnabled: true, restFallback: true, rateLimit: 8 },
                { apiKey: "test-key" }
            )
        ).rejects.toThrow("CONNECTOR_CONFIG_UNKNOWN_FIELDS");
        expect(mockQuery).not.toHaveBeenCalled();
    });

    test("Two metaapi connections on different accounts coexist independently", async () => {
        const accA = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const accB = "cx_pap_01HZX89K329RVTNABCDEF5678";

        let nextId = 0;
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("INSERT INTO connections")) {
                nextId += 1;
                return { rows: [{ connection_id: `conn${nextId}`, settings_version: 1 }] };
            }
            return { rows: [] };
        });
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: "secretA" } }] }); // getConnection A
        mockQuery.mockResolvedValueOnce({ rows: [{ credentials: { token: "secretB" } }] }); // getConnection B

        await connectionsService.saveConnection(accA, "metaapi", { accountId: "ma-account-a" }, { token: "secretA" });
        await connectionsService.saveConnection(accB, "metaapi", { accountId: "ma-account-b" }, { token: "secretB" });

        const connA = await connectionsService.getConnection(accA, "metaapi");
        const connB = await connectionsService.getConnection(accB, "metaapi");

        expect(connA.secrets.token).toBe("secretA");
        expect(connB.secrets.token).toBe("secretB");
    });

    test("saveConnection creates a distinct connection row for every provider instance", async () => {
        const accId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        let nextId = 0;
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("INSERT INTO connections")) {
                nextId += 1;
                return { rows: [{ connection_id: `conn${nextId}`, settings_version: 1 }] };
            }
            return { rows: [] };
        });

        const first = await connectionsService.saveConnection(accId, "metaapi", { accountId: "ma-account-a" }, { token: "tok-a" });
        const second = await connectionsService.saveConnection(accId, "metaapi", { accountId: "ma-account-b" }, { token: "tok-b" });

        expect(first.connectionId).toBe("conn1");
        expect(second.connectionId).toBe("conn2");
        const connectionInserts = mockClientQuery.mock.calls.filter(([sql]) => sql.includes("INSERT INTO connections"));
        expect(connectionInserts).toHaveLength(2);
        expect(connectionInserts[0][0]).not.toContain("ON CONFLICT");
        expect(JSON.parse(connectionInserts[0][1][4])).toEqual({ accountId: "ma-account-a", region: "mt4-us-01" });
        expect(JSON.parse(connectionInserts[1][1][4])).toEqual({ accountId: "ma-account-b", region: "mt4-us-01" });
        expect(mockClientQuery.mock.calls.filter(([sql]) => sql.includes("INSERT INTO connection_settings_versions"))).toHaveLength(2);
    });

    test("saveConnection updates only the requested connection ID", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("SELECT credentials, settings_version")) {
                return { rows: [{ credentials: {}, settings_version: 3 }] };
            }
            if (sql.includes("UPDATE connections")) {
                return { rows: [{ connection_id: "conn-existing", settings_version: 4 }] };
            }
            return { rows: [] };
        });
        const saved = await connectionsService.saveConnection(
            "cx_pap_01HZX89K329RVTNABCDEF1234",
            "metaapi",
            { accountId: "ma-account" },
            {},
            "conn-existing"
        );
        expect(saved).toEqual({ connectionId: "conn-existing", settingsVersion: 4 });
        expect(mockClientQuery.mock.calls.find(([sql]) => sql.includes("SELECT credentials, settings_version"))[1])
            .toEqual(["conn-existing", "cx_pap_01HZX89K329RVTNABCDEF1234", "metaapi"]);
        expect(mockClientQuery.mock.calls.find(([sql]) => sql.includes("INSERT INTO connection_settings_versions"))[1][1]).toBe(4);
    });

    test("updates connection config and creates an immutable settings revision without re-encrypting stored credentials", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("SELECT connector_type, credentials, settings_version")) {
                return { rows: [{ connector_type: "metaapi", credentials: { token: "enc:stored-token" }, settings_version: 3 }] };
            }
            if (sql.includes("UPDATE connections")) {
                return { rows: [{ connection_id: "conn-existing", settings_version: 4 }] };
            }
            return { rows: [] };
        });

        await expect(connectionsService.updateConnectionConfig(
            "conn-existing", "cx_pap_abc", { accountId: "ma-account", region: "eu" }
        )).resolves.toEqual({ connectionId: "conn-existing", settingsVersion: 4 });

        const revision = mockClientQuery.mock.calls.find(([sql]) => sql.includes("INSERT INTO connection_settings_versions"));
        expect(revision[1][1]).toBe(4);
        expect(JSON.parse(revision[1][2])).toEqual({ accountId: "ma-account", region: "eu" });
        expect(JSON.parse(revision[1][3])).toEqual({ token: "enc:stored-token" });
        expect(mockClientQuery.mock.calls.at(-1)[0]).toBe("COMMIT");
    });

    test("persists connection disable and re-enable status without allowing revoked resurrection", async () => {
        mockQuery.mockResolvedValueOnce({ rows: [{ connection_id: "conn-status", status: "disabled" }] });
        await expect(connectionsService.updateConnectionStatus("conn-status", "cx_pap_abc", "disabled"))
            .resolves.toEqual({ connectionId: "conn-status", status: "disabled" });
        expect(mockQuery).toHaveBeenCalledWith(
            expect.stringContaining("status <> 'revoked'"),
            ["conn-status", "cx_pap_abc", "disabled"]
        );
        await expect(connectionsService.updateConnectionStatus("conn-status", "cx_pap_abc", "revoked"))
            .rejects.toThrow("CONNECTION_STATUS_INVALID");
    });

    test("persists each settings revision with encrypted credentials in the same transaction", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("INSERT INTO connections")) {
                return { rows: [{ connection_id: "conn-versioned", settings_version: 1 }] };
            }
            return { rows: [] };
        });

        const saved = await connectionsService.saveConnection(
            "cx_pap_abc",
            "metaapi",
            { accountId: "ma-account" },
            { token: "secret-token" }
        );

        expect(saved).toEqual({ connectionId: "conn-versioned", settingsVersion: 1 });
        const historyInsert = mockClientQuery.mock.calls.find(([sql]) => sql.includes("INSERT INTO connection_settings_versions"));
        expect(historyInsert).toBeTruthy();
        expect(JSON.parse(historyInsert[1][3])).toEqual({ token: "enc:secret-token" });
        expect(historyInsert[1]).toHaveLength(4);
        expect(mockClientQuery.mock.calls[0][0]).toBe("BEGIN");
        expect(mockClientQuery.mock.calls.at(-1)[0]).toBe("COMMIT");
        expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    test("refuses to persist plaintext when the encryption vault has no usable key", async () => {
        const vault = jest.requireMock("@core/services/secretsVault");
        vault.encryptString.mockReturnValueOnce("plaintext-token");

        await expect(
            connectionsService.saveConnection(
                "cx_pap_abc",
                "metaapi",
                { accountId: "ma-account" },
                { token: "secret-token" }
            )
        ).rejects.toThrow("CONNECTION_ENCRYPTION_KEY_REQUIRED");

        expect(mockClientQuery.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN", "ROLLBACK"]);
    });

    test("loads an exact immutable connection revision without reading current settings", async () => {
        mockQuery.mockResolvedValueOnce({
            rows: [{
                connection_id: "conn-versioned",
                account_id: "cx_pap_abc",
                connector_type: "metaapi",
                status: "active",
                credentials: { token: "enc:historical-token" },
                config_json: { accountId: "historical-account", region: "mt4-us-01" },
                settings_version: 2,
                credentials_complete: true
            }]
        });

        const result = await connectionsService.getConnectionVersion("conn-versioned", "cx_pap_abc", 2);
        expect(result).toMatchObject({
            connectionId: "conn-versioned",
            settingsVersion: 2,
            credentialsComplete: true,
            credentialsEncrypted: true,
            config: { accountId: "historical-account" },
            secrets: { token: "historical-token" }
        });
        expect(mockQuery.mock.calls[0][0]).toContain("JOIN connection_settings_versions");
        expect(mockQuery.mock.calls[0][1]).toEqual(["conn-versioned", "cx_pap_abc", 2]);
    });

    test("permanent connection deletion refuses non-stopped runtime dependencies", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("SELECT connection_id, account_id, connector_type")) {
                return { rows: [{ connection_id: "conn-active", account_id: "cx_pap_abc", connector_type: "metaapi" }] };
            }
            if (sql.includes("SELECT runtime_id, actual_state, data_connection_settings_version")) {
                return { rows: [{ runtime_id: "runtime-active", actual_state: "ACTIVE", data_connection_settings_version: 2 }] };
            }
            return { rows: [] };
        });

        await expect(connectionsService.deleteConnection("conn-active", "cx_pap_abc"))
            .rejects.toMatchObject({ code: "CONNECTION_HAS_DEPENDENT_RUNTIMES", runtimeIds: ["runtime-active"] });
        expect(mockClientQuery.mock.calls.map(([sql]) => sql)).toContain("ROLLBACK");
        expect(mockClientQuery.mock.calls.some(([sql]) => sql.includes("DELETE FROM connections"))).toBe(false);
        expect(mockClientQuery.mock.calls.some(([sql]) => sql.includes("DELETE FROM connection_settings_versions"))).toBe(false);
    });

    test("permanent connection deletion audits stopped pins and removes credential history", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql.includes("SELECT connection_id, account_id, connector_type")) {
                return { rows: [{ connection_id: "conn-stopped", account_id: "cx_pap_abc", connector_type: "metaapi" }] };
            }
            if (sql.includes("SELECT runtime_id, actual_state, data_connection_settings_version")) {
                return { rows: [{ runtime_id: "runtime-stopped", actual_state: "STOPPED", data_connection_settings_version: 3 }] };
            }
            if (sql.includes("DELETE FROM connections")) return { rowCount: 1 };
            return { rows: [], rowCount: 1 };
        });

        const result = await connectionsService.deleteConnection("conn-stopped", "cx_pap_abc");
        expect(result).toEqual({
            connectionId: "conn-stopped",
            deleted: true,
            detachedRuntimeCount: 1
        });
        const calls = mockClientQuery.mock.calls.map(([sql]) => sql);
        expect(calls).toContain("BEGIN");
        expect(calls.some((sql) => sql.includes("INSERT INTO connection_deletion_runtime_audit"))).toBe(true);
        expect(calls.some((sql) => sql.includes("data_connection_mode = 'UNRESOLVED'"))).toBe(true);
        expect(calls).toContain("SELECT set_config('corex.allow_connection_settings_version_delete', 'on', true)");
        expect(calls).toContain("DELETE FROM connection_settings_versions WHERE connection_id = $1");
        expect(calls).toContain("DELETE FROM connections WHERE connection_id = $1 AND account_id = $2");
        expect(calls.at(-1)).toBe("COMMIT");
        expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    test("saveConnection rejects credentials outside the provider secret schema", async () => {
        await expect(
            connectionsService.saveConnection("cx_pap_abc", "metaapi", { accountId: "ma-account" }, { apiKey: "not-metaapi" })
        ).rejects.toThrow("CONNECTOR_SECRET_UNKNOWN_FIELDS");
        expect(mockQuery).not.toHaveBeenCalled();
        expect(mockConnect).not.toHaveBeenCalled();
    });
});
