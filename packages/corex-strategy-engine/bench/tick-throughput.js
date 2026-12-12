"use strict";

// S0 tick-throughput benchmark (req 9).
// Standalone Node script (not Jest). Benchmarks ten indicators over 200,000
// bars and writes machine-readable JSON to bench/results/baseline.json.
// Run:  node --expose-gc bench/tick-throughput.js

const fs = require("fs");
const path = require("path");
const { performance, PerformanceObserver } = require("perf_hooks");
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
const MEASURED_BARS = 200_000;
const WARMUP_BARS = 2_000;
const HISTORY_CAPACITY = 1_000;
const RESULTS_DIR = path.join(__dirname, "results");
const BASELINE_PATH = path.join(RESULTS_DIR, "baseline.json");

class BenchStrategy {
    static indicators = INDICATORS;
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
    if (manager.indicatorNames.length !== INDICATOR_NAMES.length) {
        throw new Error(
            "Benchmark indicator count mismatch: expected " +
            INDICATOR_NAMES.length + ", got " + manager.indicatorNames.length
        );
    }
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

    let checksum = 0;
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

    for (const name of manager.indicatorNames) {
        const value = manager.getIndicatorValue(name).value;
        if (Number.isFinite(value)) checksum += value;
    }
    return { checksum, bars: count };
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function observeGC() {
    let gcCount = 0;
    let gcDurationMs = 0;
    const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
            gcCount += 1;
            gcDurationMs += entry.duration;
        }
    });
    observer.observe({ entryTypes: ["gc"] });
    return {
        observer,
        take() {
            const records = observer.takeRecords();
            for (const entry of records) {
                gcCount += 1;
                gcDurationMs += entry.duration;
            }
            observer.disconnect();
            return { gcCount, gcDurationMs: Number(gcDurationMs.toFixed(3)) };
        }
    };
}

function runOnce(runIndex) {
    // Warm-up pipeline.
    const warm = createPipeline();
    feedBars(warm, WARMUP_BARS, runIndex * WARMUP_BARS);

    const manager = createPipeline();
    if (global.gc) global.gc();
    const heapBefore = process.memoryUsage().heapUsed;

    const gc = observeGC();
    const start = performance.now();
    const result = feedBars(manager, MEASURED_BARS, runIndex * MEASURED_BARS);
    const elapsedMs = performance.now() - start;

    if (global.gc) global.gc();
    return new Promise(resolve => setImmediate(() => {
        const gcObs = gc.take();
        const heapAfter = process.memoryUsage().heapUsed;
        resolve({
            run: runIndex + 1,
            elapsedMs: Number(elapsedMs.toFixed(3)),
            barsPerSecond: Math.round(MEASURED_BARS / (elapsedMs / 1000)),
            msPerBar: Number((elapsedMs / MEASURED_BARS).toFixed(6)),
            gcCount: gcObs.gcCount,
            gcDurationMs: gcObs.gcDurationMs,
            heapGrowthBytes: heapAfter - heapBefore,
            checksum: Number(result.checksum.toFixed(8))
        });
    }));
}

async function main() {
    if (typeof global.gc !== "function") {
        throw new Error("Run with --expose-gc (npm run bench).");
    }

    fs.mkdirSync(RESULTS_DIR, { recursive: true });

    const RUNS = 3;
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
        runs.push(await runOnce(i));
    }

    const elapsed = runs.map(r => r.elapsedMs);
    const medianElapsed = median(elapsed);

    const output = {
        benchmark: "tick-throughput",
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        indicators: INDICATOR_NAMES,
        indicatorCount: INDICATOR_NAMES.length,
        fixtureSizeBars: MEASURED_BARS,
        warmupBars: WARMUP_BARS,
        measuredBars: MEASURED_BARS,
        runs: RUNS,
        timing: {
            minMs: Math.min(...elapsed),
            medianMs: Number(medianElapsed.toFixed(3)),
            maxMs: Math.max(...elapsed),
            barsPerSecond: Math.round(MEASURED_BARS / (medianElapsed / 1000)),
            msPerBar: Number((medianElapsed / MEASURED_BARS).toFixed(6))
        },
        gc: {
            count: runs.reduce((sum, r) => sum + r.gcCount, 0),
            totalGcPauseMs: Number(
                runs.reduce((sum, r) => sum + r.gcDurationMs, 0).toFixed(3)
            ),
            perRun: runs.map(r => ({ run: r.run, gcCount: r.gcCount, gcDurationMs: r.gcDurationMs }))
        },
        memory: {
            medianHeapGrowthBytes: median(runs.map(r => r.heapGrowthBytes))
        },
        runs
    };

    fs.writeFileSync(
        BASELINE_PATH,
        JSON.stringify(output, null, 2) + "\n",
        "utf8"
    );
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
    process.stdout.write("Baseline written: " + BASELINE_PATH + "\n");
}

main().catch(error => {
    process.stderr.write((error && error.stack) || String(error));
    process.stderr.write("\n");
    process.exitCode = 1;
});
