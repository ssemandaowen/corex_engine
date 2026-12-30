"use strict";

const { PluginManager } = require("../src/plugin/PluginManager");
const { ConnectionManager } = require("../src/plugin/ConnectionManager");
const { CapabilityRegistry } = require("../src/plugin/CapabilityRegistry");

function fakeProviderRegistry(descriptors = []) {
    const entries = new Map();
    for (const descriptor of descriptors) entries.set(descriptor.id, descriptor);
    return {
        list: () => Array.from(entries.values()),
        getDescriptor: (id) => entries.get(id) || null
    };
}

function fakeInstallationRepository(installed = []) {
    const set = new Set(installed);
    return { isInstalled: jest.fn(async (_userId, pluginId) => set.has(pluginId)) };
}

function fakeConnectionsService() {
    const rows = new Map();
    return {
        saveConnection: jest.fn(async (accountId, pluginId, config = {}, credentials = {}) => {
            const connectionId = `conn-${rows.size + 1}`;
            rows.set(connectionId, { connectionId, accountId, pluginId, config, credentials });
            return { connectionId, settingsVersion: 1 };
        }),
        updateConnectionConfig: jest.fn(async (connectionId, accountId, config) => ({ connectionId, settingsVersion: 2 })),
        updateConnectionStatus: jest.fn(async (connectionId, accountId, status) => ({ connectionId, status })),
        revokeConnection: jest.fn(async (connectionId, accountId) => {
            const existing = rows.get(connectionId);
            if (!existing || existing.accountId !== accountId) return false;
            rows.delete(connectionId);
            return true;
        }),
        getConnection: jest.fn(async (accountId, pluginId) =>
            Array.from(rows.values()).find((row) => row.accountId === accountId && row.pluginId === pluginId) || null
        )
    };
}

describe("Socket_X plugin and connection foundations", () => {
    test("discovers and installs descriptors from an existing provider registry", () => {
        const registry = fakeProviderRegistry([{
            id: "twelvedata",
            name: "Twelve Data",
            axis: "data",
            version: "2026.11.22",
            capabilities: ["historical_candles"],
            credentialKeys: ["apiKey"],
            verified: "documented"
        }]);
        const manager = new PluginManager({ providerRegistry: registry });

        expect(manager.discover()[0]).toMatchObject({
            id: "twelvedata",
            status: "available"
        });
        expect(manager.getPlugin("twelvedata").status).toBe("available");
        expect(manager).not.toHaveProperty("install");
        expect(manager).not.toHaveProperty("uninstall");
    });

    test("supports multiple independent connections for one account/plugin", async () => {
        const registry = fakeProviderRegistry([{ id: "twelvedata", axis: "data", version: "v1" }]);
        const plugins = new PluginManager({ providerRegistry: registry });
        const connections = new ConnectionManager({
            accountId: "cx_pap_account-a",
            userId: "user-a",
            pluginManager: plugins,
            connectionsService: fakeConnectionsService(),
            installationRepository: fakeInstallationRepository(["twelvedata"])
        });

        const first = await connections.create({ pluginId: "twelvedata", config: { wsEnabled: true } });
        const second = await connections.create({ pluginId: "twelvedata", config: { wsEnabled: false } });

        expect(first.connectionId).not.toBe(second.connectionId);
        expect(connections.list()).toHaveLength(2);
        await expect(connections.disable(first.connectionId)).resolves.toMatchObject({ status: "disabled" });
        await expect(connections.enable(second.connectionId)).resolves.toMatchObject({ status: "active" });
        expect(connections.get(first.connectionId).status).toBe("disabled");
    });

    test("keeps connection state isolated by account", async () => {
        const registry = fakeProviderRegistry([{ id: "metaapi", axis: "execution", version: "v1" }]);
        const plugins = new PluginManager({ providerRegistry: registry });
        const service = fakeConnectionsService();
        const installationRepository = fakeInstallationRepository(["metaapi"]);
        const a = new ConnectionManager({ accountId: "cx_liv_account-a", userId: "user-a", pluginManager: plugins, connectionsService: service, installationRepository });
        const b = new ConnectionManager({ accountId: "cx_liv_account-b", userId: "user-b", pluginManager: plugins, connectionsService: service, installationRepository });

        await a.create({ pluginId: "metaapi", credentials: { token: "secret-a" } });
        await b.create({ pluginId: "metaapi", credentials: { token: "secret-b" } });

        expect(a.list()).toHaveLength(1);
        expect(b.list()).toHaveLength(1);
        expect(a.accountId).not.toBe(b.accountId);
        expect(service.saveConnection).toHaveBeenCalledWith("cx_liv_account-a", "metaapi", {}, { token: "secret-a" });
        expect(service.saveConnection).toHaveBeenCalledWith("cx_liv_account-b", "metaapi", {}, { token: "secret-b" });
    });

    test("rejects unknown and uninstalled plugins", async () => {
        const plugins = new PluginManager({ providerRegistry: fakeProviderRegistry([{ id: "file", axis: "data", version: "v1" }]) });
        const connections = new ConnectionManager({
            accountId: "cx_pap_account-a",
            userId: "user-a",
            pluginManager: plugins,
            connectionsService: fakeConnectionsService(),
            installationRepository: fakeInstallationRepository()
        });

        await expect(connections.create({ pluginId: "missing" })).rejects.toThrow(/not registered/);
        await expect(connections.create({ pluginId: "file" })).rejects.toThrow(/not installed/);
    });

    test("discovers and gates capabilities from provider descriptor objects", () => {
        const registry = fakeProviderRegistry([{
            id: "twelvedata",
            axis: "data",
            version: "v1",
            credentialKeys: ["apiKey"],
            capabilities: {
                historical: { supported: true },
                realtime: { supported: true },
                replay: { supported: false },
                unverified: {}
            },
            verified: true
        }, {
            id: "file",
            axis: "data",
            version: "v1",
            capabilities: { historical: { supported: true }, replay: { supported: true } },
            verified: true
        }]);
        const plugins = new PluginManager({ providerRegistry: registry });
        const capabilities = new CapabilityRegistry({ pluginManager: plugins });

        expect(capabilities.discover({ capability: "realtime" })).toHaveLength(1);
        expect(capabilities.discover({ axis: "data", capability: "replay" })[0].pluginId).toBe("file");
        expect(capabilities.hasCapability("twelvedata", "historical")).toBe(true);
        expect(capabilities.hasCapability("twelvedata", "replay")).toBe(false);
        expect(capabilities.hasCapability("twelvedata", "unverified")).toBe(false);
        expect(() => capabilities.require("twelvedata", "replay")).toThrow(/unavailable/);

        const gatedPlugin = capabilities.require("twelvedata", " historical ");
        expect(gatedPlugin).toMatchObject({ pluginId: "twelvedata", axis: "data" });
        expect(gatedPlugin).not.toHaveProperty("credentialKeys");
        expect(gatedPlugin.capabilities.map((entry) => entry.id)).not.toContain("priceComponents");
    });

    test("tracks health and returns no credential secrets in connection records", async () => {
        const plugins = new PluginManager({ providerRegistry: fakeProviderRegistry([{ id: "twelvedata", axis: "data", version: "v1" }]) });
        const service = fakeConnectionsService();
        const connections = new ConnectionManager({
            accountId: "cx_pap_account-a",
            userId: "user-a",
            pluginManager: plugins,
            connectionsService: service,
            installationRepository: fakeInstallationRepository(["twelvedata"])
        });
        const record = await connections.create({ pluginId: "twelvedata", credentials: { apiKey: "do-not-leak" } });

        const healthy = await connections.setHealth(record.connectionId, "healthy");
        expect(healthy.health).toBe("healthy");
        expect(JSON.stringify(healthy)).not.toContain("do-not-leak");
        await expect(connections.revoke(record.connectionId)).resolves.toBe(true);
        expect(service.revokeConnection).toHaveBeenCalledWith(record.connectionId, "cx_pap_account-a");
        expect(connections.get(record.connectionId)).toBeNull();
    });
});
