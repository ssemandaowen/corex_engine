"use strict";

const mockGetSettings = jest.fn(() => ({ maxConcurrentRuntimes: 2 }));
const mockUpdateSettings = jest.fn(() => ({ maxConcurrentRuntimes: 4 }));
const mockGetSystemSettingsForUser = jest.fn(async () => ({ payload: { ui: { accent: "blue" } } }));
const mockUpsertSystemSettingsForUser = jest.fn(async () => true);
const mockGetSystemSettings = jest.fn(async () => ({ payload: { engine: { maxConcurrentRuntimes: 2 } } }));
const mockUpsertSystemSettings = jest.fn(async () => true);
const mockConfigRefresh = jest.fn(async () => ({}));
const mockIntegrationRefresh = jest.fn(async () => ({}));

jest.mock("@core/core/engine", () => ({ getSettings: mockGetSettings, updateSettings: mockUpdateSettings }));
jest.mock("@core/services/pgStore", () => ({
    getSystemSettingsForUser: (...args) => mockGetSystemSettingsForUser(...args),
    upsertSystemSettingsForUser: (...args) => mockUpsertSystemSettingsForUser(...args),
    getSystemSettings: (...args) => mockGetSystemSettings(...args),
    upsertSystemSettings: (...args) => mockUpsertSystemSettings(...args)
}));
jest.mock("@core/services/configService", () => ({ refresh: (...args) => mockConfigRefresh(...args) }));
jest.mock("@core/services/integrationRuntime", () => ({ refresh: (...args) => mockIntegrationRefresh(...args) }));
jest.mock("@events/bus", () => ({ bus: { emit: jest.fn() }, EVENTS: { SYSTEM: { CONFIG_REFRESH: "SYSTEM:CONFIG_REFRESH" } } }));
jest.mock("@core/services/secretsVault", () => ({
    DEFAULT_SECRET_PATHS: [],
    maskSecrets: (value) => value,
    encryptObjectSecrets: jest.fn((value) => value)
}));
jest.mock("@core/services/runtimeService", () => ({}));
jest.mock("@core/services/marketStatus", () => ({ getMarketStatus: jest.fn(() => ({})), marketConnectivityLabel: jest.fn(() => "UNKNOWN") }));
jest.mock("@core/services/broadcaster", () => ({}));
jest.mock("@core/services/postgres", () => ({}));
jest.mock("@core/services/brokerPersistence", () => ({}));
jest.mock("@core/services/healthCheck", () => ({ runHealthCheck: jest.fn(async () => ({})) }));
jest.mock("@utils/logger", () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn(), setLevel: jest.fn() }));
jest.mock("@config/constants", () => ({ MODES: { PAPER: "PAPER", LIVE: "LIVE" }, TIME: { DEFAULT_TIMEFRAMES: ["1m"] } }));
jest.mock("@core/middleware/roleGuard", () => ({
    requireAdmin: (req, res, next) => String(req.user?.role || "").toLowerCase() === "admin"
        ? next()
        : res.status(403).json({ success: false, error: "FORBIDDEN" })
}));
jest.mock("@core/core/runtime/RuntimeRegistry", () => ({}));
jest.mock("@core/services/jobWorkerSupervisor", () => ({}));
jest.mock("@core/services/dataCuller", () => ({}));

const router = require("../routes/systemController");
const patchSettings = router.stack.find((layer) => layer.route?.path === "/settings" && layer.route.methods.patch).route.stack[0].handle;
const legacyUpdate = router.stack.find((layer) => layer.route?.path === "/settings/update" && layer.route.methods.post).route.stack[1].handle;
const getAccountModes = router.stack.find((layer) => layer.route?.path === "/account/modes" && layer.route.methods.get).route.stack[0].handle;
const patchAccountMode = router.stack.find((layer) => layer.route?.path === "/account/mode" && layer.route.methods.patch).route.stack[0].handle;
const getRunSettings = router.stack.find((layer) => layer.route?.path === "/run/settings" && layer.route.methods.get).route.stack[0].handle;
const patchRunSettings = router.stack.find((layer) => layer.route?.path === "/run/settings" && layer.route.methods.patch).route.stack[0].handle;
const patchAccountSettings = router.stack.find((layer) => layer.route?.path === "/account/:mode/settings" && layer.route.methods.patch).route.stack[0].handle;
const resetAccount = router.stack.find((layer) => layer.route?.path === "/account/:mode/reset" && layer.route.methods.post).route.stack[0].handle;

function makeReqRes({ user = { sub: "user-a", role: "user" }, body = {}, params = {}, query = {} } = {}) {
    const result = { status: 200, body: null };
    const req = { user, body, params, query };
    const res = {
        status(code) { result.status = code; return this; },
        json(value) { result.body = value; return this; }
    };
    return { req, res, result };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockGetSettings.mockReturnValue({ maxConcurrentRuntimes: 2 });
    mockUpdateSettings.mockReturnValue({ maxConcurrentRuntimes: 4 });
    mockGetSystemSettingsForUser.mockResolvedValue({ payload: { ui: { accent: "blue" } } });
    mockGetSystemSettings.mockResolvedValue({ payload: { engine: { maxConcurrentRuntimes: 2 } } });
});

describe("system settings tenant and role boundaries", () => {
    test("rejects a normal user's attempt to mutate process-wide engine settings", async () => {
        const { req, res, result } = makeReqRes({ body: { settings: { maxConcurrentRuntimes: 4 } } });
        await patchSettings(req, res);

        expect(result.status).toBe(403);
        expect(result.body.error).toBe("ADMIN_REQUIRED");
        expect(mockUpdateSettings).not.toHaveBeenCalled();
        expect(mockUpsertSystemSettings).not.toHaveBeenCalled();
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
    });

    test("persists UI preferences only to the authenticated user's settings without refreshing global runtime", async () => {
        const { req, res, result } = makeReqRes({ body: { settings: { ui: { theme: "dark" } } } });
        await patchSettings(req, res);

        expect(result.status).toBe(200);
        expect(mockGetSettings).toHaveBeenCalled();
        expect(mockUpdateSettings).not.toHaveBeenCalled();
        expect(mockUpsertSystemSettingsForUser).toHaveBeenCalledWith("user-a", {
            ui: { accent: "blue", theme: "dark" }
        });
        expect(mockUpsertSystemSettings).not.toHaveBeenCalled();
        expect(mockConfigRefresh).not.toHaveBeenCalled();
        expect(mockIntegrationRefresh).not.toHaveBeenCalled();
    });

    test("persists admin engine settings globally rather than under the admin's personal row", async () => {
        const { req, res, result } = makeReqRes({
            user: { sub: "admin-a", role: "admin" },
            body: { settings: { engine: { maxConcurrentRuntimes: 4 } } }
        });
        await patchSettings(req, res);

        expect(result.status).toBe(200);
        expect(mockUpdateSettings).toHaveBeenCalledWith({ maxConcurrentRuntimes: 4 });
        expect(mockUpsertSystemSettings).toHaveBeenCalledWith({ engine: { maxConcurrentRuntimes: 4 } });
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
        expect(mockConfigRefresh).toHaveBeenCalled();
        expect(mockIntegrationRefresh).toHaveBeenCalled();
    });

    test("does not pretend the legacy process-local settings endpoint persisted anything", async () => {
        const { req, res, result } = makeReqRes({ user: { sub: "admin-a", role: "admin" } });
        await legacyUpdate(req, res);
        expect(result.status).toBe(410);
        expect(result.body.error).toBe("SETTINGS_UPDATE_DEPRECATED");
    });

    test("reports PAPER only and explains why LIVE is disabled", async () => {
        mockGetSystemSettingsForUser.mockResolvedValueOnce({
            payload: { ui: { activeAccountMode: "live" } }
        });
        const { req, res, result } = makeReqRes();

        await getAccountModes(req, res);

        expect(result.status).toBe(200);
        expect(result.body.payload).toMatchObject({
            active: "paper",
            available: ["paper"],
            disabled: [{ mode: "live", reasonCode: "LIVE_EXECUTION_DISABLED" }]
        });
    });

    test("rejects selecting LIVE account mode without persisting it", async () => {
        const { req, res, result } = makeReqRes({ body: { mode: "LIVE" } });

        await patchAccountMode(req, res);

        expect(result.status).toBe(409);
        expect(result.body.error).toBe("LIVE_EXECUTION_DISABLED");
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
    });

    test("run settings always expose PAPER only even when old persisted settings contain LIVE", async () => {
        mockGetSystemSettingsForUser.mockResolvedValueOnce({
            payload: { run: { modes: ["PAPER", "LIVE"], defaultMode: "LIVE", timeframes: ["1m", "5m"], defaultTimeframe: "5m" } }
        });
        const { req, res, result } = makeReqRes();

        await getRunSettings(req, res);

        expect(result.status).toBe(200);
        expect(result.body.payload.modes).toEqual(["PAPER"]);
        expect(result.body.payload.defaultMode).toBe("PAPER");
        expect(result.body.payload.disabledModes).toEqual([
            { mode: "LIVE", reasonCode: "LIVE_EXECUTION_DISABLED" }
        ]);
        expect(result.body.payload.defaultTimeframe).toBe("5m");
    });

    test("rejects LIVE in persisted run mode configuration", async () => {
        const { req, res, result } = makeReqRes({
            body: { settings: { modes: ["PAPER", "LIVE"] } }
        });

        await patchRunSettings(req, res);

        expect(result.status).toBe(409);
        expect(result.body.error).toBe("LIVE_EXECUTION_DISABLED");
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
    });

    test("rejects LIVE default mode even when modes are omitted", async () => {
        const { req, res, result } = makeReqRes({
            body: { settings: { defaultMode: "LIVE" } }
        });

        await patchRunSettings(req, res);

        expect(result.status).toBe(409);
        expect(result.body.error).toBe("LIVE_EXECUTION_DISABLED");
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
    });

    test("rejects LIVE in the legacy allowedModes field", async () => {
        const { req, res, result } = makeReqRes({
            body: { settings: { allowedModes: ["PAPER", "LIVE"] } }
        });

        await patchRunSettings(req, res);

        expect(result.status).toBe(409);
        expect(result.body.error).toBe("LIVE_EXECUTION_DISABLED");
        expect(mockUpsertSystemSettingsForUser).not.toHaveBeenCalled();
    });

    test("removes stale legacy allowedModes when run settings are saved", async () => {
        mockGetSystemSettingsForUser.mockResolvedValueOnce({
            payload: { run: { allowedModes: ["PAPER", "LIVE"], timeframes: ["1m"] } }
        });
        const { req, res, result } = makeReqRes({
            body: { settings: { defaultTimeframe: "1m" } }
        });

        await patchRunSettings(req, res);

        expect(result.status).toBe(200);
        const persisted = mockUpsertSystemSettingsForUser.mock.calls[0][1];
        expect(persisted.run).not.toHaveProperty("allowedModes");
        expect(persisted.run.modes).toEqual(["PAPER"]);
        expect(persisted.run.defaultMode).toBe("PAPER");
    });

    test("rejects LIVE broker settings and reset operations", async () => {
        const settings = makeReqRes({ params: { mode: "live" }, body: { cash: 1000 } });
        await patchAccountSettings(settings.req, settings.res);
        expect(settings.result.status).toBe(409);
        expect(settings.result.body.error).toBe("LIVE_EXECUTION_DISABLED");

        const reset = makeReqRes({ params: { mode: "live" }, body: { initialCash: 1000 } });
        await resetAccount(reset.req, reset.res);
        expect(reset.result.status).toBe(409);
        expect(reset.result.body.error).toBe("LIVE_EXECUTION_DISABLED");
    });
});
