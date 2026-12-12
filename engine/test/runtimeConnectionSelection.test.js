"use strict";

const { resolveRuntimeDataConnection } = require("../services/runtimeConnectionSelection");

const SCHEMAS = {
    twelvedata: { axis: "data" },
    oanda: { axis: "data" },
    metaapi: { axis: "execution" },
    paper: { axis: "execution" }
};

const getConnectorSchema = (type) => SCHEMAS[String(type || "").toLowerCase()] || null;

function makeDeps(summaries) {
    const connectionsService = {
        listConnectionSummaries: jest.fn(async () => summaries)
    };
    const resolver = {
        resolve: jest.fn(async ({ accountId, connectionId, expectedSettingsVersion }) => {
            const match = summaries.find((item) => item.connectionId === connectionId);
            return {
                snapshot: {
                    accountId,
                    connectionId,
                    connectorType: match.connectorType,
                    settingsVersion: expectedSettingsVersion ?? match.settingsVersion
                },
                credentials: Object.freeze({ apiKey: "secret" })
            };
        })
    };
    return { connectionsService, resolver, getConnectorSchema };
}

describe("resolveRuntimeDataConnection", () => {
    test("requires an account", async () => {
        const result = await resolveRuntimeDataConnection({}, makeDeps([]));
        expect(result).toMatchObject({ ok: false, reason: "TRADING_ACCOUNT_REQUIRED" });
    });

    test("requires an account-owned data connection when none exists", async () => {
        const deps = makeDeps([
            { connectionId: "exec-1", connectorType: "metaapi", settingsVersion: 1 }
        ]);
        const result = await resolveRuntimeDataConnection({ accountId: "acct-1" }, deps);
        expect(result).toMatchObject({ ok: false, reason: "DATA_CONNECTION_REQUIRED" });
        expect(deps.resolver.resolve).not.toHaveBeenCalled();
    });

    test("auto-selects the account's single data connection and pins its version", async () => {
        const deps = makeDeps([
            { connectionId: "exec-1", connectorType: "metaapi", settingsVersion: 1 },
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 4 }
        ]);
        const result = await resolveRuntimeDataConnection({ accountId: "acct-1" }, deps);
        expect(result).toEqual({
            ok: true,
            accountId: "acct-1",
            connectionId: "data-1",
            connectorType: "twelvedata",
            settingsVersion: 4
        });
        expect(deps.resolver.resolve).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: "data-1",
            purpose: "data"
        });
    });

    test("refuses to guess between multiple data connections", async () => {
        const deps = makeDeps([
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 1 },
            { connectionId: "data-2", connectorType: "oanda", settingsVersion: 2 }
        ]);
        const result = await resolveRuntimeDataConnection({ accountId: "acct-1" }, deps);
        expect(result.ok).toBe(false);
        expect(result.reason).toBe("DATA_CONNECTION_SELECTION_REQUIRED");
        expect(result.connections).toEqual([
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 1 },
            { connectionId: "data-2", connectorType: "oanda", settingsVersion: 2 }
        ]);
        expect(deps.resolver.resolve).not.toHaveBeenCalled();
    });

    test("honours an explicit connection and pins the requested revision", async () => {
        const deps = makeDeps([
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 1 },
            { connectionId: "data-2", connectorType: "oanda", settingsVersion: 2 }
        ]);
        const result = await resolveRuntimeDataConnection({
            accountId: "acct-1",
            connectionId: "data-2",
            settingsVersion: 2
        }, deps);
        expect(result).toMatchObject({
            ok: true,
            connectionId: "data-2",
            connectorType: "oanda",
            settingsVersion: 2
        });
        expect(deps.resolver.resolve).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: "data-2",
            purpose: "data",
            expectedSettingsVersion: 2
        });
    });

    test("rejects an explicit execution connection", async () => {
        const deps = makeDeps([
            { connectionId: "exec-1", connectorType: "metaapi", settingsVersion: 1 }
        ]);
        const result = await resolveRuntimeDataConnection({
            accountId: "acct-1",
            connectionId: "exec-1"
        }, deps);
        expect(result).toMatchObject({ ok: false, reason: "DATA_CONNECTION_AXIS_MISMATCH" });
        expect(deps.resolver.resolve).not.toHaveBeenCalled();
    });

    test("rejects a connection that does not belong to the account", async () => {
        const deps = makeDeps([
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 1 }
        ]);
        const result = await resolveRuntimeDataConnection({
            accountId: "acct-1",
            connectionId: "data-other-account"
        }, deps);
        expect(result).toMatchObject({ ok: false, reason: "DATA_CONNECTION_NOT_FOUND" });
    });

    test("surfaces resolver failures instead of falling back", async () => {
        const deps = makeDeps([
            { connectionId: "data-1", connectorType: "twelvedata", settingsVersion: 1 }
        ]);
        const error = new Error("CONNECTION_SETTINGS_VERSION_UNAVAILABLE");
        error.code = "CONNECTION_SETTINGS_VERSION_UNAVAILABLE";
        deps.resolver.resolve.mockRejectedValueOnce(error);
        const result = await resolveRuntimeDataConnection({
            accountId: "acct-1",
            connectionId: "data-1",
            settingsVersion: 1
        }, deps);
        expect(result).toMatchObject({
            ok: false,
            reason: "CONNECTION_SETTINGS_VERSION_UNAVAILABLE"
        });
    });

    test("fails closed when the connection store cannot be read", async () => {
        const deps = makeDeps([]);
        deps.connectionsService.listConnectionSummaries.mockRejectedValueOnce(new Error("db down"));
        const result = await resolveRuntimeDataConnection({ accountId: "acct-1" }, deps);
        expect(result).toMatchObject({ ok: false, reason: "DATA_CONNECTION_LOOKUP_FAILED" });
    });
});