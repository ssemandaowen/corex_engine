"use strict";

/**
 * Engine-side contract normalization for the BT-2 composition boundary.
 *
 * These helpers translate between the legacy CoreX backtest contracts and the
 * pure `packages/corex-backtest` contracts. They are intentionally pure: no
 * adapter, route, worker or database is wired here. S1 adds the tested
 * translation layer; S2+ compose it into the ports.
 */

const { Transform } = require("node:stream");
const { toScopedId, fromScopedId } = require("@core/services/userScope");
const {
    MARKET_CALENDARS,
    parseTimeframe,
    minutesPerBar,
    barsPerYearForTimeframe,
    barSourceWithRange
} = require("corex-backtest");

/**
 * Legacy API/upload contracts stay in the engine:
 *  - commission percentages are a UI unit and convert to package fractions;
 *  - CSV header aliases describe the legacy upload format;
 *  - scoped report ids belong to the storage boundary.
 *
 * Canonical annualisation and streaming range selection are package-owned and
 * re-exported here so engine call sites keep one import path.
 */

const HEADER_ALIASES = Object.freeze({
    time: Object.freeze(["time", "timestamp", "datetime", "date", "at"]),
    open: Object.freeze(["open", "o"]),
    high: Object.freeze(["high", "h"]),
    low: Object.freeze(["low", "l"]),
    close: Object.freeze(["close", "c", "price", "last"]),
    volume: Object.freeze(["volume", "vol", "v"])
});

const REQUIRED_COLUMNS = Object.freeze(["time", "open", "high", "low", "close"]);

function contractError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

/**
 * The legacy broker treats `commissionPct` as a percentage (it divides by 100
 * internally). The package spec requires a 0..1 fraction.
 */
function commissionRateFromPercent(value) {
    if (
        value === null ||
        value === undefined ||
        (typeof value === "string" && !value.trim())
    ) {
        throw contractError("CONTRACT_COMMISSION_INVALID", "Commission percent is required");
    }
    const percent = Number(value);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        throw contractError(
            "CONTRACT_COMMISSION_INVALID",
            "Commission percent must be a finite number between 0 and 100"
        );
    }
    return percent / 100;
}

function splitCsvLine(line) {
    const fields = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (char === '"' && quoted && line[index + 1] === '"') {
            value += '"';
            index += 1;
        } else if (char === '"') {
            quoted = !quoted;
        } else if (char === "," && !quoted) {
            fields.push(value);
            value = "";
        } else {
            value += char;
        }
    }
    if (quoted) throw contractError("CONTRACT_HEADER_INVALID", "Unclosed quote in CSV header");
    fields.push(value);
    return fields;
}

function canonicalColumn(name) {
    // Excel exports commonly prefix the first header with a UTF-8 BOM.
    const normalized = String(name || "").trim().replace(/^\uFEFF/, "").toLowerCase();
    for (const [column, aliases] of Object.entries(HEADER_ALIASES)) {
        if (aliases.includes(normalized)) return column;
    }
    return null;
}

/**
 * Rewrite a CSV header in place so the package BarSource can consume it.
 * Column order is preserved; data rows are untouched. Extra columns keep their
 * trimmed original names.
 */
function normalizeHeaderLine(line) {
    const raw = String(line || "").replace(/\r$/, "");
    if (!raw.trim()) throw contractError("CONTRACT_HEADER_INVALID", "CSV header is empty");

    const seen = new Set();
    const mapped = splitCsvLine(raw).map((field) => {
        const column = canonicalColumn(field);
        if (!column) return String(field).trim();
        if (seen.has(column)) {
            throw contractError("CONTRACT_HEADER_INVALID", `Duplicate CSV column "${column}"`);
        }
        seen.add(column);
        return column;
    });

    const missing = REQUIRED_COLUMNS.filter((column) => !seen.has(column));
    if (missing.length) {
        throw contractError(
            "CONTRACT_HEADER_INVALID",
            `CSV header is missing required column(s): ${missing.join(", ")}`
        );
    }
    return mapped.join(",");
}

/**
 * Streaming transform that normalizes only the first CSV line (the header) and
 * passes all remaining bytes through unchanged.
 */
function createHeaderNormalizingStream() {
    let buffered = Buffer.alloc(0);
    let headerDone = false;

    return new Transform({
        transform(chunk, _encoding, callback) {
            if (headerDone) {
                callback(null, chunk);
                return;
            }
            const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            buffered = Buffer.concat([buffered, piece]);
            const newline = buffered.indexOf(0x0a);
            if (newline === -1) {
                callback();
                return;
            }
            try {
                const line = buffered.subarray(0, newline).toString("utf8");
                const rest = buffered.subarray(newline + 1);
                buffered = Buffer.alloc(0);
                this.push(`${normalizeHeaderLine(line)}\n`);
                headerDone = true;
                callback(null, rest);
            } catch (error) {
                callback(error);
            }
        },
        flush(callback) {
            if (headerDone) {
                callback();
                return;
            }
            if (!buffered.length) {
                callback(contractError("CONTRACT_HEADER_INVALID", "CSV stream is empty"));
                return;
            }
            try {
                this.push(`${normalizeHeaderLine(buffered.toString("utf8"))}\n`);
                buffered = Buffer.alloc(0);
                headerDone = true;
                callback();
            } catch (error) {
                callback(error);
            }
        }
    });
}

/**
 * Adapt `LegacyDatasetAdapter` to the package dataset port contract.
 *
 * The package calls `ports.dataset.open(spec.data, { signal })` and expects a
 * BarSource. The authenticated user and (optional) acquisition-side range are
 * fixed at composition time because the package does not pass them through
 * this port. Points ranges are applied while streaming; date ranges filter
 * rows. Both reuse the same range implementation as the provider port.
 */
function createDatasetPort({ adapter, userId, range = null } = {}) {
    if (!adapter || typeof adapter.open !== "function") {
        throw new TypeError("A dataset adapter with open() is required");
    }
    const scopedUserId = String(userId || "").trim();
    if (!scopedUserId) {
        throw contractError("CONTRACT_USER_REQUIRED", "An authenticated userId is required to compose the dataset port");
    }

    return Object.freeze({
        async open(data, context = {}) {
            if (!data || data.kind !== "dataset" || !data.datasetRef) {
                throw contractError("CONTRACT_DATASET_REQUIRED", "Dataset port requires data.kind = dataset and a datasetRef");
            }
            const datasetId = String(data.datasetRef.id || "").trim();
            const digest = String(data.datasetRef.contentHash || "").trim().toLowerCase();
            if (!datasetId || !digest) {
                throw contractError(
                    "CONTRACT_DATASET_REQUIRED",
                    "Dataset reference must pin both id and contentHash"
                );
            }

            const opened = await adapter.open({
                userId: scopedUserId,
                datasetId,
                digest,
                signal: context.signal
            });
            let barSource = opened && opened.barSource ? opened.barSource : opened;
            if (!barSource || typeof barSource.chunks !== "function") {
                throw contractError("CONTRACT_DATASET_INVALID", "Dataset adapter did not return a BarSource");
            }
            if (range) {
                barSource = barSourceWithRange(barSource, range);
            }
            return barSource;
        }
    });
}

/**
 * Report ids are stored user-scoped (`userId::publicId`) because the legacy
 * manager embeds the user in `report.meta.id`. Keep that convention explicit
 * instead of relying on route-local helpers.
 */
function scopedReportId(userId, publicId) {
    const scoped = toScopedId(userId, publicId);
    if (!scoped) {
        throw contractError("CONTRACT_REPORT_ID_INVALID", "userId and public report id are required");
    }
    return scoped;
}

function publicReportId(userId, scopedId) {
    if (!String(userId || "").trim()) return null;
    const publicId = fromScopedId(userId, scopedId);
    return publicId || null;
}

module.exports = {
    MARKET_CALENDARS,
    REQUIRED_COLUMNS,
    commissionRateFromPercent,
    parseTimeframe,
    minutesPerBar,
    barsPerYearForTimeframe,
    normalizeHeaderLine,
    createHeaderNormalizingStream,
    createDatasetPort,
    scopedReportId,
    publicReportId
};