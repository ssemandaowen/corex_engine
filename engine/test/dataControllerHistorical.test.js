"use strict";

const mockGetByAccountId = jest.fn();
const mockResolveConnection = jest.fn();
const mockCreateProvider = jest.fn();
const mockProviderHas = jest.fn(() => true);
const mockGetManifest = jest.fn();

jest.mock("@core/services/postgres", () => ({
    getPool: jest.fn(() => ({})),
    hasDbConfig: jest.fn(() => true),
    query: jest.fn()
}));
jest.mock("@core/middleware/authGuard", () => jest.fn((req, res, next) => {
    req.user = req.user || { sub: "user-1" };
    next();
}));
jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    })
}));
jest.mock("../services/connectionRuntimeResolver", () => jest.fn().mockImplementation(() => ({
    resolve: mockResolveConnection
})));
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn().mockImplementation(() => ({
        getByAccountId: mockGetByAccountId
    }))
}));
jest.mock("../../packages/corex-market-data", () => ({
    providerPluginRegistry: {
        has: mockProviderHas,
        create: mockCreateProvider
    },
    ProviderManifest: {
        getManifest: mockGetManifest
    }
}));

const db = require("@core/services/postgres");
const dataController = require("../routes/dataController");

const candlesRoute = dataController.stack.find(
    (layer) => layer.route && layer.route.path === "/candles" && layer.route.methods.get
);
const candlesHandler = candlesRoute.route.stack[0].handle;

function makeResponse() {
    const res = {
        statusCode: 200,
        body: null,
        headers: {},
        writableEnded: false,
        destroyed: false,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            this.writableEnded = true;
            return this;
        },
        set(name, value) {
            this.headers[name] = value;
            return this;
        },
        once(event, callback) {
            this.closeListener = callback;
            return this;
        },
        removeListener(event, callback) {
            if (this.closeListener === callback) this.closeListener = null;
            return this;
        }
    };
    return res;
}

function makeProvider(bars = [{
    time: 1760000000000,
    open: 100,
    high: 105,
    low: 98,
    close: 103,
    volume: 12,
    symbol: "BTCUSD"
}]) {
    return {
        connect: jest.fn().mockResolvedValue(undefined),
        fetchHistory: jest.fn().mockResolvedValue(bars),
        cleanup: jest.fn().mockResolvedValue(undefined)
    };
}

function makeRequest(query = {}) {
    return {
        user: { sub: "user-1" },
        query: {
            accountId: "account-1",
            connectionId: "connection-1",
            symbol: "BTC/USD",
            timeframe: "1h",
            ...query
        }
    };
}

describe("GET /api/data/candles", () => {
    let provider;

    beforeEach(() => {
        jest.clearAllMocks();
        db.hasDbConfig.mockReturnValue(true);
        provider = makeProvider();
        mockGetByAccountId.mockResolvedValue({
            accountId: "account-1",
            userId: "user-1",
            status: "active"
        });
        mockResolveConnection.mockResolvedValue({
            snapshot: {
                accountId: "account-1",
                connectionId: "connection-1",
                connectorType: "twelvedata",
                settingsVersion: 3,
                config: { timeoutMs: 5000 }
            },
            credentials: { apiKey: "test-only-secret" }
        });
        mockGetManifest.mockReturnValue({
            id: "twelvedata",
            axis: "data",
            capabilities: {
                maxBars: 1000,
                supportedIntervals: ["1m", "5m", "1h", "1d"]
            }
        });
        mockProviderHas.mockReturnValue(true);
        mockCreateProvider.mockResolvedValue(provider);
    });

    test("fetches through the selected owned provider connection and returns normalized bars", async () => {
        const req = makeRequest({ limit: "250" });
        const res = makeResponse();

        await candlesHandler(req, res);

        expect(mockGetByAccountId).toHaveBeenCalledWith("account-1");
        expect(mockResolveConnection).toHaveBeenCalledWith({
            accountId: "account-1",
            connectionId: "connection-1",
            purpose: "data",
            expectedSettingsVersion: undefined
        });
        expect(mockCreateProvider).toHaveBeenCalledWith("twelvedata", {
            timeoutMs: 5000,
            apiKey: "test-only-secret"
        });
        expect(provider.connect).toHaveBeenCalledTimes(1);
        expect(provider.fetchHistory).toHaveBeenCalledWith(expect.objectContaining({
            symbol: "BTC/USD",
            interval: "1h",
            outputsize: 250,
            signal: expect.any(AbortSignal)
        }));
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
        expect(res.headers["Cache-Control"]).toBe("no-store");
        expect(res.statusCode).toBe(200);
        expect(res.body).toMatchObject({
            success: true,
            payload: [{
                time: 1760000000000,
                open: 100,
                high: 105,
                low: 98,
                close: 103,
                volume: 12,
                symbol: "BTCUSD"
            }],
            meta: {
                accountId: "account-1",
                connectionId: "connection-1",
                providerId: "twelvedata",
                settingsVersion: 3,
                timeframe: "1h",
                count: 1,
                limit: 250
            }
        });
    });

    test("fails explicitly when the account store is unavailable", async () => {
        db.hasDbConfig.mockReturnValue(false);
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(503);
        expect(res.body.error).toBe("ACCOUNT_STORE_UNAVAILABLE");
        expect(mockResolveConnection).not.toHaveBeenCalled();
    });

    test("requires an explicit account and connection", async () => {
        const res = makeResponse();
        await candlesHandler(makeRequest({ accountId: "" }), res);
        expect(res.statusCode).toBe(400);
        expect(res.body.error).toBe("ACCOUNT_REQUIRED");
        expect(mockResolveConnection).not.toHaveBeenCalled();
    });

    test("does not disclose a foreign account", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "account-1",
            userId: "another-user",
            status: "active"
        });
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(404);
        expect(res.body.error).toBe("ACCOUNT_NOT_FOUND");
        expect(mockResolveConnection).not.toHaveBeenCalled();
    });

    test("rejects archived accounts", async () => {
        mockGetByAccountId.mockResolvedValue({
            accountId: "account-1",
            userId: "user-1",
            status: "archived"
        });
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(409);
        expect(res.body.error).toBe("ACCOUNT_NOT_ACTIVE");
        expect(mockResolveConnection).not.toHaveBeenCalled();
    });

    test("rejects unsupported provider intervals before creating a provider", async () => {
        const res = makeResponse();

        await candlesHandler(makeRequest({ timeframe: "4h" }), res);

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toBe("TIMEFRAME_UNSUPPORTED");
        expect(mockCreateProvider).not.toHaveBeenCalled();
    });

    test("enforces provider and global bar limits", async () => {
        const res = makeResponse();

        await candlesHandler(makeRequest({ limit: "1001" }), res);

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toBe("CANDLE_LIMIT_EXCEEDED");
        expect(res.body.payload.maxAllowed).toBe(1000);
        expect(mockCreateProvider).not.toHaveBeenCalled();
    });

    test("rejects date ranges that providers do not implement", async () => {
        const res = makeResponse();

        await candlesHandler(makeRequest({ startDate: "2026-01-01" }), res);

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toBe("DATE_RANGE_NOT_SUPPORTED");
        expect(mockResolveConnection).not.toHaveBeenCalled();
    });

    test("maps inactive connections without exposing provider details", async () => {
        mockResolveConnection.mockRejectedValue(Object.assign(new Error("CONNECTION_NOT_ACTIVE"), {
            code: "CONNECTION_NOT_ACTIVE"
        }));
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(409);
        expect(res.body).toEqual({ success: false, error: "CONNECTION_NOT_ACTIVE" });
        expect(mockCreateProvider).not.toHaveBeenCalled();
    });

    test("rejects malformed provider bars and still cleans up", async () => {
        provider = makeProvider([{ time: "not-a-time", open: 1, high: 2, low: 1, close: 2 }]);
        mockCreateProvider.mockResolvedValue(provider);
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(502);
        expect(res.body.error).toBe("PROVIDER_INVALID_RESPONSE");
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("maps provider rate limits to 429 without leaking upstream messages", async () => {
        provider.fetchHistory.mockRejectedValue(Object.assign(new Error("upstream token=secret"), {
            code: "RATE_LIMITED"
        }));
        const res = makeResponse();

        await candlesHandler(makeRequest(), res);

        expect(res.statusCode).toBe(429);
        expect(res.body).toEqual({ success: false, error: "PROVIDER_RATE_LIMITED" });
        expect(JSON.stringify(res.body)).not.toContain("secret");
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("pins the requested settings revision when supplied", async () => {
        const res = makeResponse();

        await candlesHandler(makeRequest({ settingsVersion: "7" }), res);

        expect(mockResolveConnection).toHaveBeenCalledWith({
            accountId: "account-1",
            connectionId: "connection-1",
            purpose: "data",
            expectedSettingsVersion: 7
        });
    });
});
