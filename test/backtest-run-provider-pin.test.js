"use strict";

jest.mock("@core/services/postgres", () => ({
    query: jest.fn().mockResolvedValue({ rows: [{ script_body: "class TestStrategy {}", runtime_params: {} }] })
}));

jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() })
}));

jest.mock("@core/core/runtime/SymbolBinder", () => ({
    bindSymbol: jest.fn(() => ({ canonical: "AAPL" })),
    rescopeStrategy: jest.fn()
}));

jest.mock("corex-strategy-engine", () => ({
    resolveParams: jest.fn(() => ({ params: {}, errors: [], warnings: [] }))
}));

jest.mock("@core/core/loader/StrategyLoader", () => ({
    instantiateFromSource: jest.fn(async () => ({
        schema: {},
        symbols: ["AAPL"],
        updateParams: jest.fn()
    }))
}));

jest.mock("@core/services/backtestRunner", () => ({
    runEngineBacktest: jest.fn(async () => ({ report: { meta: { id: "report-1" }, performance: {} } }))
}));

jest.mock("@core/services/connectionRuntimeResolver", () => jest.fn().mockImplementation(() => ({
    resolve: jest.fn()
})));

jest.mock("../engine/adapters/backtest/backtestSelection", () => ({
    resolvePinnedProvider: jest.fn()
}));

jest.mock("@data", () => ({
    providerPluginRegistry: {
        getDescriptor: jest.fn(() => ({ capabilities: { historical: { supported: true } } })),
        create: jest.fn()
    }
}));

const backtestRun = require("../engine/workers/jobs/backtestRun");
const { resolvePinnedProvider } = require("../engine/adapters/backtest/backtestSelection");
const { providerPluginRegistry } = require("@data");
const { runEngineBacktest } = require("@core/services/backtestRunner");

describe("backtest worker pinned provider composition", () => {
    beforeEach(() => jest.clearAllMocks());

    test("resolves exact pin, constructs provider, passes it to the package runner and cleans it up", async () => {
        const provider = {
            connect: jest.fn().mockResolvedValue(),
            fetchHistory: jest.fn(),
            cleanup: jest.fn().mockResolvedValue()
        };
        providerPluginRegistry.create.mockResolvedValue(provider);
        resolvePinnedProvider.mockResolvedValue({
            snapshot: {
                config: { baseUrl: "https://api.example.invalid" },
                settingsVersion: 7,
                        manifestVersion: "1.0.0",
                configHash: "a".repeat(64)
            },
            credentials: { apiKey: "secret-in-memory-only" }
        });

        const job = {
            id: "job-42",
            userId: "user-1",
            payload: {
                userId: "user-1",
                strategyId: "user-1::TestStrategy",
                params: {},
                options: {
                    symbol: "AAPL",
                    interval: "1d",
                    initialCapital: 10000,
                    providerPin: {
                        accountId: "account-1",
                        connectionId: "connection-1",
                        settingsVersion: 7,
                        manifestVersion: "1.0.0",
                        providerId: "yahoo",
                        settingsHash: "a".repeat(64),
                        options: {}
                    }
                }
            }
        };
        const ctx = {
            emitProgress: jest.fn().mockResolvedValue(),
            isAbortRequested: jest.fn(() => false),
            signal: new AbortController().signal
        };

        await backtestRun.run(job, ctx);

        expect(resolvePinnedProvider).toHaveBeenCalledWith(expect.objectContaining({
            pin: job.payload.options.providerPin
        }));
        expect(providerPluginRegistry.create).toHaveBeenCalledWith("yahoo", expect.objectContaining({
            baseUrl: "https://api.example.invalid",
            apiKey: "secret-in-memory-only",
            sourceId: "backtest:job-42"
        }));
        expect(provider.connect).toHaveBeenCalledTimes(1);
        expect(runEngineBacktest).toHaveBeenCalledWith(expect.objectContaining({
            instance: expect.any(Object),
            sourceHash: expect.stringMatching(/^[a-f0-9]{64}$/),
            options: expect.objectContaining({
                dataProvider: provider,
                providerId: "yahoo",
                dataConnectionId: "connection-1",
                dataConnectionSettingsVersion: 7,
                providerSettingsHash: "a".repeat(64)
            })
        }));
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("does not fall back to the global provider if pinned provider resolution fails", async () => {
        resolvePinnedProvider.mockRejectedValue(Object.assign(new Error("pinned revision unavailable"), {
            code: "CONNECTION_SETTINGS_VERSION_UNAVAILABLE"
        }));
        const job = {
            id: "job-43",
            userId: "user-1",
            payload: {
                userId: "user-1",
                strategyId: "user-1::TestStrategy",
                options: {
                    symbol: "AAPL",
                    interval: "1d",
                    initialCapital: 10000,
                    providerPin: {
                        accountId: "account-1",
                        connectionId: "connection-1",
                        settingsVersion: 7,
                        manifestVersion: "1.0.0",
                        providerId: "yahoo",
                        settingsHash: "a".repeat(64),
                        options: {}
                    }
                }
            }
        };
        const ctx = {
            emitProgress: jest.fn().mockResolvedValue(),
            isAbortRequested: jest.fn(() => false),
            signal: new AbortController().signal
        };

        await expect(backtestRun.run(job, ctx)).rejects.toThrow("pinned revision unavailable");
        expect(runEngineBacktest).not.toHaveBeenCalled();
        expect(providerPluginRegistry.create).not.toHaveBeenCalled();
    });
});
