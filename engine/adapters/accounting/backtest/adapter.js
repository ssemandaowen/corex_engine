"use strict";

function createBacktestAccountingAdapter(options = {}) {
    const accounting = options.accounting;
    if (!accounting || typeof accounting.handleFill !== "function") {
        throw new TypeError("ACCOUNTING_BACKTEST_SERVICE_REQUIRED");
    }

    async function ensureRun({ userId, backtestRunId, initialCash, currency = "USD" } = {}) {
        if (typeof accounting.ensureBacktestRun !== "function") return null;
        return accounting.ensureBacktestRun({
            userId,
            backtestRunId,
            initialCash: String(initialCash),
            accountCurrency: currency,
            reportingCurrency: currency
        });
    }

    async function handleFill(fill) {
        const backtestRunId = String(fill?.backtestRunId || fill?.runId || "").trim();
        const userId = String(fill?.userId || "").trim();
        if (!backtestRunId || !userId) {
            return { accepted: false, status: "REJECTED", reasonCode: "ACCOUNTING_BACKTEST_SCOPE_REQUIRED" };
        }
        const executionId = String(fill?.executionId || fill?.fillId || "").trim();
        if (!executionId) {
            return { accepted: false, status: "REJECTED", reasonCode: "ACCOUNTING_EXECUTION_ID_REQUIRED" };
        }
        return accounting.handleFill({
            ...fill,
            userId,
            backtestRunId,
            mode: "BACKTEST",
            tradingAccountId: null,
            accountId: null,
            sourceConnectionId: fill.sourceConnectionId || null,
            sourceSettingsVersion: Number.isInteger(fill.sourceSettingsVersion) ? fill.sourceSettingsVersion : null,
        });
    }

    async function updateMark({ userId, backtestRunId, symbol, price, observedAt } = {}) {
        if (typeof accounting.updateBacktestPriceObservation !== "function") return null;
        return accounting.updateBacktestPriceObservation({
            userId,
            backtestRunId,
            symbol,
            price,
            observedAt,
            source: "BACKTEST",
            status: "FRESH"
        });
    }

    async function getSnapshot({ userId, backtestRunId } = {}) {
        if (!userId || !backtestRunId) throw new TypeError("ACCOUNTING_BACKTEST_SCOPE_REQUIRED");
        if (typeof accounting.getBacktestSnapshot === "function") {
            return accounting.getBacktestSnapshot({ userId, backtestRunId });
        }
        return null;
    }

    return Object.freeze({ ensureRun, handleFill, updateMark, getSnapshot });
}

module.exports = { createBacktestAccountingAdapter };
