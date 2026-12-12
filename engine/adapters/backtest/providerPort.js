"use strict";

/**
 * Engine provider port for the package backtest runner.
 *
 * The package owns the provider contract (`provider.open()` returning a
 * streaming BarSource) and canonical row normalization. This adapter owns the
 * only production acquisition path: the worker's pinned provider adapter,
 * guarded history fetch and physical retrieval.
 *
 * A provider source must be supplied explicitly by the worker. There is no
 * process-wide factory fallback on the authoritative backtesting path, and
 * credentials never enter the package spec.
 */

const { fetchGuardedHistory, MAX_BARS_LIMIT } = require("@data");
const {
    canonicalizeBarRows,
    createBarSourceFromRows,
    applyBarRange
} = require("corex-backtest");

const DEFAULT_BATCH_SIZE = 2048;

function providerError(code, message, details) {
    const error = new Error(message);
    error.code = code;
    if (details) error.details = details;
    return error;
}

function abortIfNeeded(signal) {
    if (signal && signal.aborted) {
        throw providerError("CANCELLED", "Backtest cancelled during data acquisition");
    }
}

/**
 * @param {object} [options]
 * @param {object} options.fetchHistory - pinned provider adapter (required)
 * @param {(event: object) => void} [options.onProgress] - acquisition sub-progress
 * @param {number} [options.batchSize]
 */
function createEngineProviderPort({ fetchHistory, onProgress = null, batchSize = DEFAULT_BATCH_SIZE } = {}) {
    if (!fetchHistory || typeof fetchHistory.fetchHistory !== "function") {
        throw new TypeError("A pinned provider source with fetchHistory() is required");
    }

    return Object.freeze({
        async open(descriptor, context = {}) {
            const market = context.market || {};
            const symbol = String(market.symbol || descriptor?.options?.symbol || "").trim();
            const interval = String(market.timeframe || descriptor?.options?.interval || "").trim().toLowerCase();
            if (!symbol) throw providerError("DATA_INVALID", "A canonical provider symbol is required");
            if (!interval) throw providerError("DATA_INVALID", "A provider timeframe is required");

            // Package specs carry date ranges as `{ start, end }`; the shared
            // slicer expects an explicit mode. Normalize here instead of
            // duplicating range logic.
            const declared = context.range || null;
            const range = declared && !declared.mode && declared.start && declared.end
                ? { mode: "dates", start: declared.start, end: declared.end }
                : declared;
            const requested = range && range.mode === "points"
                ? Number(range.points)
                : Number(descriptor?.options?.outputsize || MAX_BARS_LIMIT);
            const outputsize = Math.min(
                MAX_BARS_LIMIT,
                Math.max(1, Number.isFinite(requested) ? requested : MAX_BARS_LIMIT)
            );

            abortIfNeeded(context.signal);
            const rows = await fetchGuardedHistory(fetchHistory, {
                symbol,
                interval,
                outputsize,
                signal: context.signal || undefined,
                onProgress: typeof onProgress === "function" ? onProgress : null
            });
            abortIfNeeded(context.signal);

            const bars = canonicalizeBarRows(rows);
            const selected = range ? applyBarRange(bars, range) : bars;
            return createBarSourceFromRows(selected, {
                batchSize,
                signal: context.signal
            });
        }
    });
}

module.exports = {
    createEngineProviderPort,
    createArrayBarSource: createBarSourceFromRows,
    normalizeBars: canonicalizeBarRows
};