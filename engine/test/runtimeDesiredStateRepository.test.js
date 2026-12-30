"use strict";

const RuntimeDesiredStateRepository = require("../services/runtimeDesiredStateRepository");

function buildDb({ configured = true, queryImpl } = {}) {
    return {
        hasDbConfig: jest.fn(() => configured),
        query: jest.fn(queryImpl || (async () => ({ rows: [], rowCount: 1 })))
    };
}

const runtime = {
    runtimeId: "user::strategy::EURUSD::PAPER::ACCOUNT::acct",
    strategyName: "strategy",
    userId: "user",
    accountId: "acct",
    symbol: "EURUSD",
    mode: "PAPER",
    params: { period: 14 }
};

describe("RuntimeDesiredStateRepository", () => {
    test("persists selected connection ID and pinned settings version without credentials", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.save({
            ...runtime,
            dataConnectionId: "conn-1",
            dataConnectionSettingsVersion: 9,
            riskSettingsSnapshot: { schemaVersion: 1, settingsVersion: 4, maxDrawdownPct: 6.5 },
            riskInitialAllocation: 25000
        });

        const [sql, values] = db.query.mock.calls[0];
        expect(sql).toContain("data_connection_id");
        expect(sql).toContain("data_connection_settings_version");
        expect(sql).toContain("data_connection_mode = 'PINNED'");
        expect(sql).toContain("risk_initial_allocation = EXCLUDED.risk_initial_allocation");
        expect(values).toEqual([
            runtime.runtimeId, "user", "acct", "strategy", "EURUSD", "PAPER",
            JSON.stringify({ period: 14 }), "conn-1", 9, 1, 4, 6.5, 25000
        ]);
        expect(JSON.stringify(values)).not.toMatch(/apiKey|token|secret/i);
    });

    test("rejects selected-connection persistence when the database is unavailable", async () => {
        const db = buildDb({ configured: false });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.save({
            ...runtime,
            dataConnectionId: "conn-1",
            dataConnectionSettingsVersion: 9
        })).rejects.toMatchObject({ code: "RUNTIME_PERSISTENCE_REQUIRED" });
        expect(db.query).not.toHaveBeenCalled();
    });

    test("records an explicit LEGACY mode when no provider connection is selected", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.save(runtime);

        const [sql, values] = db.query.mock.calls[0];
        expect(sql).toContain("data_connection_mode = 'LEGACY'");
        expect(sql).toContain("data_connection_id = NULL");
        expect(values).toHaveLength(11);
    });

    test("falls back to the pre-036 legacy SQL only when the new columns are absent", async () => {
        let attempts = 0;
        const db = buildDb({
            queryImpl: async () => {
                attempts += 1;
                if (attempts === 1) {
                    const error = new Error('column "data_connection_mode" does not exist');
                    error.code = "42703";
                    throw error;
                }
                return { rows: [], rowCount: 1 };
            }
        });
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.save(runtime);

        expect(db.query).toHaveBeenCalledTimes(2);
        expect(db.query.mock.calls[0][0]).toContain("data_connection_mode");
        expect(db.query.mock.calls[1][0]).not.toContain("data_connection_id");
    });

    test("requires a valid pinned settings version for explicit connections", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.save({
            ...runtime,
            dataConnectionId: "conn-1",
            dataConnectionSettingsVersion: null
        })).rejects.toMatchObject({ code: "DATA_CONNECTION_SETTINGS_VERSION_REQUIRED" });
        expect(db.query).not.toHaveBeenCalled();
    });

    test("turns a missing migration column into an explicit fail-closed error", async () => {
        const db = buildDb({
            queryImpl: async () => {
                const error = new Error('column "data_connection_id" does not exist');
                error.code = "42703";
                throw error;
            }
        });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.save({
            ...runtime,
            dataConnectionId: "conn-1",
            dataConnectionSettingsVersion: 9
        })).rejects.toMatchObject({ code: "RUNTIME_CONNECTION_PERSISTENCE_SCHEMA_REQUIRED" });
    });

    test("reads active runtime connection metadata compatibly before the new columns exist", async () => {
        const db = buildDb({
            queryImpl: async () => ({
                rows: [{
                    runtime_id: runtime.runtimeId,
                    data_connection_id: "conn-1",
                    data_connection_settings_version: "9",
                    data_connection_mode: "PINNED"
                }]
            })
        });
        const repository = new RuntimeDesiredStateRepository({ db });

        const rows = await repository.listActive();

        expect(db.query.mock.calls[0][0]).toContain("to_jsonb(runtime_row)");
        expect(rows[0]).toMatchObject({
            data_connection_id: "conn-1",
            data_connection_settings_version: 9,
            data_connection_mode: "PINNED",
            risk_schema_version: 1,
            risk_settings_version: 0,
            risk_max_drawdown_pct: 10,
            risk_initial_allocation: 100000
        });
    });

    test("keeps legacy runtime rows explicitly unbound", async () => {
        const db = buildDb({
            queryImpl: async () => ({ rows: [{ runtime_id: runtime.runtimeId }] })
        });
        const repository = new RuntimeDesiredStateRepository({ db });

        const rows = await repository.listActive();

        expect(rows[0].data_connection_id).toBeNull();
        expect(rows[0].data_connection_settings_version).toBeNull();
        expect(rows[0].data_connection_mode).toBeNull();
    });

    test("loads persistent state by runtime ID and owning user", async () => {
        const state = { count: 7 };
        const db = buildDb({
            queryImpl: async (_sql, params) => ({
                rows: params[0] === runtime.runtimeId && params[1] === "user"
                    ? [{ runtime_state_data: state }]
                    : []
            })
        });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.loadRuntimeState(runtime.runtimeId, "user")).resolves.toEqual(state);
        await expect(repository.loadRuntimeState(runtime.runtimeId, "other-user")).resolves.toBeNull();
        expect(db.query).toHaveBeenNthCalledWith(
            1,
            expect.stringContaining("WHERE runtime_id = $1 AND user_id = $2"),
            [runtime.runtimeId, "user"]
        );
        expect(db.query).toHaveBeenNthCalledWith(
            2,
            expect.stringContaining("WHERE runtime_id = $1 AND user_id = $2"),
            [runtime.runtimeId, "other-user"]
        );
    });

    test("saves persistent state only to the matching runtime and user", async () => {
        const db = buildDb({ queryImpl: async () => ({ rowCount: 1 }) });
        const repository = new RuntimeDesiredStateRepository({ db });
        const state = { count: 9 };

        await expect(repository.saveRuntimeState(runtime.runtimeId, "user", state)).resolves.toBe(true);
        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("WHERE runtime_id = $2 AND user_id = $3"),
            [JSON.stringify(state), runtime.runtimeId, "user"]
        );
    });

    test("fails persistent state writes when the runtime owner row is missing", async () => {
        const db = buildDb({ queryImpl: async () => ({ rowCount: 0 }) });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.saveRuntimeState(runtime.runtimeId, "other-user", { count: 1 }))
            .rejects.toMatchObject({ code: "RUNTIME_STATE_PERSISTENCE_TARGET_MISSING" });
    });

    test("marks the desired runtime state stopped", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.markStopped(runtime.runtimeId);

        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("actual_state = 'STOPPED'"),
            [runtime.runtimeId]
        );
    });

    test("marks a group of runtime desired states STOPPED in one database update", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.markStoppedMany([runtime.runtimeId, "runtime-2", runtime.runtimeId]);

        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("actual_state = 'STOPPED'"),
            [[runtime.runtimeId, "runtime-2"]]
        );
    });

    test("marks a missing runtime STOPPED only for its owning user and returns the affected count", async () => {
        const db = buildDb({ queryImpl: async () => ({ rowCount: 1 }) });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.markStoppedManyForUser([runtime.runtimeId], "user")).resolves.toBe(1);

        expect(db.query).toHaveBeenCalledWith(
            expect.stringContaining("AND user_id = $2"),
            [[runtime.runtimeId], "user"]
        );
    });

    test("does not issue a write for an empty stopped-runtime set", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await repository.markStoppedMany([]);

        expect(db.query).not.toHaveBeenCalled();
    });

    test.each(["UNRESOLVED", "LEGACY"])("reconciles only active %s rows", async (mode) => {
        const db = buildDb({ queryImpl: async () => ({ rowCount: 1 }) });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.markUnpinnedActiveStopped(runtime.runtimeId, mode)).resolves.toBe(true);

        const [sql, values] = db.query.mock.calls[0];
        expect(sql).toContain("actual_state = 'STOPPED'");
        expect(sql).toContain("actual_state = 'ACTIVE'");
        expect(sql).toContain("data_connection_mode = $2");
        expect(values).toEqual([runtime.runtimeId, mode]);
    });

    test("does not reconcile pinned or unknown modes", async () => {
        const db = buildDb();
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.markUnpinnedActiveStopped(runtime.runtimeId, "PINNED"))
            .rejects.toThrow("Only UNRESOLVED or LEGACY runtime rows can be reconciled");
        expect(db.query).not.toHaveBeenCalled();
    });

    test("reports when an unpinned row was already changed", async () => {
        const db = buildDb({ queryImpl: async () => ({ rowCount: 0 }) });
        const repository = new RuntimeDesiredStateRepository({ db });

        await expect(repository.markUnpinnedActiveStopped(runtime.runtimeId, "UNRESOLVED"))
            .resolves.toBe(false);
    });
});
