"use strict";

const logger = require("@utils/logger");
const { createAccountingExecutionAdapter } = require("../adapters/accounting/execution/adapter");

const log = logger.createModuleLogger("ACCOUNTING_EXECUTION", { category: "execution" });
const adapter = createAccountingExecutionAdapter({
    logger: {
        info: (message, meta) => log.info(message, meta),
        warn: (message, meta) => log.warn(message, meta),
        error: (message, meta) => log.error(message, meta),
    },
});

module.exports = {
    start: adapter.start,
    stop: adapter.stop,
    handleFill: adapter.handleFill,
    drainPending: adapter.drainPending,
    ensurePaperAccount: adapter.ensurePaperAccount,
    postCashMovement: adapter.postCashMovement,
    getAccountSnapshot: adapter.getAccountSnapshot,
    getCashMovements: adapter.getCashMovements,
    getBacktestSnapshot: adapter.getBacktestSnapshot,
    ensureBacktestRun: adapter.ensureBacktestRun,
    updateBacktestPriceObservation: adapter.updateBacktestPriceObservation,
    evaluateOrderMargin: adapter.evaluateOrderMargin,
    updatePriceObservation: adapter.updatePriceObservation,
    updateFxRateObservation: adapter.updateFxRateObservation,
    getStats: adapter.getStats,
    requestInboxReplay: adapter.requestInboxReplay,
};
