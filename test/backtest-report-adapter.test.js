"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LegacyReportAdapter } = require("../engine/adapters/backtest/LegacyReportAdapter");

const spec = {
    strategy: { id: "strategy-1", name: "Parity Strategy", versionId: "version-1" },
    market: { symbol: "EUR/USD", timeframe: "1m" },
    idempotencyKey: "a".repeat(64)
};

describe("LegacyReportAdapter", () => {
    let storagePath;
    let db;

    beforeEach(() => {
        storagePath = fs.mkdtempSync(path.join(os.tmpdir(), "corex-report-"));
        db = { hasDbConfig: jest.fn(() => true), query: jest.fn(async () => ({ rowCount: 1 })) };
    });

    afterEach(async () => {
        await fs.promises.rm(storagePath, { recursive: true, force: true });
    });

    test("atomically writes report and full trade CSV, then persists the report row", async () => {
        const adapter = new LegacyReportAdapter({ storagePath, db });
        const writer = await adapter.begin(spec, { userId: "user-1", requestId: "req-1", runtimeId: "run-1" });
        const artifacts = await writer.commit({ netProfit: 25, tradeCount: 1 }, [{
            direction: "long",
            entryPrice: 1.1,
            exitPrice: 1.2,
            entryTime: 1_700_000_000_000,
            exitTime: 1_700_000_060_000,
            profit: 25,
            quantity: 2
        }]);

        expect(artifacts.map((item) => item.type)).toEqual(["report", "trades_csv"]);
        expect(JSON.parse(await fs.promises.readFile(path.join(storagePath, artifacts[0].storageKey), "utf8")).meta.userId).toBe("user-1");
        const csv = await fs.promises.readFile(path.join(storagePath, artifacts[1].storageKey), "utf8");
        expect(csv).toContain("direction,entryPrice,exitPrice");
        expect(csv).toContain("long,1.1,1.2");
        expect(db.query).toHaveBeenCalledTimes(1);
        expect(db.query.mock.calls[0][1][1]).toBe("user-1");
        await expect(writer.commit({ netProfit: 0 }, [])).rejects.toMatchObject({ code: "REPORT_ALREADY_COMMITTED" });
    });

    test("removes written artifacts and rejects when configured database persistence fails", async () => {
        db.query.mockRejectedValueOnce(new Error("database unavailable"));
        const adapter = new LegacyReportAdapter({ storagePath, db });
        const writer = await adapter.begin(spec, { userId: "user-1" });
        await expect(writer.commit({ netProfit: 0 }, [{ profit: 0 }])).rejects.toMatchObject({ code: "PERSIST_FAILED" });
        expect(fs.readdirSync(storagePath)).toEqual([]);
    });

    test("fails closed when database is required but not configured", async () => {
        db.hasDbConfig.mockReturnValue(false);
        const adapter = new LegacyReportAdapter({ storagePath, db, requireDatabase: true });
        const writer = await adapter.begin(spec, { userId: "user-1" });
        await expect(writer.commit({ netProfit: 0 }, [])).rejects.toMatchObject({ code: "PERSIST_FAILED" });
        expect(fs.readdirSync(storagePath)).toEqual([]);
    });

    test("requires authenticated user scope before opening a writer", async () => {
        const adapter = new LegacyReportAdapter({ storagePath, db });
        await expect(adapter.begin(spec, {})).rejects.toMatchObject({ code: "REPORT_USER_REQUIRED" });
    });

    test("allows file-backed reports only when database is optional and unavailable", async () => {
        db.hasDbConfig.mockReturnValue(false);
        const adapter = new LegacyReportAdapter({ storagePath, db, requireDatabase: false });
        const writer = await adapter.begin(spec, { userId: "user-1" });
        const artifacts = await writer.commit({ netProfit: 0 }, []);
        expect(artifacts).toHaveLength(1);
        expect(db.query).not.toHaveBeenCalled();
    });

    test("stores user-scoped ids with a filesystem-safe filename while keeping metadata unchanged", async () => {
        const scopedId = "8bb1780d-977e-4075-8525-312035860760::9ebc7421";
        const adapter = new LegacyReportAdapter({ storagePath, db });
        const writer = await adapter.begin(spec, { userId: "user-1", reportId: scopedId });
        const artifacts = await writer.commit({ netProfit: 0 }, []);

        expect(artifacts[0].storageKey).toBe("8bb1780d-977e-4075-8525-312035860760__9ebc7421.json");
        const persisted = JSON.parse(
            await fs.promises.readFile(path.join(storagePath, artifacts[0].storageKey), "utf8")
        );
        expect(persisted.meta.id).toBe(scopedId);
        expect(writer.getReport().meta.id).toBe(scopedId);
    });

    test("propagates filesystem write failures instead of resolving silently", async () => {
        const blocker = path.join(storagePath, "not-a-directory");
        fs.writeFileSync(blocker, "x", "utf8");
        const adapter = new LegacyReportAdapter({ storagePath: path.join(blocker, "nested"), db });
        const writer = await adapter.begin(spec, { userId: "user-1" });
        await expect(writer.commit({ netProfit: 0 }, [])).rejects.toMatchObject({ code: "PERSIST_FAILED" });
    });
});
