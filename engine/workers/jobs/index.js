"use strict";

const backtestRun = require("./backtestRun");
const socketxCommand = require("./socketxCommand");

const handlers = Object.freeze({
    [backtestRun.type]: backtestRun.run,
    [socketxCommand.type]: socketxCommand.run
});

module.exports = { handlers };
