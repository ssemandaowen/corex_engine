"use strict";

const express = require("express");
const { createOperationRouter } = require("../src/http/operationRoutes");

function createTestApp(inbox) {
    const app = express();
    app.use((req, res, next) => {
        req.user = { sub: "user-1" };
        next();
    });
    app.use("/api/operations", createOperationRouter({ inbox }));
    return app;
}

async function request(app, path) {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
        return { status: response.status, body: await response.json() };
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

describe("Socket_X operation routes", () => {
    test("queries an operation with authenticated user and account scope", async () => {
        const inbox = {
            getOperationStatus: jest.fn(async () => ({ messageId: "msg-1", status: "completed" })),
        };
        const res = await request(createTestApp(inbox), "/api/operations/msg-1?accountId=cx_pap_1");

        expect(res.status).toBe(200);
        expect(res.body.payload).toMatchObject({ messageId: "msg-1", status: "completed" });
        expect(inbox.getOperationStatus).toHaveBeenCalledWith({
            accountId: "cx_pap_1",
            userId: "user-1",
            messageId: "msg-1",
        });
    });

    test("requires an account id", async () => {
        const res = await request(createTestApp({ getOperationStatus: jest.fn() }), "/api/operations/msg-1");
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("SOCKETX_ACCOUNT_ID_REQUIRED");
    });

    test("returns 401 without an authenticated principal", async () => {
        const app = express();
        app.use("/api/operations", createOperationRouter({
            inbox: { getOperationStatus: jest.fn() },
        }));
        const res = await request(app, "/api/operations/msg-1?accountId=cx_pap_1");
        expect(res.status).toBe(401);
        expect(res.body.error).toBe("UNAUTHORIZED");
    });

    test("returns 404 when the operation is absent", async () => {
        const inbox = { getOperationStatus: jest.fn(async () => null) };
        const res = await request(createTestApp(inbox), "/api/operations/missing?accountId=cx_pap_1");
        expect(res.status).toBe(404);
        expect(res.body.error).toBe("SOCKETX_OPERATION_NOT_FOUND");
    });
});
