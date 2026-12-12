"use strict";

jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
    info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()
}));

const strategyWorkerPool = require("../modules/strategyRuntime/workerPool");

describe("strategy worker pool dormancy (SEC-02, SEC-03)", () => {
    const saved = process.env.COREX_STRATEGY_WORKER_ENABLED;

    afterEach(() => {
        if (saved === undefined) delete process.env.COREX_STRATEGY_WORKER_ENABLED;
        else process.env.COREX_STRATEGY_WORKER_ENABLED = saved;
    });

    test("is disabled when the opt-in flag is absent and start() does not fork", async () => {
        delete process.env.COREX_STRATEGY_WORKER_ENABLED;

        expect(strategyWorkerPool.isEnabled()).toBe(false);
        await expect(strategyWorkerPool.start()).resolves.toBe(false);
        expect(strategyWorkerPool.proc).toBeNull();
    });

    test("recognizes only explicit truthy flag values", () => {
        process.env.COREX_STRATEGY_WORKER_ENABLED = "1";
        expect(strategyWorkerPool.isEnabled()).toBe(true);

        process.env.COREX_STRATEGY_WORKER_ENABLED = "0";
        expect(strategyWorkerPool.isEnabled()).toBe(false);

        process.env.COREX_STRATEGY_WORKER_ENABLED = "false";
        expect(strategyWorkerPool.isEnabled()).toBe(false);
    });
});
