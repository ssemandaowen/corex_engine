"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { safeFilename } = require("@core/services/userScope");
const { BACKTEST } = require("@config/constants");

function csvCell(value) {
    const text = value == null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(trades) {
    const columns = ["direction", "entryPrice", "exitPrice", "entryTime", "exitTime", "profit", "profitPct", "quantity"];
    const rows = (trades || []).map((trade) => columns.map((key) => {
        let value = trade[key];
        if (key === "direction") value = trade.direction || trade.side || "";
        if (key === "profit") value = trade.profit ?? trade.netProfit ?? 0;
        if (key === "entryTime" || key === "exitTime") {
            value = value == null ? "" : new Date(value).toISOString();
        }
        return csvCell(value);
    }).join(","));
    return [columns.join(","), ...rows].join("\n") + "\n";
}

async function writeAtomic(filepath, content) {
    await fs.promises.mkdir(path.dirname(filepath), { recursive: true });
    const temporary = `${filepath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
        await fs.promises.writeFile(temporary, content, { flag: "wx" });
        await fs.promises.rename(temporary, filepath);
    } catch (error) {
        await fs.promises.rm(temporary, { force: true }).catch(() => {});
        throw error;
    }
}

class LegacyReportAdapter {
    constructor({ storagePath, db, requireDatabase = BACKTEST.DB_REQUIRED === true, buildReport = null, packageVersion = null } = {}) {
        if (!storagePath) throw new TypeError("storagePath is required");
        if (!db || typeof db.query !== "function" || typeof db.hasDbConfig !== "function") {
            throw new TypeError("db must implement query() and hasDbConfig()");
        }
        if (buildReport !== null && typeof buildReport !== "function") {
            throw new TypeError("buildReport must be a function when supplied");
        }
        this.storagePath = path.resolve(storagePath);
        this.db = db;
        this.requireDatabase = requireDatabase;
        this.buildReport = buildReport;
        this.packageVersion = packageVersion;
    }

    async begin(spec, context = {}) {
        const userId = String(context.userId || "").trim();
        if (!userId) {
            const error = new Error("Authenticated userId is required for report persistence");
            error.code = "REPORT_USER_REQUIRED";
            throw error;
        }
        // The package passes the run identity as `runtimeId`; legacy callers may
        // pass `reportId`. Both resolve to the same user-scoped persisted id.
        const reportId = String(context.reportId || context.runtimeId || "").trim() || crypto.randomUUID();
        const baseName = safeFilename(reportId);
        const reportPath = path.join(this.storagePath, `${baseName}.json`);
        const tradesPath = path.join(this.storagePath, `${baseName}.trades.csv`);
        let committed = false;
        let createdPaths = [];
        let lastReport = null;

        const writer = {
            reportId,
            getReportId: () => reportId,
            getReport: () => lastReport,
            commit: async (summary, trades = []) => {
                if (committed) {
                    const error = new Error("Report writer has already committed");
                    error.code = "REPORT_ALREADY_COMMITTED";
                    throw error;
                }
                if (!summary || typeof summary !== "object" || !Array.isArray(trades)) {
                    const error = new Error("Report summary and trade array are required");
                    error.code = "REPORT_INVALID";
                    throw error;
                }

                const report = typeof this.buildReport === "function"
                    ? this.buildReport({ spec, summary, trades, context, userId, reportId })
                    : {
                        meta: {
                            id: reportId,
                            userId,
                            requestId: context.requestId || null,
                            runtimeId: context.runtimeId || null,
                            strategyId: spec.strategy.id,
                            strategyVersionId: spec.strategy.versionId || null,
                            symbol: spec.market.symbol,
                            timeframe: spec.market.timeframe,
                            createdAt: new Date().toISOString(),
                            specHash: spec.idempotencyKey
                        },
                        performance: summary,
                        trades
                    };
                if (!report || typeof report !== "object" || Array.isArray(report)) {
                    const error = new Error("REPORT_BUILD_INVALID");
                    error.code = "PERSIST_FAILED";
                    throw error;
                }
                if (!report.meta || typeof report.meta !== "object") report.meta = {};
                // The persisted identity is authoritative; retrieval and the
                // worker's public id derivation both read this field.
                report.meta.id = reportId;
                if (!report.meta.strategyId) report.meta.strategyId = spec.strategy.id;
                if (!report.meta.symbol) report.meta.symbol = spec.market.symbol;
                if (!report.meta.timeframe) report.meta.timeframe = spec.market.timeframe;

                // The report may truncate its display trades; the CSV artifact
                // always carries the complete closed-trade list.
                const csvTrades = Array.isArray(trades) ? trades : (Array.isArray(report.trades) ? report.trades : []);
                const reportJson = JSON.stringify(report);
                const reportHash = crypto.createHash("sha256").update(reportJson).digest("hex");

                try {
                    await writeAtomic(reportPath, reportJson);
                    createdPaths.push(reportPath);
                    if (csvTrades.length) {
                        await writeAtomic(tradesPath, toCsv(csvTrades));
                        createdPaths.push(tradesPath);
                    }

                    if (this.db.hasDbConfig()) {
                        await this.db.query(
                            `INSERT INTO backtests
                                (id, user_id, strategy_id, strategy_name, symbol, timeframe, options, performance, report)
                             VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb)
                             ON CONFLICT (id) DO UPDATE
                                SET user_id     = EXCLUDED.user_id,
                                    performance = EXCLUDED.performance,
                                    options     = EXCLUDED.options,
                                    report      = EXCLUDED.report,
                                    created_at  = NOW()`,
                            [
                                reportId,
                                userId,
                                String(report.meta.strategyId || spec.strategy.id),
                                report.meta.strategyName || spec.strategy.name || String(spec.strategy.id),
                                report.meta.symbol || spec.market.symbol,
                                report.meta.timeframe || spec.market.timeframe,
                                JSON.stringify({ specHash: spec.idempotencyKey, requestId: context.requestId || null }),
                                JSON.stringify(report.performance ?? summary),
                                reportJson
                            ]
                        );
                    } else if (this.requireDatabase) {
                        const error = new Error("BACKTEST_DB_REQUIRED");
                        error.code = "BACKTEST_DB_REQUIRED";
                        throw error;
                    }

                    lastReport = report;
                    committed = true;
                    return [
                        { type: "report", storageKey: path.basename(reportPath), sha256: reportHash },
                        ...(csvTrades.length ? [{ type: "trades_csv", storageKey: path.basename(tradesPath) }] : [])
                    ];
                } catch (error) {
                    await Promise.all(createdPaths.map((file) => fs.promises.rm(file, { force: true }).catch(() => {})));
                    createdPaths = [];
                    const wrapped = new Error(`REPORT_COMMIT_FAILED: ${error.message}`);
                    wrapped.code = "PERSIST_FAILED";
                    wrapped.cause = error;
                    throw wrapped;
                }
            },
            abort: async () => {
                if (committed) return;
                await Promise.all(createdPaths.map((file) => fs.promises.rm(file, { force: true }).catch(() => {})));
                createdPaths = [];
            }
        };

        return writer;
    }
}

module.exports = { LegacyReportAdapter, toCsv, writeAtomic };
