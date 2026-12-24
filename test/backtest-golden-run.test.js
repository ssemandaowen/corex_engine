"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const backtestManager = require("@core/backtestManager");
const db = require("@core/services/postgres");
const { Strategy } = require("corex-strategy-engine");

const SYMBOL = "EURUSD";
const BASE_TIME = Date.UTC(2026, 0, 1, 0, 0, 0);
const BAR_COUNT = 120;
const REPORT_ID = "bt-0c-golden-run";
const STRATEGY_ID = "bt-0c-golden-strategy";
const INITIAL_CAPITAL = 10000;
const QUANTITY = 1000;

function buildFixtureCsv() {
    const rows = ["time,open,high,low,close,volume"];

    for (let i = 0; i < BAR_COUNT; i++) {
        const close = Number((1.1 + i * 0.0001).toFixed(5));
        const open = Number((close - 0.00002).toFixed(5));
        const high = Number((close + 0.00003).toFixed(5));
        const low = Number((open - 0.00003).toFixed(5));
        rows.push([
            BASE_TIME + i * 60_000,
            open.toFixed(5),
            high.toFixed(5),
            low.toFixed(5),
            close.toFixed(5),
            100
        ].join(","));
    }

    return rows.join("\n");
}

function makeStrategy() {
    class Bt0cGoldenStrategy extends Strategy {
        static symbols = [SYMBOL];
        static timeframe = "1m";

        onBar(bar) {
            const index = Math.round((bar.time - BASE_TIME) / 60_000);

            if (index % 20 === 1) {
                return {
                    intent: "ENTER",
                    side: "long",
                    symbol: SYMBOL,
                    price: bar.close,
                    quantity: QUANTITY
                };
            }

            if (index % 20 === 6) {
                return {
                    intent: "EXIT",
                    side: "long",
                    symbol: SYMBOL,
                    price: bar.close,
                    quantity: QUANTITY
                };
            }

            return null;
        }
    }

    return new Bt0cGoldenStrategy({
        id: STRATEGY_ID,
        runtimeId: STRATEGY_ID,
        name: "BT-0c Golden Strategy",
        symbols: [SYMBOL],
        timeframe: "1m",
        lookback: 20
    });
}

function projectReport(report) {
    const performance = report.performance || {};
    const stablePerformanceFields = [
        "netProfit",
        "roiPercent",
        "maxDrawdownPercent",
        "totalTrades",
        "winRate",
        "sharpeRatio",
        "profitFactor",
        "grossProfit",
        "grossLoss",
        "avgWin",
        "avgLoss",
        "expectancy",
        "totalCommission"
    ];

    const stablePerformance = Object.fromEntries(
        stablePerformanceFields.map((key) => [key, performance[key] ?? null])
    );

    return JSON.parse(JSON.stringify({
        meta: {
            id: report.meta?.id ?? null,
            strategyId: report.meta?.strategyId ?? null,
            strategyName: report.meta?.strategyName ?? null,
            symbol: report.meta?.symbol ?? null,
            timeframe: report.meta?.timeframe ?? null,
            csvUrl: report.meta?.csvUrl ?? null
        },
        performance: stablePerformance,
        equityCurve: (report.equityCurve || []).map((point) => ({
            time: point.time,
            equity: point.equity
        })),
        trades: (report.trades || []).map((trade) => ({
            direction: trade.direction ?? null,
            entryPrice: trade.entryPrice ?? null,
            exitPrice: trade.exitPrice ?? null,
            quantity: trade.quantity ?? null,
            profit: trade.profit ?? null,
            profitPct: trade.profitPct ?? null,
            entryTime: trade.entryTime ?? null,
            exitTime: trade.exitTime ?? null,
            symbol: trade.symbol ?? null,
            commissionPaid: trade.commissionPaid ?? null
        }))
    }));
}

function sha256(value) {
    return crypto.createHash("sha256").update(value).digest("hex");
}

describe("BT-0c deterministic backtest golden run", () => {
    let tempRoot;
    let fixturePath;
    let reportDirectory;
    let fixtureCsv;
    let originalManagerState;
    let hasDbConfigSpy;
    let dbQuerySpy;
    let saveToDatabaseSpy;

    beforeAll(() => {
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "corex-bt-0c-"));
        fixturePath = path.join(tempRoot, "eurusd-1m.csv");
        reportDirectory = path.join(tempRoot, "reports");
        fs.mkdirSync(reportDirectory, { recursive: true });

        fixtureCsv = buildFixtureCsv();
        fs.writeFileSync(fixturePath, fixtureCsv, "utf8");

        originalManagerState = {
            storagePath: backtestManager.storagePath,
            storageReady: backtestManager._storageReady,
            storageReadyPromise: backtestManager._storageReadyPromise
        };

        backtestManager.storagePath = reportDirectory;
        backtestManager._storageReady = false;
        backtestManager._storageReadyPromise = null;

        hasDbConfigSpy = jest.spyOn(db, "hasDbConfig").mockReturnValue(false);
        dbQuerySpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [], rowCount: 0 });
        saveToDatabaseSpy = jest.spyOn(backtestManager, "_saveToDatabase").mockResolvedValue(undefined);
    });

    afterAll(() => {
        if (hasDbConfigSpy) hasDbConfigSpy.mockRestore();
        if (dbQuerySpy) dbQuerySpy.mockRestore();
        if (saveToDatabaseSpy) saveToDatabaseSpy.mockRestore();

        if (originalManagerState) {
            backtestManager.storagePath = originalManagerState.storagePath;
            backtestManager._storageReady = originalManagerState.storageReady;
            backtestManager._storageReadyPromise = originalManagerState.storageReadyPromise;
        }

        if (tempRoot) {
            fs.rmSync(tempRoot, { recursive: true, force: true });
        }
    });

    async function executeGoldenRun() {
        const progressEvents = [];
        const strategy = makeStrategy();

        try {
            const report = await backtestManager.run(strategy, {
                runtimeId: REPORT_ID,
                userId: "bt-0c-synthetic-user",
                dataMode: "offline",
                symbol: SYMBOL,
                interval: "1m",
                initialCapital: INITIAL_CAPITAL,
                file: { path: fixturePath },
                rangeMode: "points",
                rangePoints: BAR_COUNT,
                includeTrades: true,
                commissionPct: 0,
                slippageBps: 0,
                spread: 0,
                onProgress: (event) => progressEvents.push(event)
            });

            const reportSavedEvent = progressEvents.find((event) => event.stage === "REPORT_SAVED");
            const terminalEvent = progressEvents.find((event) => event.stage === "BACKTEST_COMPLETE");
            const reportPath = reportSavedEvent?.reportPath;
            const tradesPath = backtestManager.getTradesCsvPath(REPORT_ID);

            expect(reportPath).toBeTruthy();
            expect(fs.existsSync(reportPath)).toBe(true);
            expect(fs.existsSync(tradesPath)).toBe(true);
            expect(terminalEvent).toBeDefined();

            const persistedReport = JSON.parse(fs.readFileSync(reportPath, "utf8"));
            expect(persistedReport.meta.id).toBe(REPORT_ID);

            return {
                stableReport: projectReport(report),
                persistedReport: projectReport(persistedReport),
                terminalProgress: {
                    stage: terminalEvent.stage,
                    pct: terminalEvent.pct
                },
                reportArtifacts: [
                    path.basename(reportPath),
                    path.basename(tradesPath)
                ].sort()
            };
        } finally {
            if (typeof strategy.destroy === "function") {
                strategy.destroy();
            }
        }
    }

    test("repeats the same synthetic forex run and records only stable outputs", async () => {
        const firstRun = await executeGoldenRun();
        const secondRun = await executeGoldenRun();

        expect(firstRun.stableReport.trades.length).toBeGreaterThan(0);
        expect(firstRun.stableReport.performance.totalTrades).toBe(firstRun.stableReport.trades.length);
        expect(firstRun.stableReport).toEqual(firstRun.persistedReport);
        expect(secondRun.stableReport).toEqual(secondRun.persistedReport);
        expect(secondRun.stableReport).toEqual(firstRun.stableReport);
        expect(firstRun.terminalProgress).toEqual({ stage: "BACKTEST_COMPLETE", pct: 100 });
        expect(secondRun.terminalProgress).toEqual(firstRun.terminalProgress);
        expect(secondRun.reportArtifacts).toEqual(firstRun.reportArtifacts);
        expect(dbQuerySpy).not.toHaveBeenCalled();
        expect(saveToDatabaseSpy).toHaveBeenCalledTimes(2);

        const stableJson = JSON.stringify(firstRun.stableReport);
        const evidence = {
            task: "BT-0c",
            description: "Two repeated runs of a deterministic synthetic EURUSD 1m fixture through the current engine backtest pipeline.",
            sourceRevision: process.env.GITHUB_SHA || process.env.BT_GOLDEN_SOURCE_SHA || null,
            runtime: {
                node: process.version,
                platform: process.platform,
                architecture: process.arch
            },
            fixture: {
                symbol: SYMBOL,
                interval: "1m",
                bars: BAR_COUNT,
                baseTimestamp: BASE_TIME,
                sha256: sha256(fixtureCsv),
                initialCapital: INITIAL_CAPITAL,
                quantity: QUANTITY,
                signalSchedule: "ENTER long at bar indices 1 mod 20; EXIT at bar indices 6 mod 20"
            },
            repeatComparison: {
                equal: true,
                stableOutputSha256: sha256(stableJson),
                firstRun: firstRun.stableReport,
                secondRun: secondRun.stableReport
            },
            terminalProgress: firstRun.terminalProgress,
            reportArtifacts: firstRun.reportArtifacts,
            database: {
                persistenceBoundary: "stubbed",
                persistenceCalls: saveToDatabaseSpy.mock.calls.length,
                queryCalls: dbQuerySpy.mock.calls.length
            },
            limitations: [
                "Synthetic fixture only; not real-market or broker end-to-end verification.",
                "No durable job record is created by the direct BacktestManager.run() entry point; BACKTEST_COMPLETE is the terminal progress event captured.",
                "Wall-clock report metadata, execution duration, progress timestamps, and absolute temporary paths are excluded from the stable comparison.",
                "The golden run records current behavior; it does not certify financial correctness or parity with a future package implementation."
            ]
        };

        const outputPath = process.env.BT_GOLDEN_OUTPUT;
        if (outputPath) {
            fs.mkdirSync(path.dirname(outputPath), { recursive: true });
            fs.writeFileSync(outputPath, JSON.stringify(evidence, null, 2) + "\n", "utf8");
        }
    }, 60_000);
});
