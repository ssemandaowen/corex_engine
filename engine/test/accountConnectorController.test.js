"use strict";

const mockGetByAccountId = jest.fn();
const mockListConnections = jest.fn();
const mockToPublicConnection = jest.fn((value) => ({ id: value.id, hasSecrets: true, maskedKeys: { apiKey: "••••••" } }));

jest.mock("@core/services/postgres", () => ({ getPool: jest.fn(() => ({})), query: jest.fn() }));
jest.mock("@core/services/pgStore", () => ({}));
jest.mock("@core/services/connectorSettingsService", () => ({
    listForUser: jest.fn(() => [{ connectorType: "twelvedata" }]),
    listConnections: (...args) => mockListConnections(...args),
    toPublicConnection: (...args) => mockToPublicConnection(...args),
    getSchema: jest.fn(),
    saveConnectorConfig: jest.fn(),
    getConnectionById: jest.fn(),
    getPublicConfig: jest.fn(),
}));
jest.mock("@core/services/userEngineSettingsService", () => ({}));
jest.mock("@core/services/tradingAccountSettingsService", () => ({}));
jest.mock("@core/services/accountingExecutionService", () => ({}));
jest.mock("@data", () => ({ ProviderManifest: { getManifest: jest.fn(() => ({ connectorType: "twelvedata" })) } }));
jest.mock("@core/services/executionModeCapabilities", () => ({
    getExecutionModeCapabilities: jest.fn(() => ({ paper: true, live: false })),
    assertExecutionModeAvailable: jest.fn(),
}));
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn(() => ({ getByAccountId: (...args) => mockGetByAccountId(...args) })),
}));

const accountConnectorRouter = require("../routes/accountConnectorController");
const listConnectionsRoute = accountConnectorRouter.stack.find(
    (layer) => layer.route?.path === "/:accountId/connections" && layer.route.methods.get
);

function makeReqRes(userId) {
    const req = { params: { accountId: "account-1" }, user: userId ? { sub: userId } : null };
    let statusCode = 200;
    let body = null;
    const res = {
        status(code) { statusCode = code; return this; },
        json(value) { body = value; return { status: statusCode, body }; },
    };
    return { req, res, getResult: () => ({ status: statusCode, body }) };
}

describe("account connector ownership", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetByAccountId.mockResolvedValue({ accountId: "account-1", userId: "owner-1", status: "active", type: "paper" });
        mockListConnections.mockResolvedValue([{ id: "connection-1", connectorType: "twelvedata" }]);
    });

    test("a different tenant cannot list another account's connections", async () => {
        const { req, res, getResult } = makeReqRes("attacker-1");
        await listConnectionsRoute.route.stack[0].handle(req, res);
        expect(getResult()).toMatchObject({ status: 404, body: { success: false, error: "ACCOUNT_NOT_FOUND" } });
        expect(mockListConnections).not.toHaveBeenCalled();
    });

    test("the account owner receives only public, masked connection data", async () => {
        const { req, res, getResult } = makeReqRes("owner-1");
        await listConnectionsRoute.route.stack[0].handle(req, res);
        expect(getResult()).toMatchObject({
            status: 200,
            body: { success: true, payload: [{ id: "connection-1", hasSecrets: true, maskedKeys: { apiKey: "••••••" } }] },
        });
        expect(mockListConnections).toHaveBeenCalledWith("account-1", { includeRevoked: true });
    });
});