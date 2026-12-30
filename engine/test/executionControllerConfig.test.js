"use strict";

const mockGetSystemSettingsForUser = jest.fn();

jest.mock("@core/services/pgStore", () => ({
    getSystemSettingsForUser: mockGetSystemSettingsForUser
}));
jest.mock("@core/services/runtimeService", () => ({}));
jest.mock("@core/core/loader/StrategyLoader", () => ({}));
jest.mock("@utils/stateController", () => ({}));
jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })
}));
jest.mock("@core/services/postgres", () => ({
    getPool: jest.fn(() => ({})),
    query: jest.fn(),
    hasDbConfig: jest.fn(() => true)
}));
jest.mock("../../packages/corex-gateway/src/account/TradingAccountRepository", () => ({
    TradingAccountRepository: jest.fn()
}));
jest.mock("@core/services/tradeHistoryService", () => ({}));
jest.mock("@core/services/accountingExecutionService", () => ({}));
jest.mock("@core/core/engine", () => ({}));
jest.mock("@core/core/runtime/RuntimeRegistry", () => ({}));
jest.mock("@core/services/jobWorkerSupervisor", () => ({}));
jest.mock("@core/services/userScope", () => ({
    toScopedId: (_userId, id) => id,
    fromScopedId: (_userId, id) => id
}));

const router = require("../routes/executionController");
const configHandler = router.stack.find(
    (layer) => layer.route && layer.route.path === "/config" && layer.route.methods.get
).route.stack[0].handle;

function makeResponse() {
    const result = { status: 200, body: null };
    const res = {
        status(code) {
            result.status = code;
            return this;
        },
        json(body) {
            result.body = body;
            return this;
        }
    };
    return { res, result };
}

describe("GET /api/run/config execution capabilities", () => {
    beforeEach(() => jest.clearAllMocks());

    test("never advertises persisted LIVE mode as available", async () => {
        mockGetSystemSettingsForUser.mockResolvedValue({
            payload: {
                run: {
                    allowedModes: ["PAPER", "LIVE"],
                    defaultMode: "LIVE",
                    timeframes: ["1m", "5m"],
                    defaultTimeframe: "5m"
                }
            }
        });
        const req = { user: { sub: "user-1" } };
        const { res, result } = makeResponse();

        await configHandler(req, res);

        expect(result.status).toBe(200);
        expect(result.body.payload).toMatchObject({
            modes: ["PAPER"],
            defaultMode: "PAPER",
            disabledModes: [{ mode: "LIVE", reasonCode: "LIVE_EXECUTION_DISABLED" }],
            timeframes: ["1m", "5m"],
            defaultTimeframe: "5m"
        });
    });
});
