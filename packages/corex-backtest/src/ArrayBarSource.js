"use strict";

const { BarSource } = require("./BarSource");
const { BacktestContractError } = require("./errors");

/**
 * In-memory reference BarSource for caller-owned normalized OHLCV arrays.
 * It performs stable ordering and range selection only; it performs no I/O.
 */
class ArrayBarSource extends BarSource {
    constructor(bars) {
        super();
        if (!Array.isArray(bars)) {
            throw new BacktestContractError("INVALID_BARS", "ArrayBarSource expects an array of bars.", "bars");
        }
        this._bars = bars.map((bar) => bar && typeof bar === "object" ? { ...bar } : bar);
    }

    async loadBars({ range, signal } = {}) {
        if (signal?.aborted) {
            throw new BacktestContractError("JOB_CANCELLED", "Bar loading cancelled.", "signal");
        }
        if (!range || typeof range !== "object") {
            throw new BacktestContractError("INVALID_RUN_REQUEST", "A valid range is required.", "range");
        }

        const ordered = this._bars
            .map((bar, index) => ({ bar, index }))
            .sort((left, right) => {
                const delta = Number(left.bar?.time) - Number(right.bar?.time);
                return Number.isNaN(delta) || delta === 0 ? left.index - right.index : delta;
            })
            .map(({ bar }) => bar);

        let selected;
        if (range.mode === "points") {
            if (!Number.isInteger(range.points) || range.points <= 0) {
                throw new BacktestContractError("INVALID_RUN_REQUEST", "range.points must be a positive integer.", "range.points");
            }
            selected = ordered.slice(-range.points);
        } else if (range.mode === "dates") {
            if (!Number.isFinite(range.startTime) || !Number.isFinite(range.endTime)) {
                throw new BacktestContractError("INVALID_RUN_REQUEST", "Date range bounds must be finite timestamps.", "range");
            }
            const start = Math.min(range.startTime, range.endTime);
            const end = Math.max(range.startTime, range.endTime);
            selected = ordered.filter((bar) => bar && bar.time >= start && bar.time <= end);
        } else {
            throw new BacktestContractError("INVALID_RUN_REQUEST", "range.mode must be 'points' or 'dates'.", "range.mode");
        }

        if (signal?.aborted) {
            throw new BacktestContractError("JOB_CANCELLED", "Bar loading cancelled.", "signal");
        }
        return selected.map((bar) => bar && typeof bar === "object" ? { ...bar } : bar);
    }
}

module.exports = { ArrayBarSource };
