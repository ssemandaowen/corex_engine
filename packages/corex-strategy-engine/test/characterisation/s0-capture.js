"use strict";

// Shared S0 characterisation fixtures and capture helpers.
// Deterministic, dependency-free: hand-written mulberry32 PRNG, seed 20260101.

const { Strategy } = require("../../src/Strategy");
const { globalIndicatorRegistry } = require("../../src/IndicatorRegistry");
require("module-alias/register");

// --- Seeded PRNG (mulberry32), seed 20260101, no new npm dependencies ---------

function mulberry32(seed) {
    return function () {
        var t = (seed += 0x6d2b79f5) | 0;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const SEED = 20260101;
const BAR_COUNT = 400;
const TIMEFRAME = "1m";
const TF_MS = 60000;

// --- Deterministic OHLCV series ----------------------------------------------

// Segments:
//   bars 0-249  : random walk (seeded)
//   bars 250-289: 40 strictly rising bars
//   bars 290-319: 30 perfectly flat bars
//   bars 320-339: 20 zero-volume bars
//   bars 340-399: random walk (seeded, continuing)
function generateBars(seed = SEED, count = BAR_COUNT) {
    const rand = mulberry32(seed);
    const bars = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        let open, high, low, close, volume;
        const seg = i < 250 ? "walk" : i < 290 ? "rise" : i < 320 ? "flat" : i < 340 ? "zeroVol" : "walk";
        if (seg === "walk") {
            const change = (rand() - 0.5) * 2;
            open = price;
            close = price + change;
            price = close;
            high = Math.max(open, close) + rand();
            low = Math.min(open, close) - rand();
            volume = 100 + Math.floor(rand() * 900);
        } else if (seg === "rise") {
            close = 100 + (i - 250 + 1) * 0.5;
            open = close - 0.5;
            high = close + 0.25;
            low = open - 0.25;
            volume = 1000;
        } else if (seg === "flat") {
            open = high = low = close = 125;
            volume = 1000;
        } else {
            // zero-volume
            const change = (rand() - 0.5) * 2;
            open = price;
            close = price + change;
            price = close;
            high = Math.max(open, close);
            low = Math.min(open, close);
            volume = 0;
        }
        bars.push({
            time: i * TF_MS,
            symbol: "EURUSD",
            open,
            high,
            low,
            close,
            volume
        });
    }
    return bars;
}

// --- Indicator declaration from the global registry --------------------------

// Declares every registered indicator type with default parameters via the
// Strategy static `indicators` API. Indicators are NOT instantiated directly.
function buildStaticIndicators() {
    const types = globalIndicatorRegistry.listTypes();
    const indicators = {};
    for (const type of types) {
        indicators[type.toLowerCase()] = { type };
    }
    return { indicators, types };
}

function ownNumericFields(instance) {
    const out = {};
    for (const key of Object.keys(instance)) {
        const value = instance[key];
        if (typeof value === "number" || typeof value === "boolean") {
            out[key] = value;
        }
    }
    return out;
}

function encodeValue(value) {
    if (typeof value === "number") {
        if (!Number.isFinite(value)) {
            if (value === Infinity) return "Infinity";
            if (value === -Infinity) return "-Infinity";
            return "NaN";
        }
        // JSON cannot distinguish -0 from 0; normalize so golden and live agree.
        if (Object.is(value, -0)) return 0;
        return value;
    }
    return value;
}

function encodeSample(sample) {
    const encoded = { ...sample };
    if (encoded.indicators) {
        encoded.indicators = {};
        for (const [name, ind] of Object.entries(sample.indicators)) {
            encoded.indicators[name] = {};
            for (const [key, value] of Object.entries(ind)) {
                encoded.indicators[name][key] = encodeValue(value);
            }
        }
    }
    return encoded;
}

// --- Strategy capture ---------------------------------------------------------

class S0CaptureStrategy extends Strategy {
    constructor(indicatorDefs, config) {
        super(config);
        this.samples = [];
        this.tickSamples = [];
    }
    onBar(ctx) {
        if (ctx.isBar) this.samples.push(captureCtx(ctx));
    }
    onTick(ctx) {
        // D1: every accepted quote reaches onTick. Closed-bar parity captures
        // remain in onBar samples so the existing golden files stay unchanged.
        this.tickSamples.push(captureCtx(ctx));
    }
}

function captureCtx(ctx) {
    const indicators = {};
    for (const name of Object.keys(ctx.indicators || {})) {
        indicators[name] = ownNumericFields(ctx.indicators[name]);
    }
    return {
        time: ctx.time,
        isBar: ctx.isBar,
        price: ctx.price,
        close: ctx.close,
        barTime: ctx.barTime,
        indicators
    };
}

function compareEncoded(a, b, tolerance = 1e-9) {
    // Primitives compare directly.
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
        if (typeof a === "string" || typeof b === "string") return a === b;
        if (typeof a === "number" && typeof b === "number") {
            return Math.abs(a - b) <= tolerance;
        }
        return a === b;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
        if (!(key in b)) return false;
        const av = a[key];
        const bv = b[key];
        if (typeof av === "string" || typeof bv === "string") {
            if (av !== bv) return false;
        } else if (typeof av === "number" && typeof bv === "number") {
            if (Math.abs(av - bv) > tolerance) return false;
        } else if (av !== bv) {
            return false;
        }
    }
    return true;
}

function compareIndicatorBlocks(a, b, tolerance = 1e-9) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
        if (!(key in b)) return false;
        if (!compareEncoded(a[key], b[key], tolerance)) return false;
    }
    return true;
}

function compareSamples(a, b, tolerance = 1e-9) {
    if (a.time !== b.time) return false;
    if (a.isBar !== b.isBar) return false;
    if (encodeValue(a.price) !== encodeValue(b.price)) return false;
    if (encodeValue(a.close) !== encodeValue(b.close)) return false;
    if (encodeValue(a.barTime) !== encodeValue(b.barTime)) return false;
    return compareIndicatorBlocks(a.indicators, b.indicators, tolerance);
}

function captureBarPath(bars, indicatorDefs) {
    const config = {
        id: "s0-bar-capture",
        symbols: ["EURUSD"],
        timeframe: TIMEFRAME,
        candleBased: true,
        lookback: 100,
        max_data_history: BAR_COUNT
    };
    class BarStrategy extends S0CaptureStrategy {
        static indicators = indicatorDefs;
        constructor() { super(indicatorDefs, config); }
    }
    const strategy = new BarStrategy();
    for (const bar of bars) strategy.onBar({ symbol: "EURUSD", ...bar });
    return strategy.samples;
}

function captureTickPath(bars, indicatorDefs) {
    const config = {
        id: "s0-tick-capture",
        symbols: ["EURUSD"],
        timeframe: TIMEFRAME,
        candleBased: true,
        lookback: 100,
        max_data_history: BAR_COUNT
    };
    class TickStrategy extends S0CaptureStrategy {
        static indicators = indicatorDefs;
        constructor() { super(indicatorDefs, config); }
    }
    const strategy = new TickStrategy();
    for (const bar of bars) {
        const t0 = bar.time;
        strategy.onTick({ symbol: "EURUSD", time: t0 + 1000, price: bar.open, volume: bar.volume / 4 });
        strategy.onTick({ symbol: "EURUSD", time: t0 + 2000, price: bar.high, volume: bar.volume / 4 });
        strategy.onTick({ symbol: "EURUSD", time: t0 + 3000, price: bar.low, volume: bar.volume / 4 });
        strategy.onTick({ symbol: "EURUSD", time: t0 + 4000, price: bar.close, volume: bar.volume / 4 });
    }
    // Trailing tick at the next bar's start so the final bar closes.
    const last = bars[bars.length - 1];
    strategy.onTick({ symbol: "EURUSD", time: last.time + TF_MS + 1000, price: last.close + 0.5, volume: 0 });
    // Preserve one closing-boundary tick per bar for the existing golden
    // comparison while onTick itself now receives every accepted quote.
    return strategy.tickSamples.filter((sample) => sample.time > 1000 && sample.time % TF_MS === 1000);
}

function sampleIndices(barCount) {
    const indices = [];
    for (let i = 0; i < barCount; i++) {
        if (i % 5 === 0 || i === barCount - 1) indices.push(i);
    }
    return indices;
}

module.exports = {
    mulberry32,
    SEED,
    BAR_COUNT,
    TIMEFRAME,
    generateBars,
    buildStaticIndicators,
    ownNumericFields,
    encodeValue,
    encodeSample,
    compareEncoded,
    compareIndicatorBlocks,
    compareSamples,
    captureBarPath,
    captureTickPath,
    sampleIndices,
    S0CaptureStrategy
};
