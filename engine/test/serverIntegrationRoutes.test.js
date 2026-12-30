"use strict";

const { app, registerRoutes } = require("../server");

describe("authenticated integration and capability route mounting", () => {
    let httpServer;
    let baseUrl;

    beforeAll(async () => {
        registerRoutes();
        httpServer = app.listen(0);
        await new Promise((resolve) => httpServer.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
    });

    afterAll(async () => {
        if (!httpServer) return;
        await new Promise((resolve) => {
            httpServer.close(resolve);
            httpServer.closeAllConnections?.();
        });
    });

    test.each([
        "/api/integrations",
        "/api/capabilities",
        "/api/capabilities/twelvedata/historical",
    ])("requires authentication for %s", async (path) => {
        const response = await fetch(`${baseUrl}${path}`);
        expect(response.status).toBe(401);
        await expect(response.json()).resolves.toMatchObject({
            success: false,
            error: "UNAUTHORIZED",
        });
    });
});
