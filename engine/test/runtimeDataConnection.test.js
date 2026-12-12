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
    const secondRuntimeId = "user-two::strategy-two::EURUSD::PAPER::ACCOUNT::account-two";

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
        for (const id of [runtimeId, secondRuntimeId]) {
            if (RuntimeRegistry.has(id)) await lifecycle.terminate(id);
            else if (RuntimeRegistry.isReserved(id)) {
                const reservation = RuntimeRegistry.getReservation(id);
                RuntimeRegistry.releaseReservation(reservation.token);
            }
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
        expect(provider.fetchHistory).toHaveBeenCalledWith(expect.objectContaining({
            symbol: "EURUSD", interval: "1m", outputsize: 10,
            signal: expect.any(AbortSignal)
        }));
        expect(provider.connect).toHaveBeenCalledTimes(1);
        expect(provider.subscribe).toHaveBeenCalledWith(["EURUSD"]);

        expect(await lifecycle.terminate(runtimeId)).toBe(true);
        expect(provider.unsubscribe).toHaveBeenCalledWith(["EURUSD"]);
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("isolates concurrent runtimes using separate connections of the same provider", async () => {
        const secondProvider = {
            connect: jest.fn(async () => {}),
            subscribe: jest.fn(async () => {}),
            unsubscribe: jest.fn(async () => {}),
            fetchHistory: jest.fn(async () => []),
            getCapabilities: () => ({ realtime: { supported: true } }),
            getStatus: () => ({ connected: true }),
            cleanup: jest.fn(async () => {})
        };
        pluginRegistry.create.mockImplementation(async (providerId, options) => {
            expect(providerId).toBe("twelvedata");
            return options.sourceId === runtimeId ? provider : secondProvider;
        });
        createBroker.mockImplementation(() => ({
            initialize: jest.fn(async () => {}),
            onTick: jest.fn(async () => {}),
            destroy: jest.fn(async () => {})
        }));
        const makeStrategy = () => ({
            timeframe: "1m", lookback: 5,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        });
        const firstStrategy = makeStrategy();
        const secondStrategy = makeStrategy();

        await Promise.all([
            lifecycle.boot({
                runtimeId, strategyInstance: firstStrategy,
                profile: {
                    runtimeId, userId: "user-data", accountId: "account-data",
                    strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                    dataConnectionId: "connection-one", dataConnectionSettingsVersion: 7
                }
            }),
            lifecycle.boot({
                runtimeId: secondRuntimeId, strategyInstance: secondStrategy,
                profile: {
                    runtimeId: secondRuntimeId, userId: "user-two", accountId: "account-two",
                    strategyName: "strategy-two", mode: "PAPER", symbol: "EURUSD",
                    dataConnectionId: "connection-two", dataConnectionSettingsVersion: 3
                }
            })
        ]);

        const firstEntry = RuntimeRegistry.get(runtimeId);
        const secondEntry = RuntimeRegistry.get(secondRuntimeId);
        expect(firstEntry.dataConnectionId).toBe("connection-one");
        expect(secondEntry.dataConnectionId).toBe("connection-two");
        expect(firstEntry.dataProvider).toBe(provider);
        expect(secondEntry.dataProvider).toBe(secondProvider);
        expect(firstEntry.dataProvider).not.toBe(secondEntry.dataProvider);
        expect(provider.subscribe).toHaveBeenCalledWith(["EURUSD"]);
        expect(secondProvider.subscribe).toHaveBeenCalledWith(["EURUSD"]);

        expect(await lifecycle.terminate(runtimeId)).toBe(true);
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
        expect(secondProvider.cleanup).not.toHaveBeenCalled();
        expect(RuntimeRegistry.get(secondRuntimeId).dataProvider).toBe(secondProvider);

        expect(await lifecycle.terminate(secondRuntimeId)).toBe(true);
        expect(secondProvider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("routes concurrent runtimes on different provider plugins by source identity", async () => {
        const secondProvider = {
            connect: jest.fn(async () => {}),
            subscribe: jest.fn(async () => {}),
            unsubscribe: jest.fn(async () => {}),
            fetchHistory: jest.fn(async () => []),
            getCapabilities: () => ({ realtime: { supported: true } }),
            getStatus: () => ({ connected: true }),
            cleanup: jest.fn(async () => {})
        };
        resolver.resolve.mockImplementation(async ({ accountId, connectionId, purpose }) => ({
            snapshot: Object.freeze({
                connectionId, accountId,
                connectorType: connectionId === "connection-oanda" ? "oanda" : "twelvedata",
                purpose, settingsVersion: 1, providerManifestVersion: "v1",
                config: Object.freeze({}), configHash: `hash-${connectionId}`
            }),
            credentials: Object.freeze({})
        }));
        pluginRegistry.create.mockImplementation(async (providerId) => {
            if (providerId === "twelvedata") return provider;
            if (providerId === "oanda") return secondProvider;
            throw new Error(`unexpected provider ${providerId}`);
        });
        marketFeed.setDeps({ registry: RuntimeRegistry, onStrategyCrash: jest.fn() });
        const firstStrategy = {
            timeframe: "1m", lookback: 1,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        };
        const secondStrategy = {
            timeframe: "1m", lookback: 1,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        };

        await Promise.all([
            lifecycle.boot({
                runtimeId, strategyInstance: firstStrategy,
                profile: {
                    runtimeId, userId: "user-data", accountId: "account-data",
                    strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                    dataConnectionId: "connection-twelve"
                }
            }),
            lifecycle.boot({
                runtimeId: secondRuntimeId, strategyInstance: secondStrategy,
                profile: {
                    runtimeId: secondRuntimeId, userId: "user-two", accountId: "account-two",
                    strategyName: "strategy-two", mode: "PAPER", symbol: "EURUSD",
                    dataConnectionId: "connection-oanda"
                }
            })
        ]);

        expect(RuntimeRegistry.get(runtimeId).dataProvider).toBe(provider);
        expect(RuntimeRegistry.get(secondRuntimeId).dataProvider).toBe(secondProvider);
        await marketFeed._handleTick({
            providerSourceId: runtimeId, symbol: "EURUSD", time: Date.now(), price: 1.1
        });
        expect(firstStrategy.onMarketData).toHaveBeenCalledTimes(1);
        expect(secondStrategy.onMarketData).not.toHaveBeenCalled();

        await marketFeed._handleTick({
            providerSourceId: secondRuntimeId, symbol: "EURUSD", time: Date.now(), price: 1.2
        });
        expect(firstStrategy.onMarketData).toHaveBeenCalledTimes(1);
        expect(secondStrategy.onMarketData).toHaveBeenCalledTimes(1);

        expect(await lifecycle.terminate(runtimeId)).toBe(true);
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
        expect(secondProvider.cleanup).not.toHaveBeenCalled();
        expect(await lifecycle.terminate(secondRuntimeId)).toBe(true);
        expect(secondProvider.cleanup).toHaveBeenCalledTimes(1);
    });

    test("aborts in-flight provider warmup when runtime termination is requested", async () => {
        provider.fetchHistory.mockImplementation(() => new Promise(() => {}));
        const strategy = {
            timeframe: "1m", lookback: 10,
            dataManager: { ingestBar: jest.fn() },
            onMarketData: jest.fn(async () => null),
            destroy: jest.fn(async () => {})
        };

        const bootPromise = lifecycle.boot({
            runtimeId, strategyInstance: strategy,
            profile: {
                runtimeId, userId: "user-data", accountId: "account-data",
                strategyName: "strategy-data", mode: "PAPER", symbol: "EURUSD",
                dataConnectionId: "connection-exact"
            }
        });
        for (let i = 0; i < 12 && provider.fetchHistory.mock.calls.length === 0; i += 1) {
            await Promise.resolve();
        }
        expect(provider.fetchHistory).toHaveBeenCalledTimes(1);
        const receivedSignal = provider.fetchHistory.mock.calls[0][0].signal;
        expect(receivedSignal).toBeInstanceOf(AbortSignal);
        expect(receivedSignal.aborted).toBe(false);

        const stopPromise = lifecycle.terminate(runtimeId);
        await expect(bootPromise).rejects.toMatchObject({ code: "RUNTIME_ABORTED" });
        expect(await stopPromise).toBe(true);
        expect(receivedSignal.aborted).toBe(true);
        expect(provider.subscribe).not.toHaveBeenCalled();
        expect(provider.cleanup).toHaveBeenCalledTimes(1);
        expect(strategy.destroy).toHaveBeenCalledTimes(1);
        expect(RuntimeRegistry.get(runtimeId)).toBeNull();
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
