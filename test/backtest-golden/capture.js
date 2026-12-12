"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
require("module-alias/register");

const ROOT = path.resolve(__dirname, "../..");
const GOLDEN_DIR = path.join(__dirname, "golden");
const SYMBOL = "EURUSD";
const BASE_TIME = Date.UTC(2026, 0, 5, 0, 0, 0);
const BAR_COUNT = 240;
const PERIOD = 14;

function encodeNumber(value) {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    return value;
}

function stableValue(value) {
    if (typeof value === "number") return encodeNumber(value);
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
    }
    return value;
}

function listFiles(directory) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) return listFiles(full);
        return entry.isFile() && entry.name.endsWith(".js") ? [full] : [];
    });
}

function sourceFingerprint() {
    const sourceRoot = path.join(ROOT, "packages", "corex-strategy-engine", "src");
    const hash = crypto.createHash("sha256");
    const files = listFiles(sourceRoot).sort();
    for (const file of files) {
        hash.update(path.relative(sourceRoot, file).replace(/\\/g, "/"));
        hash.update("\0");
        hash.update(fs.readFileSync(file));
        hash.update("\0");
    }
    return { sha256: hash.digest("hex"), fileCount: files.length };
}

function buildBars() {
    const bars = [];
    let previous = 1.095;
    for (let i = 0; i < BAR_COUNT; i++) {
        const drift = Math.sin(i * 0.31) * 0.00042 + Math.cos(i * 0.071) * 0.00019 + (i % 17 === 0 ? 0.00011 : -0.000015);
        const open = previous;
        const close = open + drift;
        const high = Math.max(open, close) + 0.00018 + (i % 5) * 0.000012;
        const low = Math.min(open, close) - 0.00016 - (i % 7) * 0.000009;
        bars.push({
            time: BASE_TIME + i * 60000,
            open,
            high,
            low,
            close,
            volume: 100 + ((i * 37) % 211)
        });
        previous = close;
    }
    return bars;
}

function toCsv(bars) {
    return [
        "time,open,high,low,close,volume",
        ...bars.map(bar => [
            bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume
        ].join(","))
    ].join("\n");
}

function snapshotIndicators(ctx) {
    const output = {};
    for (const name of ["sma", "ema", "rsi", "atr"]) {
        const indicator = ctx.indicators[name];
        if (!indicator) {
            output[name] = null;
            continue;
        }
        const fields = {};
        for (const key of Object.keys(indicator).sort()) {
            if (key.startsWith("_")) continue;
            const value = indicator[key];
            if (typeof value === "number" || typeof value === "boolean") fields[key] = stableValue(value);
        }
        if (!Object.prototype.hasOwnProperty.call(fields, "value")) fields.value = stableValue(indicator.value);
        if (!Object.prototype.hasOwnProperty.call(fields, "prev")) fields.prev = stableValue(indicator.prev);
        if (!Object.prototype.hasOwnProperty.call(fields, "ready")) fields.ready = indicator.ready === true;
        output[name] = fields;
    }
    return output;
}

function makeStrategy({ capture, mode }) {
    const { Strategy } = require("corex-strategy-engine");
    class BacktestGoldenStrategy extends Strategy {
        static symbols = [SYMBOL];
        static timeframe = "1m";
        static lookback = 30;
        static indicators = {
            sma: { type: "SMA", period: PERIOD, source: "close" },
            ema: { type: "EMA", period: PERIOD, source: "close" },
            rsi: { type: "RSI", period: PERIOD, source: "close" },
            atr: { type: "ATR", period: PERIOD }
        };

        onBar(ctx, bar) {
            capture(ctx, bar, "bar");
            const index = Math.round((bar.time - BASE_TIME) / 60000);
            if (mode === "backtest" && index === 45) return ctx.go.long(1000, bar.close);
            if (mode === "backtest" && index === 125) return ctx.flat(1000, bar.close);
            return null;
        }

        onTick(ctx, tick) {
            capture(ctx, { ...tick, time: ctx.barTime }, "tick");
            return null;
        }
    }
    return new BacktestGoldenStrategy({ symbols: [SYMBOL], timeframe: "1m", lookback: 30 });
}

function shouldRecord(index) {
    return ((index + 1) % 5 === 0) || index === BAR_COUNT - 1;
}

async function runBarPath(bars) {
    const observations = [];
    const capture = (ctx, bar) => {
        const index = Math.round((bar.time - BASE_TIME) / 60000);
        if (index >= 0 && index < BAR_COUNT && shouldRecord(index)) {
            observations.push({ index, time: bar.time, indicators: snapshotIndicators(ctx) });
        }
    };
    const strategy = makeStrategy({ capture, mode: "backtest" });

    // Package-authoritative path: the retired BacktestManager no longer owns
    // simulation or report calculation. Capture the same report projection the
    // production composition root hands to persistence.
    const { resolveSpec, assertMetricSnapshot, METRIC_CONTRACT_VERSION } =
        require("../../packages/corex-backtest");
    const { SimulationRunner } = require("../../packages/corex-backtest/src/sim/SimulationRunner");
    const { createEngineBrokerPort } = require("../../engine/adapters/backtest/packageBrokerPort");
    const { createStrategyPort, sha256Hex } = require("../../engine/adapters/backtest/packageStrategyPort");
    const { createLegacyReportBuilder } = require("../../engine/adapters/backtest/reportCompatibility");
    const { format } = require("../../utils/analytics");

    const PIN = sha256Hex("bt-golden-source");
    const resolved = resolveSpec({
        strategy: { id: "bt-golden-zero-cost", sourceHash: PIN },
        market: { symbol: SYMBOL, timeframe: "1m", barsPerYear: 525600 },
        data: { kind: "dataset", datasetRef: { id: "golden", contentHash: "c".repeat(64) } },
        account: { initialCapital: 100000 },
        costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
        limits: {
            maxBars: BAR_COUNT,
            maxBytes: 1024 * 1024,
            batchSize: 64,
            barBudgetMs: 10000,
            barBudgetStrikes: 5
        }
    });

    const broker = await createEngineBrokerPort().create(resolved, { runtimeId: "bt-golden-zero-cost" });
    const adapter = await createStrategyPort({
        loadStrategy: async () => ({ instance: strategy, sourceHash: PIN, symbol: SYMBOL })
    }).load({ id: "bt-golden-zero-cost", sourceHash: PIN }, {
        market: { symbol: SYMBOL },
        broker
    });

    const barSource = {
        async *chunks() {
            const chunk = { length: bars.length };
            for (const field of ["time", "open", "high", "low", "close", "volume"]) {
                chunk[field] = Float64Array.from(bars, (item) => item[field]);
            }
            yield chunk;
        }
    };

    try {
        const simulation = await new SimulationRunner().run({
            spec: resolved,
            barSource,
            strategy: adapter,
            broker,
            progress: async () => {}
        });
        const summary = assertMetricSnapshot({
            ...simulation.metrics,
            metricsVersion: METRIC_CONTRACT_VERSION,
            barsProcessed: simulation.barsProcessed,
            tradeCount: simulation.trades.length,
            barsPerYear: resolved.market.barsPerYear
        });
        const report = createLegacyReportBuilder({ format, packageVersion: "golden" })({
            spec: resolved,
            summary,
            trades: simulation.trades,
            context: { runtimeId: "bt-golden-zero-cost" },
            userId: "bt-golden-user",
            reportId: "bt-golden-zero-cost"
        });
        return {
            observations,
            report: {
                meta: {
                    symbol: report.meta.symbol,
                    timeframe: report.meta.timeframe,
                    strategyName: report.meta.strategyName
                },
                performance: stableValue(report.performance),
                tradeCount: Array.isArray(report.trades) ? report.trades.length : 0,
                trades: stableValue(report.trades || [])
            }
        };
    } finally {
        await adapter.destroy();
        await broker.destroy();
    }
}

function runTickPath(bars) {
    const observations = [];
    const capture = (ctx, bar) => {
        const index = Math.round((ctx.barTime - BASE_TIME) / 60000);
        if (index >= 0 && index < BAR_COUNT && shouldRecord(index)) {
            observations.push({ index, time: ctx.barTime, indicators: snapshotIndicators(ctx) });
        }
    };
    const strategy = makeStrategy({ capture, mode: "ticks" });
    for (const bar of bars) {
        const ticks = [
            { time: bar.time, price: bar.open },
            { time: bar.time + 15000, price: bar.high },
            { time: bar.time + 30000, price: bar.low },
            { time: bar.time + 45000, price: bar.close }
        ];
        for (const tick of ticks) strategy.onTick({ ...tick, symbol: SYMBOL, volume: bar.volume });
    }
    strategy.onTick({ time: BASE_TIME + BAR_COUNT * 60000, price: bars[bars.length - 1].close, symbol: SYMBOL, volume: 0 });
    return { observations };
}

async function captureGolden() {
    const bars = buildBars();
    const fingerprint = sourceFingerprint();
    const barPath = await runBarPath(bars);
    const tickPath = runTickPath(bars);
    return {
        schemaVersion: 1,
        fixture: "deterministic-240-bar-EURUSD-1m",
        strategyEngineSource: fingerprint,
        settings: {
            bars: BAR_COUNT,
            timeframe: "1m",
            indicators: ["SMA", "EMA", "RSI", "ATR"],
            period: PERIOD,
            costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
            captureEveryBars: 5,
            tolerance: 1e-9
        },
        barPath,
        tickPath
    };
}

async function writeGoldens() {
    if (process.env.UPDATE_GOLDEN !== "1") {
        throw new Error("Golden files are immutable during normal runs. Set UPDATE_GOLDEN=1 to update intentionally.");
    }
    const result = await captureGolden();
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });
    fs.writeFileSync(path.join(GOLDEN_DIR, "backtest-bars.json"), JSON.stringify({
        ...result,
        tickPath: undefined
    }, null, 2) + "\n");
    fs.writeFileSync(path.join(GOLDEN_DIR, "strategy-ticks.json"), JSON.stringify({
        schemaVersion: result.schemaVersion,
        fixture: result.fixture,
        strategyEngineSource: result.strategyEngineSource,
        settings: result.settings,
        observations: result.tickPath.observations
    }, null, 2) + "\n");
    return result;
}

module.exports = { captureGolden, sourceFingerprint, writeGoldens, buildBars };

if (require.main === module) {
    writeGoldens().then(result => {
        process.stdout.write(JSON.stringify({
            strategyEngineSource: result.strategyEngineSource,
            barObservations: result.barPath.observations.length,
            tickObservations: result.tickPath.observations.length,
            trades: result.barPath.report.tradeCount
        }, null, 2) + "\n");
    }).catch(error => {
        process.stderr.write((error.stack || error.message) + "\n");
        process.exitCode = 1;
    });
}
