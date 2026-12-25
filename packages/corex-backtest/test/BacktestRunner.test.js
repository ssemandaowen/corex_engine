"use strict";

const { BacktestRunner } = require("corex-backtest");

const ports = () => ({
    barSource: { loadBars: jest.fn(async () => []) },
    executionFactory: { create: jest.fn(async () => ({})) },
    clock: { now: jest.fn(() => 1700000000000) },
});

const input = () => ({
    request: {
        runId: "run-001",
        symbol: "EURUSD",
        timeframe: "1m",
        range: { mode: "points", points: 120 },
        initialCapital: 10000,
    },
    strategy: { onBar: jest.fn() },
});

describe("BacktestRunner contract", () => {
    test("requires the injected ports at construction", () => {
        expect(() => new BacktestRunner({})).toThrow(expect.objectContaining({
            code: "INVALID_BACKTEST_PORTS",
        }));
        expect(new BacktestRunner(ports())).toBeInstanceOf(BacktestRunner);
    });

    test("validates run input before reporting that BT-2 is not implemented", async () => {
        const runner = new BacktestRunner(ports());
        await expect(runner.run(input())).rejects.toMatchObject({
            name: "BacktestContractError",
            code: "BACKTEST_RUNNER_NOT_IMPLEMENTED",
        });
    });

    test("rejects invalid run input before the abstract-method error", async () => {
        const runner = new BacktestRunner(ports());
        const invalid = input();
        invalid.request.initialCapital = 0;
        await expect(runner.run(invalid)).rejects.toMatchObject({
            code: "INVALID_RUN_REQUEST",
            field: "initialCapital",
        });
    });

    test("rejects non-object run input with a typed contract error", async () => {
        const runner = new BacktestRunner(ports());
        await expect(runner.run(null)).rejects.toMatchObject({
            code: "INVALID_RUN_INPUT",
            field: "input",
        });
    });

    test("rejects malformed cancellation signals", async () => {
        const runner = new BacktestRunner(ports());
        await expect(runner.run({ ...input(), signal: { aborted: false } }))
            .rejects.toMatchObject({ code: "INVALID_ABORT_SIGNAL" });
    });
});