"use strict";

const server = require("../server");

describe("public process health endpoint", () => {
    beforeAll(() => server.registerRoutes());

    test("exposes a lightweight JSON liveness response", () => {
        const stack = server.app._router?.stack || server.app.router?.stack || [];
        const layer = stack.find((item) => item.route?.path === "/healthz");
        expect(layer).toBeDefined();

        const handler = layer.route.stack.find((item) => item.method === "get")?.handle
            || layer.route.stack[0]?.handle;
        const response = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn()
        };
        handler({}, response);

        expect(response.status).toHaveBeenCalledWith(200);
        expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
            success: true,
            payload: expect.objectContaining({ status: "ok" })
        }));
    });
});
