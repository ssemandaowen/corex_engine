"use strict";

const api = require("corex-backtest");

describe("corex-backtest public API", () => {
    test("exports the explicit BT-1 contract surface", () => {
        for (const name of [
            "BacktestRunner",
            "BacktestContractError",
            "validateBacktestRunRequest",
            "validateBacktestPorts",
            "validateStrategyPort",
            "validateExecutionPort",
            "validateBar",
            "validateBars",
            "validateProgressEvent",
            "validateBacktestReport",
        ]) {
            expect(api[name]).toBeDefined();
        }
    });

    test("does not expose implementation internals or infrastructure adapters", () => {
        expect(api.SimulationRunner).toBeUndefined();
        expect(api.BacktestManager).toBeUndefined();
        expect(api.PostgresBacktestRepository).toBeUndefined();
        expect(api.BacktestDriver).toBeUndefined();
    });
});