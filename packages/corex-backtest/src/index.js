"use strict";

const { BacktestRunner } = require("./BacktestRunner");
const { SimulationRunner } = require("./SimulationRunner");
const { BarSource } = require("./BarSource");
const { ArrayBarSource } = require("./ArrayBarSource");
const { buildBacktestAnalytics } = require("./analytics");
const { BacktestContractError } = require("./errors");
const contracts = require("./contracts");

module.exports = {
    BacktestRunner,
    SimulationRunner,
    BarSource,
    ArrayBarSource,
    buildBacktestAnalytics,
    BacktestContractError,
    ...contracts,
};