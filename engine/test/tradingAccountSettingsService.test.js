"use strict";

const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockConnect = jest.fn(async () => ({
    query: mockClientQuery,
    release: mockRelease,
}));

const mockDbQuery = jest.fn();
jest.mock("@core/services/postgres", () => ({
    query: (...args) => mockDbQuery(...args),
    getPool: () => ({ connect: (...args) => mockConnect(...args) }),
    hasDbConfig: () => true,
}));

const service = require("../services/tradingAccountSettingsService");

describe("TradingAccountSettingsService", () => {
    beforeEach(() => {
        mockClientQuery.mockReset();
        mockRelease.mockReset();
        mockConnect.mockClear();
        mockDbQuery.mockReset();
    });

    test("returns a typed engine-default profile when the account has no saved settings", async () => {
        mockDbQuery.mockResolvedValue({ rows: [] });
        const result = await service.get("acct-1");
        expect(result).toMatchObject({
            schemaVersion: 1,
            settingsVersion: 0,
            values: { maxDrawdownPct: 10 },
            effective: { maxDrawdownPct: 10, applyPolicy: "NEXT_RUNTIME" },
            provenance: { maxDrawdownPct: "ENGINE_DEFAULT" },
        });
        expect(result.schema[0]).toMatchObject({
            key: "maxDrawdownPct",
            scope: "account",
            type: "number",
            unit: "percent",
            applyPolicy: "next-runtime",
            mutability: "editable",
        });
    });

    test("rejects unknown settings and invalid drawdown thresholds before opening a transaction", async () => {
        await expect(service.update("acct-1", { arbitraryJson: true }, 0))
            .rejects.toThrow("ACCOUNT_SETTINGS_UNKNOWN_FIELDS");
        await expect(service.update("acct-1", { maxDrawdownPct: 0 }, 0))
            .rejects.toThrow("MAX_DRAWDOWN_PCT_RANGE");
        expect(mockConnect).not.toHaveBeenCalled();
    });

    test("updates account risk settings with an expected version and returns the persisted revision", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [], rowCount: 1 };
            if (sql.includes("FROM trading_accounts")) return { rows: [{ account_id: "acct-1", status: "active" }] };
            if (sql.includes("FROM trading_account_settings")) return { rows: [{ settings_version: 2 }] };
            if (sql.includes("INSERT INTO trading_account_settings")) return { rows: [], rowCount: 1 };
            return { rows: [], rowCount: 1 };
        });
        mockDbQuery.mockResolvedValue({
            rows: [{
                schema_version: 1,
                settings_version: 3,
                max_drawdown_pct: "6.50",
                updated_at: "2026-12-14T00:00:00.000Z",
            }],
        });

        const result = await service.update("acct-1", { maxDrawdownPct: 6.5 }, 2);
        expect(result).toMatchObject({
            schemaVersion: 1,
            settingsVersion: 3,
            values: { maxDrawdownPct: 6.5 },
            provenance: { maxDrawdownPct: "ACCOUNT_SETTING" },
        });
        const calls = mockClientQuery.mock.calls;
        expect(calls[0][0]).toBe("BEGIN");
        expect(calls.some(([sql, values]) =>
            sql.includes("INSERT INTO trading_account_settings")
            && values[0] === "acct-1"
            && values[2] === 3
            && values[3] === 6.5
        )).toBe(true);
        expect(calls.at(-1)[0]).toBe("COMMIT");
        expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    test("rejects stale settings writes and rolls back", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [], rowCount: 1 };
            if (sql.includes("FROM trading_accounts")) return { rows: [{ account_id: "acct-1", status: "active" }] };
            if (sql.includes("FROM trading_account_settings")) return { rows: [{ settings_version: 4 }] };
            return { rows: [], rowCount: 1 };
        });

        await expect(service.update("acct-1", { maxDrawdownPct: 6 }, 2))
            .rejects.toMatchObject({
                code: "ACCOUNT_SETTINGS_VERSION_CONFLICT",
                expectedSettingsVersion: 2,
                currentSettingsVersion: 4,
            });
        expect(mockClientQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO trading_account_settings"))).toBe(false);
        expect(mockClientQuery.mock.calls.at(-1)[0]).toBe("ROLLBACK");
        expect(mockRelease).toHaveBeenCalledTimes(1);
    });

    test("refuses to edit archived accounts", async () => {
        mockClientQuery.mockImplementation(async (sql) => {
            if (sql === "BEGIN" || sql === "ROLLBACK") return { rows: [], rowCount: 1 };
            if (sql.includes("FROM trading_accounts")) return { rows: [{ account_id: "acct-1", status: "archived" }] };
            return { rows: [], rowCount: 1 };
        });
        await expect(service.update("acct-1", { maxDrawdownPct: 6 }, 0))
            .rejects.toMatchObject({ code: "ACCOUNT_NOT_ACTIVE" });
        expect(mockClientQuery.mock.calls.at(-1)[0]).toBe("ROLLBACK");
    });
});
