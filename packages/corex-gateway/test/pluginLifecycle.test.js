"use strict";

const express = require("express");
const { PluginManager } = require("../src/plugin/PluginManager");
const { CapabilityRegistry } = require("../src/plugin/CapabilityRegistry");
const { createPluginRouter } = require("../src/http/pluginRoutes");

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

function createInstallationRepository() {
    const rows = new Map();
    return {
        listInstalled: jest.fn(async (userId) => Array.from(rows.values()).filter((row) => row.userId === userId)),
        getInstallation: jest.fn(async (userId, pluginId) => rows.get(`${userId}::${pluginId}`) || null),
        install: jest.fn(async (userId, plugin) => {
            const key = `${userId}::${plugin.id}`;
            const row = { userId, pluginId: plugin.id, pluginVersion: plugin.version, status: "installed" };
            rows.set(key, row);
            return row;
        }),
        uninstall: jest.fn(async (userId, pluginId) => {
            const key = `${userId}::${pluginId}`;
            const row = rows.get(key);
            if (!row) return null;
            rows.delete(key);
            return { ...row, status: "uninstalled" };
        })
    };
}

function createTestApp(userId = "user-1") {
    const pluginManager = new PluginManager({ providerRegistry: makeProviderRegistry() });
    const capabilityRegistry = new CapabilityRegistry({ pluginManager });
    const installationRepository = createInstallationRepository();
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { sub: userId }; next(); });
    app.use("/api/plugins", createPluginRouter({ pluginManager, capabilityRegistry, installationRepository }));
    return { app, installationRepository };
}

async function listen(app) {
    return new Promise((resolve) => {
        const srv = app.listen(0, () => resolve(srv));
    });
}

async function request(app, method, path, body) {
    const srv = await listen(app);
    try {
        const baseUrl = `http://127.0.0.1:${srv.address().port}`;
        const opts = { method, headers: { "Content-Type": "application/json" } };
        if (body) opts.body = JSON.stringify(body);
        const response = await fetch(`${baseUrl}${path}`, opts);
        return { status: response.status, body: await response.json() };
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
}

describe("Plugin Manager lifecycle routes", () => {
    test("lists all plugins (discovery + install state)", async () => {
        const { app } = createTestApp();
        const res = await request(app, "GET", "/api/plugins");
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.count).toBe(2);
        expect(res.body.payload.items.map((i) => i.id)).toEqual(
            expect.arrayContaining(["twelvedata", "metaapi"])
        );
    });

    test("gets a single plugin by id", async () => {
        const { app } = createTestApp();
        const res = await request(app, "GET", "/api/plugins/twelvedata");
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload).toMatchObject({ id: "twelvedata", axis: "data" });
    });

    test("returns 404 for unknown plugin", async () => {
        const { app } = createTestApp();
        const res = await request(app, "GET", "/api/plugins/missing");
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("PLUGIN_NOT_FOUND");
    });

    test("installs a plugin", async () => {
        const { app } = createTestApp();
        const res = await request(app, "POST", "/api/plugins", { pluginId: "twelvedata" });
        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.status).toBe("installed");
    });

    test("returns 400 when pluginId is missing", async () => {
        const { app } = createTestApp();
        const res = await request(app, "POST", "/api/plugins", {});
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("PLUGIN_ID_REQUIRED");
    });

    test("returns 404 for unregistered plugin install", async () => {
        const { app } = createTestApp();
        const res = await request(app, "POST", "/api/plugins", { pluginId: "missing" });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("PLUGIN_NOT_REGISTERED");
    });

    test("uninstalls an installed plugin", async () => {
        const { app } = createTestApp();
        await request(app, "POST", "/api/plugins", { pluginId: "metaapi" });
        const res = await request(app, "DELETE", "/api/plugins/metaapi");
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.payload.uninstalled).toBe(true);
    });

    test("returns 404 when uninstalling not-installed plugin", async () => {
        const { app } = createTestApp();
        const res = await request(app, "DELETE", "/api/plugins/twelvedata");
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("PLUGIN_NOT_INSTALLED");
    });
});
