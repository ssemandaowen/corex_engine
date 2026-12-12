"use strict";

/**
 * Backtesting-domain market calendar catalogue and annualisation.
 *
 * The catalogue is explicit: there is no default calendar. Callers either pass
 * a supported calendar or provide an asset-class resolver so the package can
 * infer crypto / FX / equity. Metals, indices and unknown instruments fail
 * closed rather than silently inheriting an unrelated trading convention.
 *
 * Weekly bars stay parseable by `parseTimeframe()` but are not accepted for v1
 * backtest jobs, matching the approved D1 contract.
 */

const { BacktestError } = require("../contracts/BacktestError");

const MARKET_CALENDAR_VERSION = 1;

const MARKET_CALENDARS = Object.freeze({
    "crypto-24x7": Object.freeze({
        id: "crypto-24x7",
        tradingDaysPerYear: 365,
        minutesPerTradingDay: 24 * 60,
        tradingDaysPerWeek: 7
    }),
    "fx-24x5": Object.freeze({
        id: "fx-24x5",
        tradingDaysPerYear: 252,
        minutesPerTradingDay: 24 * 60,
        tradingDaysPerWeek: 5
    }),
    "equity-us-regular": Object.freeze({
        id: "equity-us-regular",
        tradingDaysPerYear: 252,
        minutesPerTradingDay: 390,
        tradingDaysPerWeek: 5
    })
});

const JOB_TIMEFRAMES = Object.freeze(["1m", "5m", "15m", "1h", "4h", "1d"]);

const CALENDAR_BY_ASSET_CLASS = Object.freeze({
    crypto: "crypto-24x7",
    fx: "fx-24x5",
    equity: "equity-us-regular"
});

function calendarError(code, message) {
    return new BacktestError(code, message, { retryable: false });
}

function parseTimeframe(timeframe) {
    const raw = String(timeframe || "").trim();
    // Only lowercase m/h/d/w are supported. `M` (month) is intentionally not
    // accepted because legacy intervals are lowercased elsewhere and would
    // otherwise be misread as minutes.
    const match = /^([1-9]\d*)([mhdw])$/.exec(raw);
    if (!match) {
        throw calendarError(
            "CONTRACT_TIMEFRAME_INVALID",
            `Unsupported timeframe "${raw}"; expected a positive integer followed by m, h, d or w`
        );
    }
    return { value: Number(match[1]), unit: match[2] };
}

function minutesPerBar(timeframe) {
    const { value, unit } = parseTimeframe(timeframe);
    if (unit === "m") return value;
    if (unit === "h") return value * 60;
    if (unit === "d") return value * 24 * 60;
    return value * 7 * 24 * 60;
}

/**
 * Resolve `barsPerYear` for an explicit timeframe and calendar. Fails closed
 * when the calendar is missing or the timeframe cannot fit the session.
 */
function barsPerYearForTimeframe(timeframe, calendarId) {
    const calendarKey = String(calendarId || "").trim().toLowerCase();
    const calendar = MARKET_CALENDARS[calendarKey];
    if (!calendar) {
        throw calendarError(
            "CONTRACT_CALENDAR_REQUIRED",
            `An explicit market calendar is required; supported: ${Object.keys(MARKET_CALENDARS).join(", ")}`
        );
    }

    const { value, unit } = parseTimeframe(timeframe);
    let bars;
    if (unit === "d") {
        bars = calendar.tradingDaysPerYear;
    } else if (unit === "w") {
        bars = Math.floor(calendar.tradingDaysPerYear / calendar.tradingDaysPerWeek);
    } else {
        const barMinutes = unit === "h" ? value * 60 : value;
        if (barMinutes > calendar.minutesPerTradingDay) {
            throw calendarError(
                "CONTRACT_TIMEFRAME_INVALID",
                `Timeframe "${timeframe}" is longer than the ${calendar.id} trading session`
            );
        }
        const barsPerDay = calendar.minutesPerTradingDay / barMinutes;
        bars = Math.floor(calendar.tradingDaysPerYear * barsPerDay);
    }

    if (!Number.isSafeInteger(bars) || bars < 1) {
        throw calendarError(
            "CONTRACT_TIMEFRAME_INVALID",
            `Timeframe "${timeframe}" does not yield a positive barsPerYear for ${calendar.id}`
        );
    }
    return bars;
}

function inferAssetClass(symbol, { assetClass, resolveAssetClass } = {}) {
    if (assetClass) return String(assetClass).trim().toLowerCase() || null;
    if (typeof resolveAssetClass !== "function") return null;
    try {
        const resolved = resolveAssetClass(String(symbol || ""));
        const value = typeof resolved === "string" ? resolved : resolved?.assetClass;
        return String(value || "").trim().toLowerCase() || null;
    } catch {
        return null;
    }
}

function deepFreeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const child of Object.values(value)) deepFreeze(child);
    }
    return value;
}

/**
 * Resolve the market calendar for a job.
 *
 * - An explicit `requestedCalendar` always wins and must be in the catalogue.
 * - Otherwise only crypto, FX and equity may be inferred from the instrument
 *   asset class. Gold, indices and unknown symbols require an explicit
 *   calendar (`MARKET_CALENDAR_REQUIRED`).
 */
function resolveMarketCalendar({ symbol, requestedCalendar, assetClass, resolveAssetClass } = {}) {
    const requested = String(requestedCalendar || "").trim().toLowerCase();
    if (requested) {
        if (!MARKET_CALENDARS[requested]) {
            throw calendarError(
                "MARKET_CALENDAR_REQUIRED",
                `Unknown market calendar "${requested}"; supported: ${Object.keys(MARKET_CALENDARS).join(", ")}`
            );
        }
        return deepFreeze({
            id: requested,
            version: MARKET_CALENDAR_VERSION,
            source: "request",
            assetClass: null
        });
    }

    const inferredClass = inferAssetClass(symbol, { assetClass, resolveAssetClass });
    const inferred = CALENDAR_BY_ASSET_CLASS[inferredClass];
    if (!inferred) {
        throw calendarError(
            "MARKET_CALENDAR_REQUIRED",
            `Cannot infer a market calendar for symbol "${symbol || ""}" (assetClass "${inferredClass || "unknown"}"); send an explicit marketCalendar`
        );
    }
    return deepFreeze({
        id: inferred,
        version: MARKET_CALENDAR_VERSION,
        source: "symbol",
        assetClass: inferredClass
    });
}

/**
 * Resolve annualisation for an accepted v1 job timeframe.
 *
 * Weekly bars remain parseable (`parseTimeframe`, `barsPerYearForTimeframe`)
 * but are rejected here because no v1 job specification is weekly.
 */
function resolveAnnualization({ symbol, timeframe, requestedCalendar, assetClass, resolveAssetClass } = {}) {
    const tf = String(timeframe || "").trim().toLowerCase();
    if (!JOB_TIMEFRAMES.includes(tf)) {
        throw calendarError(
            "CONTRACT_TIMEFRAME_INVALID",
            `Timeframe "${timeframe || ""}" is not accepted for backtest jobs; supported: ${JOB_TIMEFRAMES.join(", ")}`
        );
    }
    const calendar = resolveMarketCalendar({ symbol, requestedCalendar, assetClass, resolveAssetClass });
    const barsPerYear = barsPerYearForTimeframe(tf, calendar.id);
    return deepFreeze({
        calendarId: calendar.id,
        calendarVersion: calendar.version,
        calendarSource: calendar.source,
        timeframe: tf,
        barsPerYear
    });
}

module.exports = {
    MARKET_CALENDAR_VERSION,
    MARKET_CALENDARS,
    JOB_TIMEFRAMES,
    CALENDAR_BY_ASSET_CLASS,
    parseTimeframe,
    minutesPerBar,
    barsPerYearForTimeframe,
    resolveMarketCalendar,
    resolveAnnualization
};