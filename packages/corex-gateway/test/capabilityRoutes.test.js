"use strict";

const express = require("express");
const { PluginManager } = require("../src/plugin/PluginManager");
const { CapabilityRegistry } = require("../src/plugin/CapabilityRegistry");
const { createIntegrationRouter } = require("../src/http/integrationRoutes");
const { createCapabilityRouter } = require("../src/http/capabilityRoutes");

function makeProviderRegistry() {
    const descriptors = [
        {
            id: "twelvedata",
            name: "Twelve Data",
            axis: "data",
            version: "1.0.0",
            credentialKeys: ["apiKey"],
            verified: true,
            capabilities: {
                historical: {
                    supported: true,
                    intervals: ["1m", "1h"],
                    maxBars: 5000,
                    evidence: { state: "documented", recordRef: "evidence/provider.md" }
                },
                realtime: { supported: true, transport: "websocket" },
                replay: { supported: false }
            }
        },
        {
            id: "file",
            name: "File Data",
            axis: "data",
            version: "1.0.0",
            verified: false,
            capabilities: { historical: { supported: true }, replay: { supported: true } }
        }
    ];
    const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
    return {
        list: () => descriptors,
        getDescriptor: (id) => byId.get(id) || null
    };
}

describe("Socket_X integration and capability HTTP contracts", () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        const pluginManager = new PluginManager({ providerRegistry: makeProviderRegistry() });
        const capabilityRegistry = new CapabilityRegistry({ pluginManager });
        const installationRepository = {
            listInstalled: jest.fn(async () => []),
            isInstalled: jest.fn(async () => false)
        };
        const app = express();
        app.use((req, res, next) => { req.user = { sub: "user-1" }; next(); });
        app.use("/api/integrations", createIntegrationRouter({ pluginManager, capabilityRegistry, installationRepository }));
        app.use("/api/capabilities", createCapabilityRouter({ capabilityRegistry, installationRepository }));
        server = app.listen(0);
        await new Promise((resolve) => server.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    async function get(path) {
        const response = await fetch(`${baseUrl}${path}`);
        return { status: response.status, body: await response.json() };
    }

    test("lists registered integrations without exposing credential fields", async () => {
        const response = await get("/api/integrations?axis=data");
        expect(response.status).toBe(200);
        expect(response.body.payload).toMatchObject({ count: 2 });
        expect(response.body.payload.items[0]).toMatchObject({
            id: "twelvedata",
            axis: "data",
            status: "available"
        });
        expect(response.body.payload.items[0]).not.toHaveProperty("credentialKeys");
        expect(JSON.stringify(response.body)).not.toContain("apiKey");
    });

    test("lists supported capabilities with provider evidence metadata and filters", async () => {
        const response = await get("/api/capabilities?axis=data&capability=realtime");
        expect(response.status).toBe(200);
        expect(response.body.payload.count).toBe(1);
        expect(response.body.payload.items[0]).toMatchObject({
            pluginId: "twelvedata",
            axis: "data",
            capabilities: expect.arrayContaining([
                expect.objectContaining({
                    id: "historical",
                    supported: true,
                    intervals: ["1m", "1h"],
                    maxBars: 5000,
                    evidence: { state: "documented", recordRef: "evidence/provider.md" }
                })
            ])
        });
    });

    test("returns one provider capability detail only when the capability is supported", async () => {
        const supported = await get("/api/capabilities/twelvedata/historical");
        expect(supported.status).toBe(200);
        expect(supported.body.payload).toMatchObject({
            pluginId: "twelvedata",
            id: "historical",
            supported: true
        });

        const unsupported = await get("/api/capabilities/twelvedata/replay");
        expect(unsupported).toMatchObject({
            status: 404,
            body: { success: false, error: "CAPABILITY_UNAVAILABLE" }
        });
    });

    test("distinguishes unknown integrations and rejects invalid filters", async () => {
        const missing = await get("/api/capabilities/missing");
        expect(missing).toMatchObject({ status: 404, body: { error: "INTEGRATION_NOT_FOUND" } });

        const invalidAxis = await get("/api/integrations?axis=unknown");
        expect(invalidAxis).toMatchObject({ status: 400, body: { error: "INVALID_AXIS" } });

        const blankCapability = await get("/api/capabilities?capability=%20");
        expect(blankCapability).toMatchObject({ status: 400, body: { error: "CAPABILITY_REQUIRED" } });
    });
});
