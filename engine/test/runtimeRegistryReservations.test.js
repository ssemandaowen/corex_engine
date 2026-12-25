"use strict";

const runtimeRegistry = require("../core/runtime/RuntimeRegistry");

describe("RuntimeRegistry connection reservations", () => {
    beforeEach(() => runtimeRegistry.clear());
    afterEach(() => runtimeRegistry.clear());

    test("exposes safe connection-scoped summaries for in-flight boots without ownership tokens", () => {
        const token = runtimeRegistry.reserve({
            runtimeId: "user-1::StrategyA::EURUSD::PAPER",
            userId: "user-1",
            accountId: "account-1",
            strategyName: "StrategyA",
            symbol: "EURUSD",
            mode: "PAPER",
            owner: "RuntimeLifecycle.boot",
            dataConnectionId: "connection-1",
            dataConnectionSettingsVersion: 4,
            executionConnectionId: "execution-1",
            executionSettingsVersion: 2,
        });

        const summaries = runtimeRegistry.reservationsForConnection("connection-1");

        expect(typeof token).toBe("string");
        expect(summaries).toHaveLength(1);
        expect(summaries[0]).toMatchObject({
            runtimeId: "user-1::StrategyA::EURUSD::PAPER",
            accountId: "account-1",
            dataConnectionId: "connection-1",
            dataConnectionSettingsVersion: 4,
            executionConnectionId: "execution-1",
            executionSettingsVersion: 2,
            desiredState: "ACTIVE",
            actualState: "STARTING",
        });
        expect(summaries[0]).not.toHaveProperty("token");
        expect(runtimeRegistry.reservationsForConnection("other-connection")).toEqual([]);
    });

    test("connection deletion claim fences new data and execution runtime reservations until release", () => {
        const dataToken = runtimeRegistry.claimConnectionDeletion("data-connection");
        expect(() => runtimeRegistry.reserve({
            runtimeId: "user-1::DataRace::EURUSD::PAPER",
            userId: "user-1", accountId: "account-1", strategyName: "DataRace",
            symbol: "EURUSD", mode: "PAPER", dataConnectionId: "data-connection",
        })).toThrow(expect.objectContaining({ code: "CONNECTION_DELETION_IN_PROGRESS" }));
        expect(runtimeRegistry.releaseConnectionDeletion("data-connection", "wrong-token")).toBe(false);
        expect(runtimeRegistry.releaseConnectionDeletion("data-connection", dataToken)).toBe(true);

        const executionToken = runtimeRegistry.claimConnectionDeletion("execution-connection");
        expect(() => runtimeRegistry.reserve({
            runtimeId: "user-1::ExecutionRace::GBPUSD::PAPER",
            userId: "user-1", accountId: "account-1", strategyName: "ExecutionRace",
            symbol: "GBPUSD", mode: "PAPER", executionConnectionId: "execution-connection",
        })).toThrow(expect.objectContaining({ code: "CONNECTION_DELETION_IN_PROGRESS" }));
        expect(runtimeRegistry.releaseConnectionDeletion("execution-connection", executionToken)).toBe(true);

        const token = runtimeRegistry.reserve({
            runtimeId: "user-1::AfterRevocation::EURUSD::PAPER",
            userId: "user-1", accountId: "account-1", strategyName: "AfterRevocation",
            symbol: "EURUSD", mode: "PAPER", dataConnectionId: "data-connection",
        });
        expect(typeof token).toBe("string");
    });
});