"use strict";

async function recoverAccountingState({ repository, accounting, userId, tradingAccountId, mode = "PAPER", backtestRunId = null } = {}) {
    if (!repository || !accounting) throw new TypeError("ACCOUNTING_RECOVERY_DEPENDENCIES_REQUIRED");
    const normalizedMode = String(mode).toUpperCase();
    if (normalizedMode === "BACKTEST") {
        if (!backtestRunId) throw new TypeError("ACCOUNTING_BACKTEST_RUN_REQUIRED");
        if (typeof repository.rebuildBacktestProjection === "function") {
            return repository.rebuildBacktestProjection({ userId, backtestRunId });
        }
        throw new TypeError("ACCOUNTING_BACKTEST_PROJECTION_REBUILD_UNAVAILABLE");
    }
    if (!userId || !tradingAccountId) throw new TypeError("ACCOUNTING_RECOVERY_SCOPE_REQUIRED");
    if (!["PAPER", "LIVE"].includes(normalizedMode)) throw new TypeError("ACCOUNTING_RECOVERY_MODE_INVALID");

    const snapshot = await accounting.getAccountSnapshot({ userId, tradingAccountId, mode: normalizedMode });
    if (!snapshot) throw new TypeError("ACCOUNTING_RECOVERY_BOOK_NOT_FOUND");

    if (typeof accounting.drainPending === "function") {
        await accounting.drainPending(50);
    }
    return Object.freeze({ recovered: true, mode: normalizedMode, snapshot });
}

async function recoverModeCutover({ repository, accounting, userId, fromAccountId, toAccountId, fromMode, toMode } = {}) {
    if (!repository || !accounting || !userId || !fromAccountId || !toAccountId) throw new TypeError("ACCOUNTING_CUTOVER_SCOPE_REQUIRED");
    if (String(fromMode).toUpperCase() === String(toMode).toUpperCase()) {
        throw new TypeError("ACCOUNTING_CUTOVER_MODE_UNCHANGED");
    }
    const before = await accounting.getAccountSnapshot({ userId, tradingAccountId: fromAccountId, mode: String(fromMode).toUpperCase() });
    const after = await accounting.getAccountSnapshot({ userId, tradingAccountId: toAccountId, mode: String(toMode).toUpperCase() });
    return Object.freeze({
        allowed: true,
        isolated: before?.bookId !== after?.bookId,
        from: Object.freeze({ accountId: fromAccountId, mode: String(fromMode).toUpperCase(), bookId: before?.bookId || null }),
        to: Object.freeze({ accountId: toAccountId, mode: String(toMode).toUpperCase(), bookId: after?.bookId || null }),
    });
}

module.exports = { recoverAccountingState, recoverModeCutover };