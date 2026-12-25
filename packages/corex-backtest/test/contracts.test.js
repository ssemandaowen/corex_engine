"use strict";

const {
    BacktestContractError,
    validateBacktestRunRequest,
    validateBacktestPorts,
    validateStrategyPort,
    validateExecutionPort,
    validateBar,
    validateBars,
    validateProgressEvent,
    validateBacktestReport,
} = require("corex-backtest");

const validRequest = () => ({
    runId: "run-001",
    symbol: "EURUSD",
    timeframe: "1m",
    range: { mode: "points", points: 120 },
    initialCapital: 10000,
});

const validPorts = () => ({
    barSource: { loadBars: jest.fn(async () => []) },
    executionFactory: { create: jest.fn(async () => ({})) },
    clock: { now: jest.fn(() => 1700000000000) },
});

const validExecution = () => ({
    onBar: jest.fn(),
    execute: jest.fn(),
    getPerformanceMetrics: jest.fn(),
    getAccount: jest.fn(),
    destroy: jest.fn(),
});

describe("backtest contracts", () => {
    test("accepts a minimal run request without mutating it", () => {
        const request = Object.freeze(validRequest());
        expect(validateBacktestRunRequest(request)).toBe(request);
    });

    test("accepts date ranges without changing caller ordering", () => {
        const request = validRequest();
        request.range = { mode: "dates", startTime: 2000, endTime: 1000 };
        expect(validateBacktestRunRequest(request).range).toEqual({
            mode: "dates", startTime: 2000, endTime: 1000,
        });
    });

    test.each([
        [{ ...validRequest(), runId: " " }, "runId"],
        [{ ...validRequest(), symbol: "" }, "symbol"],
        [{ ...validRequest(), timeframe: null }, "timeframe"],
        [{ ...validRequest(), initialCapital: 0 }, "initialCapital"],
        [{ ...validRequest(), initialCapital: Infinity }, "initialCapital"],
        [{ ...validRequest(), range: { mode: "points", points: 0 } }, "range.points"],
        [{ ...validRequest(), range: { mode: "ticks", count: 10 } }, "range.mode"],
        [{ ...validRequest(), execution: { commissionPct: -1 } }, "execution.commissionPct"],
        [{ ...validRequest(), risk: { stopLossPct: NaN } }, "risk.stopLossPct"],
        [{ ...validRequest(), limits: { batchSize: 0 } }, "limits.batchSize"],
    ])("rejects invalid request field %s", (request, field) => {
        expect(() => validateBacktestRunRequest(request)).toThrow(expect.objectContaining({
            name: "BacktestContractError",
            code: "INVALID_RUN_REQUEST",
            field,
        }));
    });

    test("accepts coherent OHLCV bars and preserves the object", () => {
        const bar = Object.freeze({
            time: 1700000000000,
            open: 1.1,
            high: 1.12,
            low: 1.09,
            close: 1.11,
            volume: 10,
            symbol: "EURUSD",
        });
        expect(validateBar(bar)).toBe(bar);
        expect(validateBars([bar])).toEqual([bar]);
    });

    test.each([
        [{ time: 1, open: 1, high: 1, low: 1, close: Infinity, volume: 1 }, "bar.close"],
        [{ time: -1, open: 1, high: 1, low: 1, close: 1, volume: 1 }, "bar.time"],
        [{ time: 1, open: 1, high: 1, low: 1, close: 1, volume: -1 }, "bar.volume"],
        [{ time: 1, open: 1.1, high: 1.05, low: 1, close: 1.02, volume: 1 }, "bar"],
    ])("rejects invalid bar field %s", (bar, field) => {
        expect(() => validateBar(bar)).toThrow(expect.objectContaining({
            name: "BacktestContractError",
            code: "INVALID_BAR",
            field,
        }));
    });

    test("rejects empty bar collections", () => {
        expect(() => validateBars([])).toThrow(expect.objectContaining({
            code: "INVALID_BARS",
            field: "bars",
        }));
    });

    test("validates injected infrastructure ports without importing their implementations", () => {
        const ports = validPorts();
        ports.progress = { publish: jest.fn() };
        expect(validateBacktestPorts(ports)).toBe(ports);
        expect(() => validateBacktestPorts({ barSource: {}, executionFactory: {}, clock: {} }))
            .toThrow(expect.objectContaining({ code: "INVALID_BACKTEST_PORTS" }));
    });

    test("validates the strategy and execution boundaries", () => {
        const strategy = { onBar: jest.fn() };
        expect(validateStrategyPort(strategy)).toBe(strategy);
        expect(() => validateStrategyPort({ onBar: true }))
            .toThrow(expect.objectContaining({ code: "INVALID_STRATEGY_PORT" }));

        const execution = validExecution();
        expect(validateExecutionPort(execution)).toBe(execution);
        expect(() => validateExecutionPort({ onBar() {} }))
            .toThrow(expect.objectContaining({ code: "INVALID_EXECUTION_PORT" }));
    });

    test("validates progress events and the compatibility report envelope", () => {
        const event = {
            runId: "run-001", stage: "SIMULATING", message: "Running",
            progress: 50, timestamp: 1700000000000,
        };
        expect(validateProgressEvent(event)).toBe(event);
        expect(() => validateProgressEvent({ ...event, progress: 101 }))
            .toThrow(expect.objectContaining({ code: "INVALID_PROGRESS_EVENT" }));

        const report = { meta: { id: "run-001" }, performance: {}, trades: [], extra: true };
        expect(validateBacktestReport(report)).toBe(report);
        expect(() => validateBacktestReport({ meta: { id: "run-001" }, trades: [] }))
            .toThrow(expect.objectContaining({ code: "INVALID_BACKTEST_REPORT" }));
    });

    test("uses a typed contract error with stable code and field", () => {
        const error = new BacktestContractError("EXAMPLE", "Example failure", "field");
        expect(error).toMatchObject({
            name: "BacktestContractError",
            code: "EXAMPLE",
            field: "field",
        });
    });
});