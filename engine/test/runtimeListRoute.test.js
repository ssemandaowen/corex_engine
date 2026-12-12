"use strict";

jest.mock("@core/core/engine", () => ({ getFeedMetrics: jest.fn() }));
jest.mock("@core/core/loader/StrategyLoader", () => ({}));
jest.mock("@core/services/runtimeService", () => ({}));
jest.mock("@utils/stateController", () => ({ getStatus: jest.fn(() => null) }));
jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn()
}));
jest.mock("@core/services/pgStore", () => ({}));
jest.mock("@core/services/postgres", () => ({ hasDbConfig: () => false, getPool: () => null }));
jest.mock("@core/services/tradeHistoryService", () => ({}));
jest.mock("@core/services/jobWorkerSupervisor", () => ({}));
jest.mock("@core/core/runtime/RuntimeRegistry", () => ({ all: jest.fn() }));

const express = require("express");
const engine = require("@core/core/engine");
const router = require("../routes/executionController");
const RuntimeRegistry = require("@core/core/runtime/RuntimeRegistry");

describe("GET /runtimes", () => {
    let server;
    let baseUrl;

    beforeAll(async () => {
        const app = express();
        app.use((req, res, next) => {
            req.user = { sub: "user-a" };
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

    test("returns only the authenticated user's runtimes and their delivery counters", async () => {
        RuntimeRegistry.all.mockReturnValue([
            {
                runtimeId: "user-a::Alpha::EURUSD::PAPER::ACCOUNT::paper-a",
                strategyName: "user-a::Alpha",
                userId: "user-a",
                accountId: "paper-a",
                symbol: "EURUSD",
                mode: "PAPER",
                actualState: "ACTIVE",
                startedAt: Date.now() - 60_000,
            },
            {
                runtimeId: "user-b::Secret::BTCUSD::PAPER::ACCOUNT::paper-b",
                strategyName: "user-b::Secret",
                userId: "user-b",
                accountId: "paper-b",
                symbol: "BTCUSD",
                mode: "PAPER",
                actualState: "ACTIVE",
                startedAt: Date.now() - 30_000,
            },
        ]);
        engine.getFeedMetrics.mockReturnValue({
            delivery: {
                runtimes: [{
                    runtimeId: "user-a::Alpha::EURUSD::PAPER::ACCOUNT::paper-a",
                    receivedTicks: 8,
                    processedTicks: 7,
                    failedTicks: 1,
                    lastTickAt: 1_795_700_000_000,
                }],
            },
        });

        const response = await fetch(`${baseUrl}/runtimes`);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.payload).toHaveLength(1);
        expect(body.payload[0]).toMatchObject({
            strategyId: "Alpha",
            accountId: "paper-a",
            symbol: "EURUSD",
            mode: "PAPER",
            state: "ACTIVE",
            dataDelivery: { receivedTicks: 8, processedTicks: 7, failedTicks: 1 },
        });
        expect(JSON.stringify(body)).not.toContain("Secret");
        expect(JSON.stringify(body)).not.toContain("user-b");
    });
});
