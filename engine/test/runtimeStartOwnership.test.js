"use strict";

let mockAccount = null;

jest.mock("@core/services/runtimeService", () => ({
    startStrategy: jest.fn(),
    stopStrategy: jest.fn(),
    restartStrategy: jest.fn()
}));
jest.mock("@core/core/loader/StrategyLoader", () => ({
    isStartInFlight: jest.fn(() => false)
}));
jest.mock("@utils/stateController", () => ({ getStatus: jest.fn(() => null) }));
jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
    info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()
}));
jest.mock("@core/services/pgStore", () => ({}));
jest.mock("@core/services/postgres", () => ({
    hasDbConfig: jest.fn(() => true),
    getPool: jest.fn(() => ({}))
}));
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn().mockImplementation(() => ({
        getByAccountId: jest.fn(async () => mockAccount),
        getDefaultForUser: jest.fn(async () => mockAccount)
    }))
}));
jest.mock("@core/services/tradeHistoryService", () => ({}));
jest.mock("@core/services/accountingExecutionService", () => ({
    getAccountSnapshot: jest.fn(async () => ({ equity: "100000" }))
}));
jest.mock("@core/core/engine", () => ({ getFeedMetrics: jest.fn(() => ({})) }));
jest.mock("@core/core/runtime/RuntimeRegistry", () => ({
    all: jest.fn(() => []),
    get: jest.fn(() => null)
}));
jest.mock("@core/services/jobWorkerSupervisor", () => ({}));

const express = require("express");
const runtimeService = require("@core/services/runtimeService");
const router = require("../routes/executionController");

describe("POST /start/:id ownership", () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        const app = express();
        app.use(express.json());
        app.use((req, res, next) => {
            req.user = { sub: "user-b" };
            next();
        });
        app.use(router);
        server = app.listen(0);
        await new Promise((resolve) => server.once("listening", resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        runtimeService.startStrategy.mockReset();
        runtimeService.startStrategy.mockResolvedValue({
            ok: true,
            runtimeId: "user-b::Alpha::EURUSD::PAPER::ACCOUNT::paper-b",
            mode: "PAPER",
            symbol: "EURUSD",
            params: { quantity: 1 }
        });
    });

    test("rejects another user's account and derives strategy/user identity from the authenticated session", async () => {
        mockAccount = {
            accountId: "paper-a",
            userId: "user-a",
            status: "active",
            type: "paper"
        };

        const rejected = await fetch(`${baseUrl}/start/Alpha`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                accountId: "paper-a",
                mode: "PAPER",
                symbol: "EURUSD",
                params: { quantity: 1 },
                userId: "user-a"
            })
        });
        const rejectedBody = await rejected.json();

        expect(rejected.status).toBe(400);
        expect(rejectedBody.error).toBe("PAPER_ACCOUNT_REQUIRED");
        expect(runtimeService.startStrategy).not.toHaveBeenCalled();

        mockAccount = {
            accountId: "paper-b",
            userId: "user-b",
            status: "active",
            type: "paper"
        };

        const accepted = await fetch(`${baseUrl}/start/Alpha`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                accountId: "paper-b",
                mode: "PAPER",
                symbol: "EURUSD",
                params: { quantity: 1 },
                dataConnectionId: "data-connection-b",
                userId: "user-a"
            })
        });
        const acceptedBody = await accepted.json();

        expect(accepted.status).toBe(200);
        expect(acceptedBody.payload.accountId).toBe("paper-b");
        expect(runtimeService.startStrategy).toHaveBeenCalledWith("user-b::Alpha", expect.objectContaining({
            userId: "user-b",
            accountId: "paper-b",
            dataConnectionId: "data-connection-b",
            params: { quantity: 1 }
        }));
    });

    test("rejects LIVE before attempting account valuation or runtime startup", async () => {
        const response = await fetch(`${baseUrl}/start/Alpha`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ mode: "LIVE", symbol: "EURUSD" })
        });
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error).toBe("LIVE_EXECUTION_NOT_READY");
        expect(runtimeService.startStrategy).not.toHaveBeenCalled();
    });
});
