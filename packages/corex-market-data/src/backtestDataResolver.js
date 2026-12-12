"use strict";

/**
 * backtestDataResolver.js
 *
 * Guarded fetcher for market data providers.
 * Enforces a hard cap of 5,000 points per request to ensure system stability
 * and respect API provider limits.
 *
 * Moved from engine/core/backtestDataResolver.js to
 * packages/corex-market-data/src/backtestDataResolver.js.
 *
 * Error unification (decision #5): all thrown errors are now DataProviderError
 * instances with typed codes. The generic Error("LIMIT_EXCEEDED") is retired
 * in favor of DataProviderError("MAX_CANDLES_EXCEEDED").
 */

const logger = require("@utils/logger").createModuleLogger("BACKTEST_DATA_RESOLVER", {
    category: "backtest",
    ui: true,
    uiLevels: ["info", "warn", "error"]
});
const { DataProviderError } = require("./DataProviderContract");

const MAX_BARS_LIMIT = 5000;

const isValidBar = (bar) => {
    if (!bar || typeof bar !== "object") return false;
    const time = Number(bar.time);
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    const volume = bar.volume == null || bar.volume === "" ? null : Number(bar.volume);
    return (
        Number.isFinite(time) && time > 0 &&
        [open, high, low, close].every(Number.isFinite) &&
        open > 0 && high > 0 && low > 0 && close > 0 &&
        high >= Math.max(open, close, low) && low <= Math.min(open, close, high) &&
        (volume === null || (Number.isFinite(volume) && volume >= 0))
    );
};

const normalizeBar = (bar) => ({
    time: Number(bar.time),
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
    volume: bar.volume == null || bar.volume === "" ? null : Number(bar.volume),
    ...(bar.symbol && { symbol: bar.symbol }),
    ...(bar.exchange && { exchange: bar.exchange }),
});

async function fetchGuardedHistory(broker, options = {}) {
    const {
        symbol = "",
        interval = "1m",
        outputsize = 5000,
        onProgress = null,
        signal = null
    } = options;

    const emit = (stage, message, pct = null, meta = {}) => {
        if (!onProgress || typeof onProgress !== "function") return;
        try {
            onProgress({
                stage,
                message,
                pct: pct !== null ? Math.max(0, Math.min(100, pct)) : null,
                ...meta
            });
        } catch (err) {
            logger.warn(`Progress callback error: ${err.message}`);
        }
    };

    if (!broker || typeof broker.fetchHistory !== "function") {
        throw new DataProviderError("PROVIDER_UNAVAILABLE", {
            provider: "unknown",
            message: "broker module must have fetchHistory method"
        });
    }

    const normalizedSymbol = String(symbol || "").trim().toUpperCase();
    const normalizedInterval = String(interval || "").trim().toLowerCase();
    const requestedSize = Number(outputsize);
    if (!Number.isSafeInteger(requestedSize) || requestedSize < 1) {
        throw new DataProviderError("DATA_INVALID", {
            provider: broker?.constructor?.name || "unknown",
            symbol: normalizedSymbol,
            message: "outputsize must be a positive integer"
        });
    }

    if (requestedSize > MAX_BARS_LIMIT) {
        const errMsg = `Maximum ${MAX_BARS_LIMIT} bars allowed for API fetch. Please reduce range or use CSV upload.`;
        emit("ERROR", errMsg, 100);
        throw new DataProviderError("MAX_CANDLES_EXCEEDED", {
            provider: broker?.constructor?.name || "unknown",
            symbol: normalizedSymbol,
            message: errMsg
        });
    }

    if (!normalizedSymbol) {
        throw new DataProviderError("SYMBOL_NOT_FOUND", {
            provider: "unknown",
            message: "No symbol specified for historical fetch"
        });
    }

    if (!normalizedInterval) {
        throw new DataProviderError("INVALID_INTERVAL", {
            provider: "unknown",
            message: "No interval specified for historical fetch"
        });
    }

    logger.info(`Guarded fetch: ${normalizedSymbol} @ ${normalizedInterval} (${requestedSize} bars)`);
    emit("FETCH_START", `Fetching ${requestedSize} bars...`, 20);

    try {
        const bars = await broker.fetchHistory({
            symbol: normalizedSymbol,
            interval: normalizedInterval,
            outputsize: requestedSize,
            signal: signal || undefined
        });

        if (!Array.isArray(bars)) {
            throw new DataProviderError("PROVIDER_UNAVAILABLE", {
                provider: broker?.constructor?.name || "unknown",
                symbol: normalizedSymbol,
                message: "broker returned non-array response"
            });
        }

        const validated = bars.filter(isValidBar).map(normalizeBar);
        logger.info(`Guarded fetch successful: ${validated.length} bars received`);
        emit("FETCH_COMPLETE", `Fetched ${validated.length} bars`, 100);

        return validated;
    } catch (err) {
        if (signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR") throw err;
        if (err instanceof DataProviderError) throw err;
        logger.error(`Guarded fetch failed: ${err.message}`);
        emit("ERROR", `API fetch failed: ${err.message}`, 100);
        throw new DataProviderError("PROVIDER_UNAVAILABLE", {
            provider: broker?.constructor?.name || "unknown",
            symbol: normalizedSymbol,
            message: err.message,
            cause: err
        });
    }
}

module.exports = {
    fetchGuardedHistory,
    MAX_BARS_LIMIT
};
