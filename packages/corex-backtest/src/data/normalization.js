"use strict";

/**
 * Canonical backtesting data normalization.
 *
 * Provider rows become a strictly time-ordered, duplicate-free bar array, then
 * one typed-array BarSource chunk stream. Range selection is applied while
 * streaming so a points request never materialises more than the requested
 * tail, and a date request filters rows without changing their order.
 *
 * Physical retrieval (HTTP/SDK calls, filesystem access) stays in the engine;
 * this module works only on already-fetched rows.
 */

const { BacktestError } = require("../contracts/BacktestError");

const DEFAULT_BATCH_SIZE = 2048;

function dataError(code, message, details) {
    return new BacktestError(code, message, { retryable: false, details });
}

function abortIfNeeded(signal) {
    if (signal && signal.aborted) {
        throw dataError("CANCELLED", "Backtest cancelled during data access");
    }
}

function canonicalizeBarRows(rows) {
    if (!Array.isArray(rows)) {
        throw dataError("DATA_INVALID", "Provider returned a non-array history response");
    }
    const normalized = rows
        .map((row) => ({
            time: Number(row && row.time),
            open: Number(row && row.open),
            high: Number(row && row.high),
            low: Number(row && row.low),
            close: Number(row && row.close),
            volume: !row || row.volume == null || row.volume === "" ? null : Number(row.volume)
        }))
        .filter((bar) =>
            Number.isFinite(bar.time) && bar.time > 0 &&
            Number.isFinite(bar.open) && bar.open > 0 &&
            Number.isFinite(bar.high) && bar.high > 0 &&
            Number.isFinite(bar.low) && bar.low > 0 &&
            Number.isFinite(bar.close) && bar.close > 0 &&
            bar.high >= Math.max(bar.open, bar.close, bar.low) &&
            bar.low <= Math.min(bar.open, bar.close, bar.high) &&
            (bar.volume === null || (Number.isFinite(bar.volume) && bar.volume >= 0))
        )
        .sort((a, b) => a.time - b.time);

    // The package BarSource contract requires strictly increasing timestamps.
    // Historical fetches can legitimately return duplicate bucket edges, so
    // keep the first observation for a timestamp rather than failing late.
    const unique = [];
    let previousTime = -Infinity;
    for (const bar of normalized) {
        if (bar.time <= previousTime) continue;
        unique.push(bar);
        previousTime = bar.time;
    }
    if (!unique.length) {
        throw dataError("DATA_INVALID", "Provider returned no usable bars");
    }
    return unique;
}

function createBarSourceFromRows(bars, { batchSize = DEFAULT_BATCH_SIZE, signal } = {}) {
    const size = Math.max(1, Math.floor(Number(batchSize) || DEFAULT_BATCH_SIZE));
    return Object.freeze({
        async *chunks(context = {}) {
            const activeSignal = context.signal || signal;
            for (let offset = 0; offset < bars.length; offset += size) {
                abortIfNeeded(activeSignal);
                const slice = bars.slice(offset, offset + size);
                const chunk = {
                    time: new Float64Array(slice.length),
                    open: new Float64Array(slice.length),
                    high: new Float64Array(slice.length),
                    low: new Float64Array(slice.length),
                    close: new Float64Array(slice.length),
                    volume: new Float64Array(slice.length),
                    length: slice.length
                };
                for (let index = 0; index < slice.length; index += 1) {
                    const bar = slice[index];
                    chunk.time[index] = bar.time;
                    chunk.open[index] = bar.open;
                    chunk.high[index] = bar.high;
                    chunk.low[index] = bar.low;
                    chunk.close[index] = bar.close;
                    chunk.volume[index] = Number.isFinite(bar.volume) ? bar.volume : NaN;
                }
                yield Object.freeze(chunk);
            }
        },
        async close() { /* no upstream resources beyond the completed fetch */ }
    });
}

function timeOf(value) {
    const numeric = Number(value);
    return value !== "" && Number.isFinite(numeric) ? numeric : Date.parse(value);
}

function applyBarRange(bars, range) {
    if (!Array.isArray(bars)) throw new TypeError("applyBarRange expects an array of bars");
    if (!range) return bars;
    let selected;
    if (range.mode === "points") {
        selected = bars.slice(Math.max(0, bars.length - range.points));
    } else if (range.mode === "dates") {
        const start = Date.parse(range.start);
        const end = Date.parse(range.end);
        selected = bars.filter((bar) => {
            const time = timeOf(bar && bar.time);
            return Number.isFinite(time) && time >= start && time <= end;
        });
    } else {
        throw dataError("RANGE_MODE_INVALID", `Unsupported range mode "${range.mode}"`);
    }
    if (!selected.length) throw dataError("RANGE_EMPTY", "The requested range selected no bars");
    return selected;
}

function chunkKeys(chunk) {
    return Object.keys(chunk).filter((key) => key !== "length");
}

/**
 * Wrap a BarSource so the requested range is applied while streaming.
 * Date ranges filter rows; points mode keeps the last N rows.
 */
function barSourceWithRange(barSource, range) {
    if (!barSource || typeof barSource.chunks !== "function") {
        throw new TypeError("barSourceWithRange requires a BarSource-like object with chunks()");
    }
    if (!range) return barSource;
    if (range.mode !== "dates" && range.mode !== "points") {
        throw dataError("RANGE_MODE_INVALID", `Unsupported range mode "${range.mode}"`);
    }

    if (range.mode === "dates") {
        const start = Date.parse(range.start);
        const end = Date.parse(range.end);
        return {
            async *chunks() {
                let emitted = 0;
                for await (const chunk of barSource.chunks()) {
                    const keys = chunkKeys(chunk);
                    const indices = [];
                    for (let index = 0; index < chunk.length; index += 1) {
                        const time = chunk.time[index];
                        if (time >= start && time <= end) indices.push(index);
                    }
                    if (!indices.length) continue;
                    const out = {};
                    for (const key of keys) {
                        const source = chunk[key];
                        const target = new source.constructor(indices.length);
                        for (let position = 0; position < indices.length; position += 1) {
                            target[position] = source[indices[position]];
                        }
                        out[key] = target;
                    }
                    out.length = indices.length;
                    emitted += indices.length;
                    yield Object.freeze(out);
                }
                if (!emitted) throw dataError("RANGE_EMPTY", "The requested range selected no bars");
            },
            async close() {
                if (typeof barSource.close === "function") await barSource.close();
            },
            destroy() {
                if (typeof barSource.destroy === "function") return barSource.destroy();
                if (typeof barSource.close === "function") return barSource.close();
                return undefined;
            }
        };
    }

    const limit = range.points;
    return {
        async *chunks() {
            let keys = null;
            let ring = null;
            let write = 0;
            let total = 0;
            for await (const chunk of barSource.chunks()) {
                if (!chunk || !chunk.length) continue;
                if (!keys) {
                    keys = chunkKeys(chunk);
                    ring = {};
                    for (const key of keys) ring[key] = new chunk[key].constructor(limit);
                }
                for (let index = 0; index < chunk.length; index += 1) {
                    const slot = write % limit;
                    for (const key of keys) ring[key][slot] = chunk[key][index];
                    write += 1;
                    total = Math.min(total + 1, limit);
                }
            }
            if (!total) throw dataError("RANGE_EMPTY", "The requested range selected no bars");
            const start = write > limit ? write % limit : 0;
            const out = {};
            for (const key of keys) {
                const target = new ring[key].constructor(total);
                for (let position = 0; position < total; position += 1) {
                    target[position] = ring[key][(start + position) % limit];
                }
                out[key] = target;
            }
            out.length = total;
            yield Object.freeze(out);
        },
        async close() {
            if (typeof barSource.close === "function") await barSource.close();
        },
        destroy() {
            if (typeof barSource.destroy === "function") return barSource.destroy();
            if (typeof barSource.close === "function") return barSource.close();
            return undefined;
        }
    };
}

module.exports = {
    DEFAULT_BATCH_SIZE,
    canonicalizeBarRows,
    createBarSourceFromRows,
    applyBarRange,
    barSourceWithRange
};