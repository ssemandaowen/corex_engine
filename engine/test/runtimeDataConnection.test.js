"use strict";

const RuntimeLifecycle = require("../core/runtime/RuntimeLifecycle");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const { RuntimeBrokerFactory } = require("corex-broker-contract");
const marketFeed = require("../../packages/corex-market-data/src/MarketFeed");

describe("RuntimeLifecycle account-owned market-data connection", () => {
    let createBroker;
    let provider;
    let resolver;
    let pluginRegistry;
    let lifecycle;
    const runtimeId = "user-data::strategy-data::EURUSD::PAPER::ACCOUNT::account-data";

    beforeEach(() => {
        provider = {
            connect: jest.fn(async () => {}),
            subscribe: jest.fn(async () => {}),
            unsubscribe: jest.fn(async () => {}),
            fetchHistory: jest.fn(async () => []),
            getCapabilities: () => ({
                historical: { supported: true },
                realtime: { supported: true },
                replay: { supported: false }
            }),
            getStatus: () => ({ connected: true }),
            cleanup: jest.fn(async () => {})
        };
        resolver = {
            resolve: jest.fn(async ({ accountId, connectionId, purpose }) => ({
                snapshot: Object.freeze({
                    connectionId, accountId, connectorType: "twelvedata", purpose,
                    settingsVersion: 7, providerManifestVersion: "v1",
                    config: Object.freeze({ wsEnabled: true }), configHash: "safe-hash"
                }),
                credentials: Object.freeze({ apiKey: "private-api-key" })
            }))
        };
        pluginRegistry = {
            getDescriptor: jest.fn(() => ({
                capabilities: { realtime: { supported: true } }
            })),
            create: jest.fn(async (providerId, options) => {
                expect(providerId).toBe("twelvedata");
                expect(options.apiKey).toBe("private-api-key");
                expect(options.sourceId).toBe(runtimeId);
                return provider;
            })
        };
        lifecycle = new RuntimeLifecycle({ connectionResolver: resolver, pluginRegistry });
        createBroker = jest.spyOn(RuntimeBrokerFactory, "createBroker").mockReturnValue({
            initialize: jest.fn(async () => {}),
            onTick: jest.fn(async () => {}),
            destroy: jest.fn(async () => {})
        });
    });

    afterEach(async () => {
        if (RuntimeRegistry.has(runtimeId)) await lifecycle.terminate(runtimeId);
        else if (RuntimeRegistry.isReserved(runtimeId)) {
            const reservation = RuntimeRegistry.getReservation(runtimeId);
            RuntimeRegistry.releaseReservation(reservation.token);
        }
        marketFeed.stop();
        createBroker.mockRestore();
    });

    test("resolves the exact selected connection and attaches a secret-free settings snapshot", async () => {
        const strategy = {
            timeframe: "1m",
            lookback: 10,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        };
        await lifecycle.boot({
            runtimeId,
            strategyInstance: strategy,
            profile: {
                runtimeId, userId: "user-data", accountId: "account-data",
                strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                dataConnectionId: "connection-exact", dataConnectionSettingsVersion: 7
            }
        });

        expect(resolver.resolve).toHaveBeenCalledWith(expect.objectContaining({
            accountId: "account-data", connectionId: "connection-exact", purpose: "data",
            expectedSettingsVersion: 7
        }));
        const entry = RuntimeRegistry.get(runtimeId);
        expect(entry.dataConnectionId).toBe("connection-exact");
        expect(entry.dataProviderSourceId).toBe(runtimeId);
        expect(entry.dataConnectionSnapshot).toMatchObject({
            settingsVersion: 7, configHash: "safe-hash"
        });
        expect(JSON.stringify(entry.dataConnectionSnapshot)).not.toContain("private-api-key");
        expect(provider.fetchHistory).toHaveBeenCalledWith({
            symbol: "EURUSD", interval: "1m", outputsize: 10
        });
        expect(provider.connect).toHaveBeenCalledTimes(1);
        expect(provider.subscribe).toHaveBeenCalledWith(["EURUSD"]);

        expect(await lifecycle.terminate(runtimeId)).toBe(true);
        expect(provider.unsubscribe).toHaveBeenCalledWith(["EURUSD"]);
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("retains provider ownership when cleanup fails and retries it on termination", async () => {
        provider.cleanup.mockRejectedValueOnce(new Error("transport still closing"));
        const strategy = {
            timeframe: "1m", lookback: 1,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        };
        await lifecycle.boot({
            runtimeId, strategyInstance: strategy,
            profile: {
                runtimeId, userId: "user-data", accountId: "account-data",
                strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                dataConnectionId: "connection-exact"
            }
        });

        expect(await lifecycle.terminate(runtimeId)).toBe(false);
        expect(RuntimeRegistry.get(runtimeId)).not.toBeNull();
        expect(RuntimeRegistry.get(runtimeId).dataProvider).toBe(provider);
        expect(RuntimeRegistry.get(runtimeId).actualState).toBe("STOPPING");

        expect(await lifecycle.terminate(runtimeId)).toBe(true);
        expect(RuntimeRegistry.get(runtimeId)).toBeNull();
        expect(provider.cleanup).toHaveBeenCalledTimes(2);
    });

    test("rejects a provider without realtime capability before broker construction", async () => {
        pluginRegistry.getDescriptor.mockReturnValue({
            capabilities: { realtime: { supported: false } }
        });
        await expect(lifecycle.boot({
            runtimeId,
            strategyInstance: {},
            profile: {
                runtimeId, userId: "user-data", accountId: "account-data",
                strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                dataConnectionId: "connection-yahoo"
            }
        })).rejects.toThrow("DATA_PROVIDER_REALTIME_UNSUPPORTED");

        expect(createBroker).not.toHaveBeenCalled();
        expect(RuntimeRegistry.has(runtimeId)).toBe(false);
        expect(RuntimeRegistry.isReserved(runtimeId)).toBe(false);
    });
});
