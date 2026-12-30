jest.mock("@utils/logger", () => ({
    warn: jest.fn(),
    error: jest.fn()
}));

jest.mock("@core/services/postgres", () => ({
    hasDbConfig: jest.fn(),
    query: jest.fn()
}));

jest.mock("@core/services/authService", () => ({
    verifyToken: jest.fn()
}));

const db = require("@core/services/postgres");
const { verifyToken } = require("@core/services/authService");
const authGuard = require("../middleware/authGuard");

const originalNodeEnv = process.env.NODE_ENV;

function makeResponse() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
    return res;
}

describe("authGuard session enforcement", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.NODE_ENV = "test";
        db.hasDbConfig.mockReturnValue(true);
        verifyToken.mockReturnValue({
            sub: "user-1",
            role: "basic",
            email: "stale@example.com",
            sessionId: "session-1"
        });
        db.query.mockResolvedValue({ rows: [] });
    });

    afterAll(() => {
        if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalNodeEnv;
    });

    test("requires an active persisted session and refreshes current user claims", async () => {
        db.query
            .mockResolvedValueOnce({
                rows: [{
                    id: "session-row-1",
                    revoked_at: null,
                    role: "admin",
                    email: "current@example.com",
                    status: "active"
                }]
            })
            .mockResolvedValueOnce({ rows: [] });

        const payload = await authGuard.validateTokenForWs("signed-token");

        expect(payload).toMatchObject({
            sub: "user-1",
            sessionId: "session-1",
            role: "admin",
            email: "current@example.com",
            status: "active"
        });
        expect(db.query).toHaveBeenNthCalledWith(
            1,
            expect.stringContaining("INNER JOIN users"),
            ["session-1", "user-1"]
        );
    });

    test("rejects a missing session record", async () => {
        db.query.mockResolvedValueOnce({ rows: [] });
        await expect(authGuard.validateTokenForWs("signed-token")).rejects.toThrow("SESSION_NOT_FOUND");
    });

    test("rejects a revoked session", async () => {
        db.query.mockResolvedValueOnce({
            rows: [{ id: "session-row-1", revoked_at: new Date(), role: "user", email: "user@example.com", status: "active" }]
        });
        await expect(authGuard.validateTokenForWs("signed-token")).rejects.toThrow("SESSION_REVOKED");
    });

    test("rejects an inactive user even when the session exists", async () => {
        db.query.mockResolvedValueOnce({
            rows: [{ id: "session-row-1", revoked_at: null, role: "user", email: "user@example.com", status: "disabled" }]
        });
        await expect(authGuard.validateTokenForWs("signed-token")).rejects.toThrow("USER_INACTIVE");
    });

    test("fails closed when the configured session store is unavailable", async () => {
        db.query.mockRejectedValueOnce(new Error("connection lost"));
        await expect(authGuard.validateTokenForWs("signed-token")).rejects.toThrow("SESSION_STORE_UNAVAILABLE");
    });

    test("allows token-only development auth only when no session id was issued", async () => {
        db.hasDbConfig.mockReturnValue(false);
        verifyToken.mockReturnValue({ sub: "user-1", role: "user", sessionId: null });
        await expect(authGuard.validateTokenForWs("dev-token")).resolves.toMatchObject({ sub: "user-1" });
        expect(db.query).not.toHaveBeenCalled();
    });

    test("rejects token-only authentication in production when the session store is absent", async () => {
        process.env.NODE_ENV = "production";
        db.hasDbConfig.mockReturnValue(false);
        verifyToken.mockReturnValue({ sub: "user-1", role: "user", sessionId: null });
        await expect(authGuard.validateTokenForWs("token")).rejects.toThrow("SESSION_STORE_UNAVAILABLE");
    });

    test("rejects a session-bearing token when the session store is absent", async () => {
        db.hasDbConfig.mockReturnValue(false);
        await expect(authGuard.validateTokenForWs("signed-token")).rejects.toThrow("SESSION_STORE_UNAVAILABLE");
    });

    test("returns 503 from middleware when session storage is unavailable", async () => {
        db.query.mockRejectedValueOnce(new Error("connection lost"));
        const req = {
            headers: { authorization: "Bearer signed-token" },
            ip: "127.0.0.1",
            method: "GET",
            path: "/api/private"
        };
        const res = makeResponse();

        await authGuard(req, res, jest.fn());

        expect(res.statusCode).toBe(503);
        expect(res.body).toEqual({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
    });
});
