"use strict";

jest.mock("@core/services/postgres", () => ({ query: jest.fn(), getPool: jest.fn(() => ({})) }));
jest.mock("@core/services/pgStore", () => ({ get: jest.fn(), set: jest.fn() }));

const mockIsPluginInstalled = jest.fn();
jest.mock("@core/services/pluginInstallationService", () => ({
    isInstalled: (...args) => mockIsPluginInstalled(...args),
    isInstalledForAccount: jest.fn(),
}));

const mockGetTradingAccountSettings = jest.fn();
const mockUpdateTradingAccountSettings = jest.fn();
jest.mock("@core/services/tradingAccountSettingsService", () => ({
    get: (...args) => mockGetTradingAccountSettings(...args),
    update: (...args) => mockUpdateTradingAccountSettings(...args),
}));

const mockEnsurePaperAccount = jest.fn();
const mockGetAccountSnapshot = jest.fn();
const mockPostCashMovement = jest.fn();
const mockGetCashMovements = jest.fn();
jest.mock("@core/services/accountingExecutionService", () => ({
    ensurePaperAccount: (...args) => mockEnsurePaperAccount(...args),
    getAccountSnapshot: (...args) => mockGetAccountSnapshot(...args),
    postCashMovement: (...args) => mockPostCashMovement(...args),
    getCashMovements: (...args) => mockGetCashMovements(...args),
}));

const mockGetConnectorConfig = jest.fn();
const mockListForUser = jest.fn(() => [
    { connectorType: "twelvedata", schema: {} },
    { connectorType: "metaapi", schema: {} },
]);
const mockGetSchema = jest.fn((t) => (t === "metaapi" ? { config: {}, secrets: ["token"] } : null));
const mockGetPublicConfig = jest.fn();
const mockListConnections = jest.fn();
const mockSaveConnectorConfig = jest.fn();
const mockToPublicConnection = jest.fn((item) => ({
    connectionId: item.connectionId,
    connectorType: item.connectorType,
    hasSecrets: Boolean(item.credentials),
    maskedKeys: item.credentials ? { token: "••••••••" } : {},
}));

jest.mock("@core/services/connectorSettingsService", () => ({
    getConnectorConfig: (...args) => mockGetConnectorConfig(...args),
    listForUser: (...args) => mockListForUser(...args),
    getSchema: (...args) => mockGetSchema(...args),
    getPublicConfig: (...args) => mockGetPublicConfig(...args),
    listConnections: (...args) => mockListConnections(...args),
    toPublicConnection: (...args) => mockToPublicConnection(...args),
    saveConnectorConfig: (...args) => mockSaveConnectorConfig(...args),
}));

const mockGetDefaultForUser = jest.fn();
const mockCreateAccount = jest.fn();
const mockGetByAccountId = jest.fn();
const mockArchiveAccount = jest.fn();
const mockRestoreAccount = jest.fn();
const mockRuntimeAll = jest.fn(() => []);
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn(() => ({
        create: (...args) => mockCreateAccount(...args),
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
const modeResetRoute = settingsController.stack.find(
    (l) => l.route && l.route.path === "/account/:mode/reset" && l.route.methods.post
);
const convenienceRoute = settingsController.stack.find(
    (l) => l.route && l.route.path === "/connectors/:type" && l.route.methods.get
);
const engineSettingsSchemaRoute = settingsController.stack.find(
    (l) => l.route && l.route.path === "/engine/schema" && l.route.methods.get
);

const accountConnectorRouter = settingsController.accountConnectorRouter;
const accountCreateRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/" && l.route.methods.post
);
const accountConnectorPutRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/connectors/:type" && l.route.methods.put
);
const accountConnectorGetRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/connectors/:type" && l.route.methods.get
);
const accountArchiveRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/archive" && l.route.methods.patch
);
const accountAccountingRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/accounting" && l.route.methods.get
);
const accountSettingsGetRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/settings" && l.route.methods.get
);
const accountSettingsPatchRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/settings" && l.route.methods.patch
);
const accountDiagnosticsRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/diagnostics" && l.route.methods.get
);
const accountDepositRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/funds/deposit" && l.route.methods.post
);
const accountWithdrawalRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/funds/withdrawal" && l.route.methods.post
);
const accountCashMovementsRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/funds/movements" && l.route.methods.get
);
const accountRestoreRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/restore" && l.route.methods.patch
);
const accountConnectionsPostRoute = accountConnectorRouter.stack.find(
    (l) => l.route && l.route.path === "/:accountId/connections" && l.route.methods.post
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

describe("trading account creation and accounting initialization", () => {
    beforeEach(() => {
        mockCreateAccount.mockReset();
        mockEnsurePaperAccount.mockReset();
        mockArchiveAccount.mockReset();
    });

    test("route is registered", () => {
        expect(accountCreateRoute).toBeDefined();
    });

    test("creates a PAPER ledger and returns its opening account snapshot", async () => {
        mockCreateAccount.mockResolvedValue({
            ok: true,
            account: { accountId: "cx_pap_new", userId: "u1", type: "paper", label: "Paper One" },
        });
        mockEnsurePaperAccount.mockResolvedValue({
            bookId: "lb_paper_new",
            currency: "USD",
            balance: "100000",
            equity: "100000",
            valuationStatus: "FRESH",
        });
        const { req, res, getResult } = makeReqRes({ user: { sub: "u1" } });
        req.body = { type: "paper", label: "Paper One" };

        await accountCreateRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(201);
        expect(mockCreateAccount).toHaveBeenCalledWith({ userId: "u1", type: "paper", label: "Paper One" });
        expect(mockEnsurePaperAccount).toHaveBeenCalledWith({
            userId: "u1",
            tradingAccountId: "cx_pap_new",
            initialCash: "100000",
            accountCurrency: "USD",
            reportingCurrency: "USD",
        });
        expect(getResult().body.payload.accounting).toMatchObject({
            bookId: "lb_paper_new",
            balance: "100000",
            equity: "100000",
        });
    });

    test("accepts an explicit PAPER opening amount and currency", async () => {
        mockCreateAccount.mockResolvedValue({
            ok: true,
            account: { accountId: "cx_pap_eur", userId: "u1", type: "paper" },
        });
        mockEnsurePaperAccount.mockResolvedValue({
            bookId: "lb_paper_eur",
            currency: "EUR",
            balance: "25000",
            equity: "25000",
            valuationStatus: "FRESH",
        });
        const { req, res, getResult } = makeReqRes({ user: { sub: "u1" } });
        req.body = { type: "paper", initialCash: "25000.50", currency: "eur" };

        await accountCreateRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(201);
        expect(mockEnsurePaperAccount).toHaveBeenCalledWith(expect.objectContaining({
            initialCash: "25000.50",
            accountCurrency: "EUR",
            reportingCurrency: "EUR",
        }));
    });

    test("rejects malformed opening amounts before creating the account", async () => {
        const { req, res, getResult } = makeReqRes({ user: { sub: "u1" } });
        req.body = { type: "paper", initialCash: "1e6" };

        await accountCreateRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(400);
        expect(getResult().body.error).toBe("INVALID_INITIAL_CASH");
        expect(mockCreateAccount).not.toHaveBeenCalled();
    });

    test("archives a PAPER account if its authoritative ledger cannot be initialized", async () => {
        mockCreateAccount.mockResolvedValue({
            ok: true,
            account: { accountId: "cx_pap_failed", userId: "u1", type: "paper" },
        });
        mockEnsurePaperAccount.mockRejectedValue(new Error("POSTGRES_UNAVAILABLE"));
        mockArchiveAccount.mockResolvedValue({ ok: true });
        const { req, res, getResult } = makeReqRes({ user: { sub: "u1" } });
        req.body = { type: "paper" };

        await accountCreateRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(503);
        expect(getResult().body.error).toBe("PAPER_ACCOUNT_ACCOUNTING_INITIALIZATION_FAILED");
        expect(mockArchiveAccount).toHaveBeenCalledWith("cx_pap_failed");
    });

    test("does not create a PAPER ledger for an unbound LIVE account", async () => {
        mockCreateAccount.mockResolvedValue({
            ok: true,
            account: { accountId: "cx_liv_new", userId: "u1", type: "live" },
        });
        const { req, res, getResult } = makeReqRes({ user: { sub: "u1" } });
        req.body = { type: "live" };

        await accountCreateRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(201);
        expect(mockEnsurePaperAccount).not.toHaveBeenCalled();
        expect(getResult().body.payload.accounting).toBeUndefined();
    });
});

describe("account-scoped accounting snapshot", () => {
    beforeEach(() => {
        mockGetByAccountId.mockReset();
        mockGetAccountSnapshot.mockReset();
    });

    test("returns the accounting projection for the owned account without accepting a client mode", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
        });
        mockGetAccountSnapshot.mockResolvedValue({
            accountId: "cx_pap_owned",
            mode: "PAPER",
            balance: "100000",
            equity: "100000",
            valuationStatus: "FRESH",
        });
        const { req, res, getResult } = makeReqRes({
            params: { accountId: "cx_pap_owned" },
            user: { sub: "u1" },
        });
        req.query.mode = "LIVE";

        await accountAccountingRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(200);
        expect(mockGetAccountSnapshot).toHaveBeenCalledWith({
            userId: "u1",
            tradingAccountId: "cx_pap_owned",
            mode: "PAPER",
            leverage: "100",
        });
        expect(getResult().body.payload.equity).toBe("100000");
    });

    test("does not disclose an accounting book owned by another user", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_other",
            userId: "u2",
            type: "paper",
        });
        const { req, res, getResult } = makeReqRes({
            params: { accountId: "cx_pap_other" },
            user: { sub: "u1" },
        });

        await accountAccountingRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(404);
        expect(getResult().body.error).toBe("ACCOUNT_NOT_FOUND");
        expect(mockGetAccountSnapshot).not.toHaveBeenCalled();
    });

    test("returns a clear not-found response before a LIVE account has an accounting book", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_liv_owned",
            userId: "u1",
            type: "live",
        });
        mockGetAccountSnapshot.mockResolvedValue(null);
        const { req, res, getResult } = makeReqRes({
            params: { accountId: "cx_liv_owned" },
            user: { sub: "u1" },
        });

        await accountAccountingRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(404);
        expect(getResult().body.error).toBe("ACCOUNTING_BOOK_NOT_FOUND");
        expect(mockGetAccountSnapshot).toHaveBeenCalledWith(expect.objectContaining({
            mode: "LIVE",
            leverage: "1",
        }));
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

describe("account-scoped settings ownership and versioning", () => {
    beforeEach(() => {
        mockGetByAccountId.mockReset();
        mockGetTradingAccountSettings.mockReset();
        mockUpdateTradingAccountSettings.mockReset();
    });

    test("returns account settings only to the account owner", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        mockGetTradingAccountSettings.mockResolvedValue({
            schemaVersion: 1,
            settingsVersion: 2,
            values: { maxDrawdownPct: 7.5 },
        });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        await accountSettingsGetRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockGetTradingAccountSettings).toHaveBeenCalledWith("cx_pap_owned");
        expect(getResult().body.payload.values.maxDrawdownPct).toBe(7.5);
    });

    test("does not read account settings belonging to another user", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_other", userId: "u2" });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_other" } });
        await accountSettingsGetRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(404);
        expect(getResult().body.error).toBe("ACCOUNT_NOT_FOUND");
        expect(mockGetTradingAccountSettings).not.toHaveBeenCalled();
    });

    test("updates only the selected owned account with optimistic version", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        mockUpdateTradingAccountSettings.mockResolvedValue({
            schemaVersion: 1,
            settingsVersion: 3,
            values: { maxDrawdownPct: 6 },
        });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.body = { expectedSettingsVersion: 2, settings: { maxDrawdownPct: 6 } };
        await accountSettingsPatchRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockUpdateTradingAccountSettings).toHaveBeenCalledWith(
            "cx_pap_owned",
            { maxDrawdownPct: 6 },
            2
        );
        expect(getResult().body.payload.settingsVersion).toBe(3);
    });

    test("returns a conflict when the submitted settings version is stale", async () => {
        mockGetByAccountId.mockResolvedValue({ accountId: "cx_pap_owned", userId: "u1" });
        const conflict = new Error("ACCOUNT_SETTINGS_VERSION_CONFLICT");
        conflict.code = "ACCOUNT_SETTINGS_VERSION_CONFLICT";
        conflict.expectedSettingsVersion = 2;
        conflict.currentSettingsVersion = 4;
        mockUpdateTradingAccountSettings.mockRejectedValue(conflict);
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.body = { expectedSettingsVersion: 2, settings: { maxDrawdownPct: 6 } };
        await accountSettingsPatchRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("ACCOUNT_SETTINGS_VERSION_CONFLICT");
        expect(getResult().body.currentSettingsVersion).toBe(4);
    });

    test("diagnostics expose account-scoped runtime pins without leaking provider credentials", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
            label: "Paper account",
            status: "active",
            isDefault: true,
        });
        mockGetTradingAccountSettings.mockResolvedValue({
            schemaVersion: 1,
            settingsVersion: 2,
            values: { maxDrawdownPct: 6 },
            effective: { maxDrawdownPct: 6, applyPolicy: "NEXT_RUNTIME" },
            provenance: { maxDrawdownPct: "ACCOUNT_SETTING" },
            updatedAt: "2026-12-14T00:00:00.000Z",
        });
        mockListConnections.mockResolvedValue([{
            connectionId: "conn-1",
            connectorType: "metaapi",
            credentials: { token: "must-not-leak" },
        }]);
        mockGetAccountSnapshot.mockResolvedValue({
            valuationStatus: "FRESH",
            currency: "USD",
            bookId: "book-1",
        });
        mockRuntimeAll.mockReturnValue([{
            runtimeId: "runtime-1",
            accountId: "cx_pap_owned",
            strategyName: "EMA_CROSS",
            symbol: "EURUSD",
            mode: "PAPER",
            actualState: "ACTIVE",
            startedAt: 123,
            riskSettingsSnapshot: {
                schemaVersion: 1,
                settingsVersion: 1,
                maxDrawdownPct: 10,
            },
            dataConnectionSnapshot: {
                connectionId: "conn-1",
                connectorType: "metaapi",
                settingsVersion: 4,
                credentials: { token: "must-not-leak" },
            },
        }]);

        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        await accountDiagnosticsRoute.route.stack[0].handle(req, res);
        const payload = getResult().body.payload;
        expect(getResult().status).toBe(200);
        expect(payload.runtimes[0].risk).toMatchObject({
            settingsVersion: 1,
            maxDrawdownPct: 10,
            differsFromCurrent: true,
        });
        expect(payload.runtimes[0].dataConnection).toEqual({
            connectionId: "conn-1",
            connectorType: "metaapi",
            settingsVersion: 4,
        });
        expect(JSON.stringify(payload)).not.toContain("must-not-leak");
        expect(payload.accounting).toMatchObject({ status: "AVAILABLE", currency: "USD" });
    });
});

describe("global user settings schema route", () => {
    test("exposes a versioned schema separately from the user's values", async () => {
        const { req, res, getResult } = makeReqRes();
        await engineSettingsSchemaRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(getResult().body.payload).toMatchObject({
            schemaVersion: 1,
            scope: "user",
        });
        expect(getResult().body.payload.fields).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ key: "maxConcurrentStrategies", operationalStatus: "PERSISTED_ONLY" }),
                expect.objectContaining({ key: "riskMaxDailyLossPct", mutability: "read-only" }),
            ])
        );
    });
});

describe("account funds operations", () => {
    beforeEach(() => {
        mockGetByAccountId.mockReset();
        mockPostCashMovement.mockReset();
        mockGetAccountSnapshot.mockReset();
    });

    test("records a manual PAPER deposit through CoreX Accounting", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
            status: "active",
        });
        mockPostCashMovement.mockResolvedValue({
            journalId: "jr-1",
            eventType: "DEPOSIT",
            amount: "250",
            currency: "USD",
            duplicate: false,
        });
        mockGetAccountSnapshot.mockResolvedValue({ balance: "1250", equity: "1250", currency: "USD" });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.body = {
            amount: "250",
            currency: "USD",
            reason: "Manual funding",
            idempotencyKey: "deposit-idempotency-0001",
        };
        await accountDepositRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockPostCashMovement).toHaveBeenCalledWith(expect.objectContaining({
            userId: "u1",
            tradingAccountId: "cx_pap_owned",
            eventType: "DEPOSIT",
            amount: "250",
            currency: "USD",
        }));
        expect(getResult().body.payload.movement.journalId).toBe("jr-1");
        expect(getResult().body.message).toContain("No external payment was initiated");
    });

    test("does not expose manual ledger withdrawals for LIVE accounts", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_live_owned",
            userId: "u1",
            type: "live",
            status: "active",
        });
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_live_owned" } });
        req.body = { amount: "100", currency: "USD", reason: "Withdrawal", idempotencyKey: "withdraw-idempotency-0001" };
        await accountWithdrawalRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("LIVE_FUNDS_OPERATIONS_NOT_READY");
        expect(mockPostCashMovement).not.toHaveBeenCalled();
    });

    test("returns a conflict when a withdrawal exceeds available cash", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
            status: "active",
        });
        mockPostCashMovement.mockRejectedValue(new Error("ACCOUNTING_WITHDRAWAL_EXCEEDS_CASH"));
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.body = { amount: "2000", currency: "USD", reason: "Withdrawal", idempotencyKey: "withdraw-idempotency-0002" };
        await accountWithdrawalRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("ACCOUNTING_WITHDRAWAL_EXCEEDS_CASH");
    });

    test("requires a durable user-owned plugin installation before creating an account connection", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
            status: "active",
        });
        mockIsPluginInstalled.mockResolvedValue(false);
        mockSaveConnectorConfig.mockReset();
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.body = { connectorType: "metaapi", config: { accountId: "broker-account" }, secrets: { token: "secret" } };

        await accountConnectionsPostRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("PLUGIN_NOT_INSTALLED");
        expect(mockIsPluginInstalled).toHaveBeenCalledWith("u1", "metaapi");
        expect(mockSaveConnectorConfig).not.toHaveBeenCalled();
    });

    test("returns journal-backed cash movement history for the selected PAPER account", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "cx_pap_owned",
            userId: "u1",
            type: "paper",
            status: "active",
        });
        mockGetCashMovements.mockResolvedValue([{
            journalId: "jr-1",
            eventType: "DEPOSIT",
            amount: "250",
            currency: "USD",
        }]);
        const { req, res, getResult } = makeReqRes({ params: { accountId: "cx_pap_owned" } });
        req.query = { limit: "20" };
        await accountCashMovementsRoute.route.stack[0].handle(req, res);
        expect(getResult().status).toBe(200);
        expect(mockGetCashMovements).toHaveBeenCalledWith({
            userId: "u1",
            tradingAccountId: "cx_pap_owned",
            mode: "PAPER",
            limit: 20,
        });
        expect(getResult().body.payload.movements[0].journalId).toBe("jr-1");
    });

    test("rejects LIVE account configuration reset before any repository access", async () => {
        mockGetTradingAccountSettings.mockClear();
        mockGetByAccountId.mockClear();
        const { req, res, getResult } = makeReqRes({ params: { mode: "live" } });

        await modeResetRoute.route.stack[0].handle(req, res);

        expect(getResult().status).toBe(409);
        expect(getResult().body.error).toBe("LIVE_EXECUTION_DISABLED");
        expect(mockGetTradingAccountSettings).not.toHaveBeenCalled();
        expect(mockGetByAccountId).not.toHaveBeenCalled();
    });
});
