"use strict";

jest.mock("@core/services/postgres", () => ({ query: jest.fn(), getPool: jest.fn(() => ({})) }));
jest.mock("@core/services/pgStore", () => ({ get: jest.fn(), set: jest.fn() }));
jest.mock("@core/services/historicalCache", () => ({ get: jest.fn(), set: jest.fn(), invalidate: jest.fn() }));

const mockGetConnectorConfig = jest.fn();
const mockListForUser = jest.fn(() => [
    { connectorType: "twelvedata", schema: {} },
    { connectorType: "metaapi", schema: {} },
]);
const mockGetSchema = jest.fn((t) => (t === "metaapi" ? { config: {}, secrets: ["token"] } : null));
const mockGetPublicConfig = jest.fn();

jest.mock("@core/services/connectorSettingsService", () => ({
    getConnectorConfig: (...args) => mockGetConnectorConfig(...args),
    listForUser: (...args) => mockListForUser(...args),
    getSchema: (...args) => mockGetSchema(...args),
    getPublicConfig: (...args) => mockGetPublicConfig(...args),
    saveConnectorConfig: jest.fn(),
}));

const mockGetDefaultForUser = jest.fn();
const mockGetByAccountId = jest.fn();
const mockArchiveAccount = jest.fn();
const mockRestoreAccount = jest.fn();
const mockRuntimeAll = jest.fn(() => []);
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn(() => ({
        getDefaultForUser: (userId, mode) => mockGetDefaultForUser(userId, mode),
        getByAccountId: (accountId) => mockGetByAccountId(accountId),
        archive: (accountId) => mockArchiveAccount(accountId),
        restore: (accountId) => mockRestoreAccount(accountId),
    })),
}));
jest.mock("../core/runtime/RuntimeRegistry", () => ({
    all: (...args) => mockRuntimeAll(...args),
}));

// Capture the convenience route handler by inspecting the exported router stack.
const settingsController = require("../routes/settingsController");
const convenienceRoute = settingsController.stack.find(
    (l) => l.route && l.route.path === "/connectors/:type" && l.route.methods.get
);

const accountConnectorRouter = settingsController.accountConnectorRouter;
const accountConnectorPutRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/connectors/:type" && l.route.methods.put
);
const accountConnectorGetRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/connectors/:type" && l.route.methods.get
);
const accountArchiveRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/archive" && l.route.methods.patch
);
const accountRestoreRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/restore" && l.route.methods.patch
);

function makeReqRes({ query = {}, params = {}, user = { sub: "u1" } } = {}) {
    const req = { query, params, user, body: {} };
    let capturedStatus = 200;
    const res = {
        status(code) { capturedStatus = code; return this; },
        json(body) { return { status: capturedStatus, body }; },
    };
    // Wrap res.json to capture synchronously
    let result = null;
    res.json = (body) => { result = { status: capturedStatus, body }; return result; };
    return { req, res, getResult: () => result, getStatus: () => capturedStatus };
}

describe("settingsController GET /connectors/:type convenience route", () => {
    beforeEach(() => {
        mockGetConnectorConfig.mockReset();
        mockGetPublicConfig.mockReset();
        mockGetDefaultForUser.mockReset();
    });

    test("route is registered", () => {
        expect(convenienceRoute).toBeDefined();
    });

    test("returns 400 when ?mode= is missing", async () => {
        const { req, res, getResult } = makeReqRes({ params: { type: "metaapi" } });
        await convenienceRoute.route.stack[0].handle(req, res);
        const r = getResult();
        expect(r.status).toBe(400);
        expect(r.body.error).toBe("mode query param required (paper|live)");
    });

    test("returns 400 when ?mode= is invalid", async () => {
        const { req, res, getResult } = makeReqRes({ params: { type: "metaapi" }, query: { mode: "backtest" } });
        await convenienceRoute.route.stack[0].handle(req, res);
        const r = getResult();
        expect(r.status).toBe(400);
        expect(r.body.error).toBe("mode query param required (paper|live)");
    });

    test("passes mode through to getDefaultForUser as accountType", async () => {
        mockGetDefaultForUser.mockResolvedValue({ accountId: "cx_pap_abc123" });
        mockGetPublicConfig.mockResolvedValue({ hasSecrets: true, maskedKeys: { token: "<redacted>" }, config: {} });
        const { req, res, getResult } = makeReqRes({ params: { type: "metaapi" }, query: { mode: "paper" } });
        await convenienceRoute.route.stack[0].handle(req, res);
        const r = getResult();
        expect(r.status).toBe(200);
        expect(mockGetDefaultForUser).toHaveBeenCalledWith("u1", "paper");
        expect(mockGetPublicConfig).toHaveBeenCalledWith("cx_pap_abc123", "metaapi");
    });

    test("?mode=paper and ?mode=live return different connector configs (masked)", async () => {
        mockGetDefaultForUser.mockImplementation((userId, mode) =>
            Promise.resolve(mode === "paper" ? { accountId: "cx_pap_abc" } : { accountId: "cx_liv_xyz" })
        );
        mockGetPublicConfig.mockImplementation((accountId) =>
            Promise.resolve({
                hasSecrets: true,
                maskedKeys: { token: "<redacted>" },
                config: { accountId }
            })
        );
        const paper = makeReqRes({ params: { type: "metaapi" }, query: { mode: "paper" } });
        const live = makeReqRes({ params: { type: "metaapi" }, query: { mode: "live" } });
        await convenienceRoute.route.stack[0].handle(paper.req, paper.res);
        await convenienceRoute.route.stack[0].handle(live.req, live.res);
        const paperR = paper.getResult();
        const liveR = live.getResult();
        expect(paperR.status).toBe(200);
        expect(liveR.status).toBe(200);
        expect(paperR.body.payload.config.accountId).toBe("cx_pap_abc");
        expect(liveR.body.payload.config.accountId).toBe("cx_liv_xyz");
        // Both responses must be masked, not raw tokens.
        expect(paperR.body.payload.maskedKeys.token).toBe("<redacted>");
        expect(liveR.body.payload.maskedKeys.token).toBe("<redacted>");
        expect(paperR.body.payload.secrets).toBeUndefined();
        expect(liveR.body.payload.secrets).toBeUndefined();
    });

    test("returns 404 NO_DEFAULT_ACCOUNT when no default for that type", async () => {
        mockGetDefaultForUser.mockResolvedValue(null);
        const { req, res, getResult } = makeReqRes({ params: { type: "metaapi" }, query: { mode: "live" } });
        await convenienceRoute.route.stack[0].handle(req, res);
        const r = getResult();
        expect(r.status).toBe(404);
        expect(r.body.error).toBe("NO_DEFAULT_ACCOUNT");
    });
});

describe("account-scoped connector ownership", () => {
    beforeEach(() => {
        mockGetByAccountId.mockReset();
    });

    test("rejects saving connector settings for another user's account", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_other", userId: "u2" });
        const { req, res, getResult } = makeReqRes({
            params: { accountId: "cx_pap_other", type: "metaapi" },
            user: { sub: "u1" }
        });
        await accountConnectorPutRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(404);
        expect(getResult().body.error).toBe("ACCOUNT_NOT_FOUND");
    });

    test("rejects reading connector settings for another user's account", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_other", userId: "u2" });
        const { req, res, getResult } = makeReqRes({
            params: { accountId: "cx_pap_other", type: "metaapi" },
            user: { sub: "u1" }
        });
        await accountConnectorGetRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(404);
        expect(getResult().body.error).toBe("ACCOUNT_NOT_FOUND");
    });
});

describe("account archive runtime safety", () => {
    beforeEach(() => {
        mockGetByAccountId.mockReset();
        mockArchiveAccount.mockReset();
        mockRestoreAccount.mockReset();
        mockRuntimeAll.mockReset();
        mockRuntimeAll.mockReturnValue([]);
    });

    test("refuses to archive an account while it owns a non-terminal runtime", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        mockRuntimeAll.mockReturnValue([{
            runtimeId: "runtime-1",
            accountId: "cx_pap_owned",
            actualState: "ACTIVE",
        }]);
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        await accountArchiveRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("ACCOUNT_HAS_ACTIVE_RUNTIMES");
        expect(getResult().body.runtimeIds).toEqual(["runtime-1"]);
        expect(mockArchiveAccount).not.toHaveBeenCalled();
    });

    test("archives an owned account when no active runtime uses it", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        mockRuntimeAll.mockReturnValue([]);
        mockArchiveAccount.mockResolvedValue({ ok: true, account: { accountId: "cx_pap_owned", status: "archived" } });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        await accountArchiveRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockArchiveAccount).toHaveBeenCalledWith("cx_pap_owned");
    });
    test("restores only an account owned by the signed-in user", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        mockRestoreAccount.mockResolvedValue({ ok: true, account: { accountId: "cx_pap_owned", status: "active" } });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        await accountRestoreRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockRestoreAccount).toHaveBeenCalledWith("cx_pap_owned");
    });

    test("does not restore an account owned by another user", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_other", userId: "u2" });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_other" } });
        await accountRestoreRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(404);
        expect(mockRestoreAccount).not.toHaveBeenCalled();
    });
});
