"use strict";

jest.mock("@data", () => ({
    MarketFeed: { subscribe: jest.fn(), unsubscribe: jest.fn(), setDeps: jest.fn() },
    providerPluginRegistry: {
        getDescriptor: () => ({ capabilities: { realtime: { supported: true } } }),
        create: jest.fn(async () => ({
            fetchHistory: async ({ outputsize = 5 } = {}) => Array.from({ length: outputsize }, (_, index) => ({
                time: 1700000000000 + index * 60000,
                open: 1.1, high: 1.11, low: 1.09, close: 1.1, volume: 1,
            })),
        })),
    },
}));
jest.mock("../engine/services/connectionRuntimeResolver", () => class TestConnectionRuntimeResolver {
    async resolve({ accountId, connectionId, purpose }) {
        return {
            snapshot: { accountId, connectionId, connectorType: "twelvedata", settingsVersion: 1, config: {}, purpose },
            credentials: { apiKey: "test-only" },
        };
    }
});
jest.mock("../engine/services/accountingExecutionService", () => {
    const snapshot = {
        balance: "10000", fundedCapital: "10000", equity: "10000", currency: "USD",
        usedMargin: "0", availableMargin: "10000", marginLevel: null,
        valuationStatus: "FRESH", positions: {}, openCount: 0, totalUnrealized: "0",
    };
    return {
        ensurePaperAccount: jest.fn(async () => snapshot),
        getAccountSnapshot: jest.fn(async () => snapshot),
        evaluateOrderMargin: jest.fn(async () => ({ allowed: true, additionalMargin: "0" })),
        updatePriceObservation: jest.fn(async () => snapshot),
        handleFill: jest.fn(async () => ({ status: "POSTED", journalId: "test-journal" })),
    };
});

const RuntimeLifecycle = require("../engine/core/runtime/RuntimeLifecycle");
const runtimeRegistry = require("../engine/core/runtime/RuntimeRegistry");
const BaseStrategy = require("../utils/BaseStrategy");

describe("Symbol-Level Runtime Exclusivity", () => {
    class StratA extends BaseStrategy {
        constructor() { super({ symbols: ["EURUSD"], timeframe: "1m" }); }
    }
    class StratB extends BaseStrategy {
        constructor() { super({ symbols: ["EURUSD"], timeframe: "5m" }); }
    }

    beforeEach(async () => {
        for (const entry of runtimeRegistry.all()) {
            const lifecycle = new RuntimeLifecycle();
            await lifecycle.terminate(entry.runtimeId).catch(() => {});
        }
        runtimeRegistry.clear();
    });

    afterEach(async () => {
        for (const entry of runtimeRegistry.all()) {
            const lifecycle = new RuntimeLifecycle();
            await lifecycle.terminate(entry.runtimeId).catch(() => {});
        }
        runtimeRegistry.clear();
    });

    test("PAPER runtime requires an account-owned data connection and immutable settings version", async () => {
        const lifecycle = new RuntimeLifecycle();
        const runtimeId = "acc1::NoData::EURUSD::PAPER";
        const profile = {
            userId: "acc1",
            accountId: "acc1",
            symbol: "EURUSD",
            mode: "PAPER",
            strategyName: "NoData",
            riskSettingsSnapshot: { schemaVersion: 1, settingsVersion: 0, maxDrawdownPct: 10 },
        };

        await expect(lifecycle.boot({
            runtimeId,
            strategyInstance: new StratA(),
            profile,
        })).rejects.toMatchObject({ code: "DATA_CONNECTION_REQUIRED" });
        expect(runtimeRegistry.has(runtimeId)).toBe(false);
    });

    test("Scenario 1: Two different strategies, same symbol, same account/mode -> second rejected", async () => {
        const lifecycle = new RuntimeLifecycle();
        const strat1 = new StratA();
        const strat2 = new StratB();

        const profile = {
            userId: "acc1",
            accountId: "acc1",
            dataConnectionId: "conn-acc1",
            dataConnectionSettingsVersion: 1,
            symbol: "EURUSD",
            mode: "PAPER",
            strategyName: "StratA"
        };

        await lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::PAPER",
            strategyInstance: strat1,
            profile
        });

        expect(runtimeRegistry.has("acc1::StratA::EURUSD::PAPER")).toBe(true);

        await expect(lifecycle.boot({
            runtimeId: "acc1::StratB::EURUSD::PAPER",
            strategyInstance: strat2,
            profile: { ...profile, strategyName: "StratB" }
        })).rejects.toThrow(/Exclusivity Violation/);
    });

    test("Scenario 2: Same strategy, same symbol, different timeframes, same account/mode -> second rejected", async () => {
        const lifecycle = new RuntimeLifecycle();
        const strat1 = new StratA();
        const strat2 = new StratB();

        const profile = {
            userId: "acc1",
            accountId: "acc1",
            dataConnectionId: "conn-acc1",
            dataConnectionSettingsVersion: 1,
            symbol: "EURUSD",
            mode: "PAPER",
            strategyName: "StratA"
        };

        await lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::PAPER",
            strategyInstance: strat1,
            profile
        });

        await expect(lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::PAPER_5M",
            strategyInstance: strat2,
            profile: { ...profile, timeframe: "5m" }
        })).rejects.toThrow(/Exclusivity Violation/);
    });

    test("Scenario 3: Same symbol, different accounts -> both succeed", async () => {
        const lifecycle = new RuntimeLifecycle();
        const strat1 = new StratA();
        const strat2 = new StratA();

        await lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::PAPER",
            strategyInstance: strat1,
            profile: {
                userId: "acc1",
                accountId: "acc1",
            dataConnectionId: "conn-acc1",
            dataConnectionSettingsVersion: 1,
                symbol: "EURUSD",
                mode: "PAPER",
                strategyName: "StratA"
            }
        });

        await expect(lifecycle.boot({
            runtimeId: "acc2::StratA::EURUSD::PAPER",
            strategyInstance: strat2,
            profile: {
                userId: "acc2",
                accountId: "acc2",
                dataConnectionId: "conn-acc2",
                dataConnectionSettingsVersion: 1,
                symbol: "EURUSD",
                mode: "PAPER",
                strategyName: "StratA"
            }
        })).resolves.toBe(true);

        expect(runtimeRegistry.size).toBe(2);
    });

    test("Scenario 4: Same symbol, PAPER and BACKTEST can coexist without enabling LIVE", async () => {
        const lifecycle = new RuntimeLifecycle();
        const strat1 = new StratA();
        const strat2 = new StratA();

        await lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::PAPER",
            strategyInstance: strat1,
            profile: {
                userId: "acc1",
                accountId: "acc1",
            dataConnectionId: "conn-acc1",
            dataConnectionSettingsVersion: 1,
                symbol: "EURUSD",
                mode: "PAPER",
                strategyName: "StratA"
            }
        });

        await expect(lifecycle.boot({
            runtimeId: "acc1::StratA::EURUSD::BACKTEST",
            strategyInstance: strat2,
            profile: {
                userId: "acc1",
                accountId: "acc1",
                symbol: "EURUSD",
                mode: "BACKTEST",
                strategyName: "StratA"
            }
        })).resolves.toBe(true);

        expect(runtimeRegistry.size).toBe(2);
    });

    test("PAPER recovery preserves its pinned allocation when current funded balance is zero", async () => {
        const accountingExecutionService = require("../engine/services/accountingExecutionService");
        accountingExecutionService.getAccountSnapshot.mockResolvedValueOnce({
            balance: "0",
            fundedCapital: "0",
            equity: null,
        });
        const lifecycle = new RuntimeLifecycle();
        const runtimeId = "recover::StratA::EURUSD::PAPER";

        await lifecycle.boot({
            runtimeId,
            strategyInstance: new StratA(),
            profile: {
                userId: "recover",
                accountId: "recover",
                symbol: "EURUSD",
                mode: "PAPER",
                strategyName: "StratA",
                dataConnectionId: "conn-recover",
                dataConnectionSettingsVersion: 1,
                riskSettingsSnapshot: { schemaVersion: 1, settingsVersion: 4, maxDrawdownPct: 5 },
                initialCash: "5000.125",
                isRecovery: true,
            },
        });

        const entry = runtimeRegistry.get(runtimeId);
        expect(entry.riskInitialAllocation).toBe("5000.125");
        expect(entry.dataConnectionSnapshot.settingsVersion).toBe(1);
        expect(entry.dataProviderSourceId).toBe(runtimeId);
        expect(entry.dataProvider).toBeTruthy();
        expect(entry.broker.config.maxDrawdownPct).toBe(5);
        await lifecycle.terminate(runtimeId);
    });

    test("direct PAPER boot rejects an unfunded account even when the caller supplies initialCash", async () => {
        const accountingExecutionService = require("../engine/services/accountingExecutionService");
        accountingExecutionService.getAccountSnapshot.mockResolvedValueOnce({
            balance: "0",
            fundedCapital: "0",
            equity: null,
        });
        const lifecycle = new RuntimeLifecycle();
        const runtimeId = "unfunded::StratA::EURUSD::PAPER";

        await expect(lifecycle.boot({
            runtimeId,
            strategyInstance: new StratA(),
            profile: {
                userId: "unfunded",
                accountId: "unfunded",
                dataConnectionId: "conn-unfunded",
                dataConnectionSettingsVersion: 1,
                symbol: "EURUSD",
                mode: "PAPER",
                strategyName: "StratA",
                initialCash: "100000",
            },
        })).rejects.toThrow("PAPER_ACCOUNT_NOT_FUNDED");

        expect(runtimeRegistry.has(runtimeId)).toBe(false);
    });
});
