"use strict";

// S0 memory test (req 10).
// Run only through `npm run test:memory` (supplies --expose-gc). Excluded from
// default `npm test`. Measures retained heap growth of ten indicators after a
// forced GC: warm up 5,000 bars, process 50,000 bars, then assert retained
// heapUsed growth is below 2 MB. Reports the measured failure via exit code;
// does not fix production code.

require("module-alias/register");
const { IndicatorManager } = require("../src/IndicatorManager");
const { globalIndicatorRegistry } = require("../src/IndicatorRegistry");
const Frame = require("../src/kernel/Frame");
const CandleStore = require("../src/kernel/CandleStore");

const INDICATORS = {
    ema: { type: "EMA", period: 14 },
    sma: { type: "SMA", period: 14 },
    rsi: { type: "RSI", period: 14 },
    atr: { type: "ATR", period: 14 },
    macd: { type: "MACD", fast: 12, slow: 26, signal: 9 },
    bollingerbands: { type: "BollingerBands", period: 20, multiplier: 2 },
    stochastic: { type: "Stochastic", kPeriod: 14, dPeriod: 3 },
    adx: { type: "ADX", period: 14 },
    wma: { type: "WMA", period: 14 },
    zscore: { type: "ZScore", period: 20 }
};

const INDICATOR_NAMES = Object.keys(INDICATORS);
const WARMUP_BARS = 5_000;
const MEASURED_BARS = 50_000;
const HISTORY_CAPACITY = 1_000;
const LIMIT_BYTES = 2 * 1024 * 1024; // 2 MB

class BenchStrategy {
    constructor() {
        this.symbols = ["EURUSD"];
        this.params = {};
        this.dataManager = { data: new Map() };
    }
}

function createPipeline() {
    const strategy = new BenchStrategy();
    const manager = new IndicatorManager(strategy, globalIndicatorRegistry);
    manager.initialize();
    return manager;
}

function feedBars(manager, count, startIndex) {
    const frame = new Frame();
    const store = new CandleStore(HISTORY_CAPACITY);
    const packet = {
        symbol: "EURUSD",
        time: 0,
        price: 0,
        open: 0,
        high: 0,
        low: 0,
        close: 0,
        volume: 0
    };
    for (let i = 0; i < count; i++) {
        const index = startIndex + i;
        const close = 1.1 + index * 0.000001 + Math.sin(index * 0.013) * 0.002;
        const open = close - Math.sin(index * 0.031) * 0.0007;
        packet.time = index * 60_000;
        packet.price = close;
        packet.open = open;
        packet.high = Math.max(open, close) + 0.001;
        packet.low = Math.min(open, close) - 0.001;
        packet.close = close;
        packet.volume = 100 + (index % 17) * 3;
        frame.load(packet);
        manager.updateIndicators(frame);
        store.pushFrame(frame);
    }
    return store.size;
}

function main() {
    if (typeof global.gc !== "function") {
        throw new Error("Run with --expose-gc (npm run test:memory).");
    }

    // Warm up the runtime and history.
    const warm = createPipeline();
    feedBars(warm, WARMUP_BARS, 0);
    global.gc();

    const heapBefore = process.memoryUsage().heapUsed;

    // Measure: process 50,000 bars on a fresh pipeline.
    const manager = createPipeline();
    feedBars(manager, MEASURED_BARS, WARMUP_BARS);
    global.gc();

    const heapAfter = process.memoryUsage().heapUsed;
    const growthBytes = heapAfter - heapBefore;
    const growthMiB = growthBytes / 1024 / 1024;

    const result = {
        indicators: INDICATOR_NAMES,
        indicatorCount: INDICATOR_NAMES.length,
        warmupBars: WARMUP_BARS,
        measuredBars: MEASURED_BARS,
        limitBytes: LIMIT_BYTES,
        limitMiB: 2,
        heapBeforeBytes: heapBefore,
        heapAfterBytes: heapAfter,
        growthBytes,
        growthMiB: Number(growthMiB.toFixed(6)),
        retainedGrowthBelowLimit: growthBytes < LIMIT_BYTES
    };

    process.stdout.write(JSON.stringify(result, null, 2) + "\n");

    if (growthBytes >= LIMIT_BYTES) {
        process.stderr.write(
            "FAIL: retained heap growth (" + growthMiB.toFixed(6) + " MiB) must stay below 2 MiB.\n"
        );
        process.exitCode = 1;
    }
}

main();
