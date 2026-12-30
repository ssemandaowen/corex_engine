"use strict";

const express = require("express");
const { PluginManager } = require("../src/plugin/PluginManager");
const { createConnectionRouter } = require("../src/http/connectionRoutes");

function makeProviderRegistry() {
    const descriptors = [
        {
            id: "twelvedata",
            name: "Twelve Data",
            axis: "data",
            version: "1.0.0",
            credentialKeys: ["apiKey"],
            verified: true,
            capabilities: ["historical"]
        },
        {
            id: "metaapi",
            name: "MetaApi",
            axis: "execution",
            version: "2.0.0",
            credentialKeys: ["token"],
            verified: true,
            capabilities: ["trade"]
        }
    ];
    const byId = new Map(descriptors.map((d) => [d.id, d]));
    return {
        list: () => descriptors,
        getDescriptor: (id) => byId.get(id) || null
    };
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
        })
    };
}

function createInstallationRepository() {
    const installed = new Set(["user-1::twelvedata", "user-1::metaapi"]);
    return { isInstalled: jest.fn(async (userId, pluginId) => installed.has(`${userId}::${pluginId}`)) };
}

function createTestApp() {
    const pluginManager = new PluginManager({ providerRegistry: makeProviderRegistry() });
    const installationRepository = createInstallationRepository();
    const connectionsService = fakeConnectionsService();
    const accounts = new Map([
        ["cx_pap_owned", { accountId: "cx_pap_owned", userId: "user-1" }],
        ["cx_pap_foreign", { accountId: "cx_pap_foreign", userId: "user-2" }],
    ]);
    const accountRepository = {
        getByAccountId: jest.fn(async (accountId) => {
            if (accounts.has(accountId)) return accounts.get(accountId);
            if (String(accountId).startsWith("cx_pap_foreign_")) {
                return { accountId, userId: "user-2" };
            }
            if (String(accountId).startsWith("cx_pap_")) {
                return { accountId, userId: "user-1" };
            }
            return null;
        }),
    };
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.user = { sub: "user-1" };
        next();
    });
    app.use("/api/connections", createConnectionRouter({
        connectionsService,
        pluginManager,
        accountRepository,
        installationRepository,
    }));
    return app;
}

describe("Connection Manager lifecycle routes", () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        const app = createTestApp();
        server = app.listen(0);
        await new Promise((resolve) => server.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    async function request(method, path, body, query) {
        const url = new URL(`http://127.0.0.1:${server.address().port}${path}`);
        if (query) {
            for (const [key, value] of Object.entries(query)) {
                url.searchParams.append(key, value);
            }
        }
        const opts = { method, headers: { "Content-Type": "application/json" } };
        if (body) opts.body = JSON.stringify(body);
        const response = await fetch(url.toString(), opts);
        return { status: response.status, body: await response.json() };
    }

    test("creates a connection for an installed plugin", async () => {
        const accountId = `cx_pap_${Date.now()}_a`;
        const res = await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata",
            config: { wsEnabled: true },
            credentials: { apiKey: "test-key" }
        });
        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.connectionId).toBeDefined();
        expect(res.body.payload.accountId).toBe(accountId);
        expect(res.body.payload.pluginId).toBe("twelvedata");
        expect(res.body.payload.status).toBe("active");
        expect(res.body.payload.health).toBe("unknown");
    });

    test("returns 400 when accountId is missing", async () => {
        const res = await request("POST", "/api/connections", {
            pluginId: "twelvedata"
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("ACCOUNT_ID_REQUIRED");
    });

    test("rejects access to a foreign account", async () => {
        const res = await request("POST", "/api/connections", {
            accountId: "cx_pap_foreign_test",
            pluginId: "twelvedata"
        });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("TRADING_ACCOUNT_NOT_FOUND");
    });

    test("rejects an account with no authenticated principal", async () => {
        const app = express();
        app.use(express.json());
        const pluginManager = new PluginManager({ providerRegistry: makeProviderRegistry() });
        app.use("/api/connections", createConnectionRouter({
            connectionsService: fakeConnectionsService(),
            pluginManager,
            accountRepository: { getByAccountId: jest.fn() },
            installationRepository: createInstallationRepository(),
        }));
        const unauthenticatedServer = app.listen(0);
        await new Promise((resolve) => unauthenticatedServer.once("listening", resolve));
        try {
            const url = `http://127.0.0.1:${unauthenticatedServer.address().port}/api/connections`;
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ accountId: "cx_pap_owned", pluginId: "twelvedata" }),
            });
            expect(response.status).toBe(401);
            await expect(response.json()).resolves.toMatchObject({
                success: false,
                error: "UNAUTHORIZED",
            });
        } finally {
            await new Promise((resolve) => unauthenticatedServer.close(resolve));
        }
    });

    test("returns 400 when pluginId is missing", async () => {
        const res = await request("POST", "/api/connections", {
            accountId: "cx_pap_x"
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("PLUGIN_ID_REQUIRED");
    });

    test("returns 404 for unregistered plugin", async () => {
        const res = await request("POST", "/api/connections", {
            accountId: "cx_pap_x",
            pluginId: "missing"
        });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("PLUGIN_NOT_REGISTERED");
    });

    test("lists connections for an account", async () => {
        const accountId = `cx_pap_${Date.now()}_b`;
        await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata",
            config: { wsEnabled: true }
        });
        await request("POST", "/api/connections", {
            accountId,
            pluginId: "metaapi",
            config: { region: "mt4-us-01" }
        });
        const res = await request("GET", "/api/connections", null, { accountId });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.count).toBe(2);
    });

    test("lists connections filtered by pluginId", async () => {
        const accountId = `cx_pap_${Date.now()}_c`;
        await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata"
        });
        await request("POST", "/api/connections", {
            accountId,
            pluginId: "metaapi"
        });
        const res = await request("GET", "/api/connections", null, { accountId, pluginId: "twelvedata" });
        expect(res.status).toBe(200);
        expect(res.body.payload.count).toBe(1);
        expect(res.body.payload.items[0].pluginId).toBe("twelvedata");
    });

    test("returns 400 when listing without accountId", async () => {
        const res = await request("GET", "/api/connections");
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("ACCOUNT_ID_REQUIRED");
    });

    test("gets a single connection by id", async () => {
        const accountId = `cx_pap_${Date.now()}_d`;
        const created = await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata"
        });
        const connectionId = created.body.payload.connectionId;
        const res = await request("GET", `/api/connections/${connectionId}`, null, { accountId });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.connectionId).toBe(connectionId);
    });

    test("returns 404 for unknown connection", async () => {
        const res = await request("GET", "/api/connections/conn-missing", null, { accountId: "cx_pap_x" });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("CONNECTION_NOT_FOUND");
    });

    test("updates a connection config and status", async () => {
        const accountId = `cx_pap_${Date.now()}_e`;
        const created = await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata"
        });
        const connectionId = created.body.payload.connectionId;
        const res = await request("PATCH", `/api/connections/${connectionId}`, {
            accountId,
            config: { wsEnabled: false },
            status: "disabled"
        });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.config.wsEnabled).toBe(false);
        expect(res.body.payload.status).toBe("disabled");
    });

    test("returns 404 when updating unknown connection", async () => {
        const res = await request("PATCH", "/api/connections/conn-missing", {
            accountId: "cx_pap_x",
            status: "disabled"
        });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("CONNECTION_NOT_FOUND");
    });

    test("revokes a connection", async () => {
        const accountId = `cx_pap_${Date.now()}_f`;
        const created = await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata"
        });
        const connectionId = created.body.payload.connectionId;
        const res = await request("DELETE", `/api/connections/${connectionId}`, null, { accountId });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.revoked).toBe(true);
    });

    test("returns 404 when revoking unknown connection", async () => {
        const res = await request("DELETE", "/api/connections/conn-missing", null, { accountId: "cx_pap_x" });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("CONNECTION_NOT_FOUND");
    });

    test("health check returns connection health and status", async () => {
        const accountId = `cx_pap_${Date.now()}_g`;
        const created = await request("POST", "/api/connections", {
            accountId,
            pluginId: "twelvedata"
        });
        const connectionId = created.body.payload.connectionId;
        const res = await request("GET", `/api/connections/${connectionId}/health`, null, { accountId });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.connectionId).toBe(connectionId);
        expect(res.body.payload.health).toBe("unknown");
        expect(res.body.payload.status).toBe("active");
    });

    test("returns 404 for health check on unknown connection", async () => {
        const res = await request("GET", "/api/connections/conn-missing/health", null, { accountId: "cx_pap_x" });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("CONNECTION_NOT_FOUND");
    });
});
