"use strict";

const mockQuery = jest.fn();
jest.mock("@core/services/postgres", () => ({ query: (...args) => mockQuery(...args) }));
jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ warn: jest.fn(), error: jest.fn(), info: jest.fn() }),
}));

const service = require("../services/userEngineSettingsService");

describe("UserEngineSettingsService schema and validation", () => {
    beforeEach(() => mockQuery.mockReset());

    test("exposes a versioned user-scoped schema and marks unused values as persisted-only", () => {
        const schema = service.getSchema();
        expect(schema.schemaVersion).toBe(1);
        expect(schema.scope).toBe("user");
        expect(schema.fields.find((field) => field.key === "maxConcurrentStrategies"))
            .toMatchObject({ mutability: "editable", operationalStatus: "PERSISTED_ONLY", applyPolicy: "NOT_WIRED" });
        expect(schema.fields.find((field) => field.key === "riskMaxDailyLossPct"))
            .toMatchObject({ mutability: "read-only", operationalStatus: "DEPRECATED_NOT_ENFORCED" });
        expect(schema.fields.find((field) => field.key === "notifications"))
            .toMatchObject({ mutability: "legacy", operationalStatus: "PERSISTED_ONLY" });
    });

    test.each([
        [{ maxConcurrentStrategies: 0 }, "MAX_CONCURRENT_STRATEGIES_RANGE"],
        [{ defaultPaperBalance: 0 }, "DEFAULT_PAPER_BALANCE_RANGE"],
        [{ defaultTimeframe: "2m" }, "DEFAULT_TIMEFRAME_UNSUPPORTED"],
        [{ defaultMode: "LIVE" }, "DEFAULT_MODE_UNAVAILABLE"],
        [{ notifications: [] }, "NOTIFICATIONS_OBJECT_REQUIRED"],
        [{ unknownSetting: true }, "USER_ENGINE_SETTINGS_UNKNOWN_FIELDS"],
    ])("rejects invalid user settings patches", async (patch, code) => {
        await expect(service.update("user-1", patch)).rejects.toThrow(code);
        expect(mockQuery).not.toHaveBeenCalled();
    });

    test("preserves deprecated risk fields instead of accepting them as active settings", async () => {
        const row = {
            user_id: "user-1",
            max_concurrent_strategies: 3,
            default_paper_balance: "100000",
            default_timeframe: "1m",
            default_mode: "PAPER",
            risk_max_daily_loss_pct: "12.00",
            risk_max_position_pct: "3.00",
            notifications_json: {},
        };
        mockQuery
            .mockResolvedValueOnce({ rows: [row] })
            .mockResolvedValueOnce({ rows: [{ ...row, max_concurrent_strategies: 5 }] });

        const result = await service.update("user-1", {
            maxConcurrentStrategies: 5,
            riskMaxDailyLossPct: 1,
            riskMaxPositionPct: 1,
        });

        const [, values] = mockQuery.mock.calls[1];
        expect(values[5]).toBe(12);
        expect(values[6]).toBe(3);
        expect(result.riskMaxDailyLossPct).toBe(12);
        expect(result.riskMaxPositionPct).toBe(3);
    });
});
