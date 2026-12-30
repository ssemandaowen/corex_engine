"use strict";

jest.mock("@core/services/postgres", () => ({
    hasDbConfig: jest.fn(),
    query: jest.fn()
}));

jest.mock("@core/services/pgStore", () => ({
    getAuthUserByEmail: jest.fn(),
    createUser: jest.fn(),
    createFirstAdmin: jest.fn(),
    markLastLogin: jest.fn(),
    getUserById: jest.fn()
}));

jest.mock("@core/services/authService", () => ({
    hashPassword: jest.fn(),
    verifyPassword: jest.fn(),
    signToken: jest.fn(),
    verifyToken: jest.fn()
}));

jest.mock("@core/middleware/authGuard", () => {
    const middleware = jest.fn((req, res, next) => next());
    middleware.validateTokenForWs = jest.fn();
    return middleware;
});

jest.mock("../services/wsTicketService", () => ({
    issue: jest.fn(),
    consume: jest.fn()
}));

const crypto = require("crypto");
const db = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const authService = require("@core/services/authService");
const authGuard = require("@core/middleware/authGuard");
const router = require("../routes/authController");
const originalAdminSecret = process.env.ADMIN_SECRET;

function handler(path, method) {
    const layer = router.stack.find(
        (item) => item.route && item.route.path === path && item.route.methods[method]
    );
    return layer.route.stack[layer.route.stack.length - 1].handle;
}

function makeResponse() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
}

const user = {
    id: "user-1",
    email: "owen@example.test",
    name: "Owen",
    role: "basic",
    status: "active",
    password_hash: "hash"
};

describe("authController durable session lifecycle", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.ADMIN_SECRET = "test-bootstrap-secret-with-strong-length";
        jest.spyOn(crypto, "randomUUID").mockReturnValue("session-1");
        db.hasDbConfig.mockReturnValue(true);
        db.query.mockResolvedValue({ rows: [{ session_id: "session-1" }] });
        pgStore.getAuthUserByEmail.mockResolvedValue(user);
        pgStore.createUser.mockResolvedValue(user);
        pgStore.createFirstAdmin.mockResolvedValue(user);
        pgStore.markLastLogin.mockResolvedValue();
        pgStore.getUserById.mockResolvedValue(user);
        authService.hashPassword.mockResolvedValue("hash");
        authService.verifyPassword.mockResolvedValue(true);
        authService.signToken.mockReturnValue("signed-jwt");
        authService.verifyToken.mockReturnValue({ sub: "user-1", sessionId: "session-1" });
        authGuard.validateTokenForWs.mockResolvedValue({ sub: "user-1", sessionId: "session-1" });
    });

    test("sign-in creates a durable session before issuing a JWT", async () => {
        const req = {
            body: { email: "OWEN@example.test", password: "correct-password" },
            headers: { "user-agent": "test-agent" },
            ip: "127.0.0.1"
        };
        const res = makeResponse();

        await handler("/signin", "post")(req, res);

        expect(res.statusCode).toBe(200);
        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("INSERT INTO corex_sessions"),
            ["session-1", "user-1", "127.0.0.1", "test-agent"]
        );
        expect(authService.signToken).toHaveBeenCalledWith(
            expect.objectContaining({ sub: "user-1", sessionId: "session-1" })
        );
        expect(res.body.payload.token).toBe("signed-jwt");
    });

    test("sign-in fails closed and does not issue a JWT when session persistence fails", async () => {
        db.query.mockRejectedValueOnce(new Error("database unavailable"));
        const res = makeResponse();

        await handler("/signin", "post")({
            body: { email: "owen@example.test", password: "correct-password" },
            headers: {},
            ip: "127.0.0.1"
        }, res);

        expect(res.statusCode).toBe(503);
        expect(res.body.error).toBe("AUTH_SESSION_STORE_UNAVAILABLE");
        expect(authService.signToken).not.toHaveBeenCalled();
    });

    test("registration persists a session before returning its token", async () => {
        pgStore.getAuthUserByEmail.mockResolvedValueOnce(null);
        const res = makeResponse();

        await handler("/register", "post")({
            body: { email: "new@example.test", password: "correct-password", name: "New" },
            headers: {},
            ip: "127.0.0.1"
        }, res);

        expect(res.statusCode).toBe(200);
        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("INSERT INTO corex_sessions"),
            expect.arrayContaining(["user-1"])
        );
        expect(authService.signToken).toHaveBeenCalledWith(
            expect.objectContaining({ sub: "user-1", sessionId: "session-1" })
        );
    });

    test("/me uses session-aware validation rather than signature-only JWT verification", async () => {
        const res = makeResponse();

        await handler("/me", "get")({
            headers: { authorization: "Bearer signed-jwt" }
        }, res);

        expect(authGuard.validateTokenForWs).toHaveBeenCalledWith("signed-jwt");
        expect(authService.verifyToken).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(200);
        expect(res.body.payload.id).toBe("user-1");
    });

    test("sign-out reports failure when a valid session cannot be revoked", async () => {
        db.query.mockRejectedValueOnce(new Error("database unavailable"));
        const res = makeResponse();

        await handler("/signout", "post")({
            headers: { authorization: "Bearer signed-jwt" }
        }, res);

        expect(res.statusCode).toBe(503);
        expect(res.body.error).toBe("AUTH_SESSION_STORE_UNAVAILABLE");
    });

    test("bootstrap creates the first administrator through the atomic repository operation", async () => {
        pgStore.createFirstAdmin.mockResolvedValueOnce({ ...user, role: "admin" });
        const res = makeResponse();

        await handler("/bootstrap", "post")({
            headers: { "x-admin-key": process.env.ADMIN_SECRET },
            body: { email: "admin@example.test", password: "long-enough-admin-password", name: "Admin" }
        }, res);

        expect(pgStore.createFirstAdmin).toHaveBeenCalledWith({
            email: "admin@example.test",
            name: "Admin",
            passwordHash: "hash"
        });
        expect(pgStore.createUser).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(201);
        expect(res.body.payload.role).toBe("admin");
    });

    test("bootstrap rejects an invalid key without creating an administrator", async () => {
        const res = makeResponse();

        await handler("/bootstrap", "post")({
            headers: { "x-admin-key": "wrong-key" },
            body: { email: "admin@example.test", password: "long-enough-admin-password" }
        }, res);

        expect(res.statusCode).toBe(401);
        expect(res.body.error).toBe("UNAUTHORIZED");
        expect(pgStore.createFirstAdmin).not.toHaveBeenCalled();
    });

    test("bootstrap rejects short administrator passwords", async () => {
        const res = makeResponse();

        await handler("/bootstrap", "post")({
            headers: { "x-admin-key": process.env.ADMIN_SECRET },
            body: { email: "admin@example.test", password: "short" }
        }, res);

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toBe("PASSWORD_TOO_SHORT");
        expect(pgStore.createFirstAdmin).not.toHaveBeenCalled();
    });

    test("bootstrap refuses a second administrator without exposing repository details", async () => {
        pgStore.createFirstAdmin.mockRejectedValueOnce(new Error("FIRST_ADMIN_ALREADY_EXISTS"));
        const res = makeResponse();

        await handler("/bootstrap", "post")({
            headers: { "x-admin-key": process.env.ADMIN_SECRET },
            body: { email: "second@example.test", password: "long-enough-admin-password" }
        }, res);

        expect(res.statusCode).toBe(409);
        expect(res.body.error).toBe("BOOTSTRAP_CLOSED");
        expect(res.body.message).toBeUndefined();
    });

    afterAll(() => {
        if (originalAdminSecret === undefined) delete process.env.ADMIN_SECRET;
        else process.env.ADMIN_SECRET = originalAdminSecret;
        jest.restoreAllMocks();
    });
});
