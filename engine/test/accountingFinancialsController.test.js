"use strict";

const mockGetBrokerSettings = jest.fn();
const mockUpsertBrokerSettings = jest.fn();
const mockGetAccountSnapshot = jest.fn();
const mockGetDefaultForUser = jest.fn();

jest.mock("@core/services/postgres", () => ({
    query: jest.fn(),
    getPool: jest.fn(() => ({ query: jest.fn() })),
}));
jest.mock("@core/services/pgStore", () => ({
    getBrokerSettingsForUser: (...args) => mockGetBrokerSettings(...args),
    upsertBrokerSettingsForUser: (...args) => mockUpsertBrokerSettings(...args),
}));
jest.mock("@core/services/accountingExecutionService", () => ({
    getAccountSnapshot: (...args) => mockGetAccountSnapshot(...args),
}));
jest.mock("@core/services/connectorSettingsService", () => ({
    listForUser: jest.fn(() => []),
    getSchema: jest.fn(() => null),
    getPublicConfig: jest.fn(),
    getConnectorConfig: jest.fn(),
    saveConnectorConfig: jest.fn(),
    toPublicConnection: jest.fn((value) => value),
}));
jest.mock("@data", () => ({
    ProviderManifest: { getManifest: jest.fn(() => null) },
}));
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn(() => ({
        getDefaultForUser: (...args) => mockGetDefaultForUser(...args),
        getByAccountId: jest.fn(),
        archive: jest.fn(),
    })),
}));

const settingsController = require("../routes/settingsController");

const getAccountRoute = settingsController.stack.find(
    (layer) => layer.route?.path === "/account/:mode" && layer.route.methods.get
);
const patchAccountRoute = settingsController.stack.find(
    (layer) => layer.route?.path === "/account/:mode" && layer.route.methods.patch
);

function makeReqRes({ mode = "paper", body = {}, user = { sub: "user-1" } } = {}) {
    const req = { params: { mode }, body, user };
    let statusCode = 200;
    let result = null;
    const res = {
        status(code) { statusCode = code; return this; },
        json(payload) { result = { status: statusCode, body: payload }; return result; },
    };
    return { req, res, getResult: () => result };
}

describe("account settings financial authority", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetBrokerSettings.mockResolvedValue({
            cash: "999999.00",
            initialCash: "999999.00",
            config: { leverage: 100 },
        });
        mockGetDefaultForUser.mockResolvedValue({ accountId: "account-1", type: "PAPER" });
        mockGetAccountSnapshot.mockResolvedValue({
            balance: "5000.00",
            equity: "5001.00",
            usedMargin: "20.00",
            availableMargin: "4981.00",
            marginLevel: "25005.00",
            valuationStatus: "FRESH",
            currency: "USD",
        });
        mockUpsertBrokerSettings.mockImplementation(async (_userId, _mode, value) => ({
            ...value,
            config: value.config,
        }));
    });

    test("GET never substitutes legacy pgStore cash when no accounting snapshot exists", async () => {
        mockGetDefaultForUser.mockResolvedValue(null);
        const { req, res, getResult } = makeReqRes();
        await getAccountRoute.route.stack[0].handle(req, res);

        const payload = getResult().body.payload;
        expect(payload.balance).toBeNull();
        expect(payload.equity).toBeNull();
        expect(payload.initialCash).toBeNull();
        expect(payload.initialCapital).toBeNull();
        expect(payload.valuationStatus).toBe("UNAVAILABLE");
    });

    test("GET returns accounting balance instead of legacy pgStore cash", async () => {
        const { req, res, getResult } = makeReqRes();
        await getAccountRoute.route.stack[0].handle(req, res);

        const payload = getResult().body.payload;
        expect(payload.balance).toBe("5000.00");
        expect(payload.equity).toBe("5001.00");
        expect(payload.initialCash).toBeNull();
        expect(payload.initialCapital).toBe("5000.00");
        expect(payload.balance).not.toBe("999999.00");
        expect(mockGetAccountSnapshot).toHaveBeenCalledWith({
            userId: "user-1",
            tradingAccountId: "account-1",
            mode: "PAPER",
            leverage: "100",
        });
    });

    test("PATCH rejects financial fields instead of persisting fake cash", async () => {
        const { req, res, getResult } = makeReqRes({ body: { balance: "250000" } });
        await patchAccountRoute.route.stack[0].handle(req, res);

        expect(getResult()).toMatchObject({
            status: 400,
            body: {
                success: false,
                error: "ACCOUNTING_FINANCIALS_READ_ONLY",
                fields: ["balance"],
            },
        });
        expect(mockUpsertBrokerSettings).not.toHaveBeenCalled();
    });

    test("PATCH updates broker configuration but reads financials from Accounting", async () => {
        const { req, res, getResult } = makeReqRes({ body: { commissionPct: 0.001 } });
        await patchAccountRoute.route.stack[0].handle(req, res);

        const payload = getResult().body.payload;
        expect(payload.commissionPct).toBe(0.001);
        expect(payload.balance).toBe("5000.00");
        expect(payload.initialCash).toBeNull();
        expect(payload.initialCapital).toBe("5000.00");
        expect(mockUpsertBrokerSettings).toHaveBeenCalledWith("user-1", "paper", expect.objectContaining({
            config: { leverage: 100, commissionPct: 0.001 },
        }));
    });
});
