"use strict";

jest.mock("@data", () => ({
    MarketFeed: {
        setDeps: jest.fn(),
        stop: jest.fn(),
        subscribe: jest.fn(),
        unsubscribe: jest.fn()
    },
    DataProviderFactory: { fetchHistorical: jest.fn(async () => []) },
    registerAccountConnectorSchemas: jest.fn(),
    providerPluginRegistry: {}
}));

jest.mock("../../packages/corex-gateway/index.js", () => ({
    RiskGateway: { setRiskEngine: jest.fn(), setExecutionAuthority: jest.fn() },
    SocketXServer: { setAuthVerifier: jest.fn() }
}));

jest.mock("../../packages/corex-auth/index.js", () => ({ verifyToken: jest.fn() }));

jest.mock("corex-broker-contract", () => ({
    BaseBroker: { setRiskValidator: jest.fn() }
}));

jest.mock("@core/core/pipeline/SignalGenerationEngine", () => ({}));
jest.mock("@core/core/pipeline/SignalProcessingEngine", () => ({ validateForCommand: jest.fn() }));
jest.mock("@core/core/pipeline/SignalExecutionEngine", () => ({
    updateSettings: jest.fn(),
    getMetrics: jest.fn(() => ({}))
}));
jest.mock("@core/core/pipeline/SocketXRiskEngine", () => ({}));

jest.mock("@core/core/lifecycle/ComponentLifecycle", () => ({
    ComponentLifecycle: class { transition() {} },
    STATES: { INITIALIZING: "INITIALIZING", RUNNING: "RUNNING", STOPPING: "STOPPING", STOPPED: "STOPPED" }
}));

const engineModule = require("../core/engine");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const RuntimeLifecycle = require("../core/runtime/RuntimeLifecycle");
const { MarketFeed } = require("@data");

const enginePrototype = Object.getPrototypeOf(engineModule);

function makeEngineContext() {
    const cleared = [];
    const context = {
        status: "RUNNING",
        lifecycle: { transition: jest.fn() },
        strategyRecoveryStates: new Map([
            ["r1", { attempts: 1, timer: { id: "timer-1" } }]
        ]),
        recoveryInFlight: new Set(["r1"]),
        recoveryStopping: new Set(["r1"]),
        strategyCrashCounters: { clear: jest.fn() },
        cleared,
        _clearRecovery(id) {
            const recovery = context.strategyRecoveryStates.get(id);
            if (recovery?.timer) cleared.push(recovery.timer.id);
            context.strategyRecoveryStates.delete(id);
        }
    };
    return context;
}

describe("engine.stop() runtime shutdown (R2)", () => {
    afterEach(() => jest.restoreAllMocks());

    test("terminates every registered runtime, clears recovery, and is idempotent", async () => {
        const context = makeEngineContext();
        jest.spyOn(RuntimeRegistry, "registeredEntries").mockReturnValue([
            { runtimeId: "r1" },
            { runtimeId: "r2" }
        ]);
        jest.spyOn(RuntimeRegistry, "parkedReservations").mockReturnValue([
            { runtimeId: "r3" }
        ]);
        const terminate = jest.spyOn(RuntimeLifecycle.prototype, "terminate")
            .mockResolvedValue(true);

        await enginePrototype.stop.call(context);

        expect(terminate.mock.calls.map(([id]) => id).sort()).toEqual(["r1", "r2", "r3"]);
        expect(MarketFeed.stop).toHaveBeenCalled();
        expect(context.cleared).toEqual(["timer-1"]);
        expect(context.strategyRecoveryStates.size).toBe(0);
        expect(context.recoveryInFlight.size).toBe(0);
        expect(context.recoveryStopping.size).toBe(0);
        expect(context.status).toBe("IDLE");

        await enginePrototype.stop.call(context);
        expect(terminate).toHaveBeenCalledTimes(3);
    });
});
