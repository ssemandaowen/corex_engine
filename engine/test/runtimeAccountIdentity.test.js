"use strict";

const RuntimeLifecycle = require("../core/runtime/RuntimeLifecycle");
const RuntimeRegistry = require("../core/runtime/RuntimeRegistry");
const { bus, EVENTS } = require("@events/bus");
const { RuntimeBrokerFactory } = require("corex-broker-contract");

describe("RuntimeLifecycle account identity", () => {
    test("registry requires account identity and scopes exclusivity by account", () => {
        expect(() => RuntimeRegistry.reserve({
            runtimeId: "identity-test::missing-account",
            userId: "user-a",
            strategyName: "identity-test-strategy",
            symbol: "EURUSD",
            mode: "PAPER",
        })).toThrow("accountId is required for PAPER/LIVE reservations");

        const first = RuntimeRegistry.reserve({
            runtimeId: "identity-test::account-a",
            userId: "user-a",
            accountId: "account-a",
            strategyName: "identity-test-strategy",
            symbol: "EURUSD",
            mode: "PAPER",
        });
        const second = RuntimeRegistry.reserve({
            runtimeId: "identity-test::account-b",
            userId: "user-a",
            accountId: "account-b",
            strategyName: "identity-test-strategy",
            symbol: "EURUSD",
            mode: "PAPER",
        });

        expect(RuntimeRegistry.getReservation("identity-test::account-a").accountId).toBe("account-a");
        expect(RuntimeRegistry.getReservation("identity-test::account-b").accountId).toBe("account-b");
        RuntimeRegistry.releaseReservation(first);
        RuntimeRegistry.releaseReservation(second);
    });

    test("rejects PAPER runtime without an explicit trading account before reserving resources", async () => {
        const lifecycle = new RuntimeLifecycle();
        await expect(lifecycle.boot({
            runtimeId: "user-a::strategy-a::EURUSD::PAPER",
            strategyInstance: {},
            profile: { userId: "user-a", mode: "PAPER", symbol: "EURUSD", strategyName: "strategy-a" },
        })).rejects.toThrow("accountId is required for PAPER/LIVE runtimes");
    });

    test("rejects LIVE runtime without an explicit trading account", async () => {
        const lifecycle = new RuntimeLifecycle();
        await expect(lifecycle.boot({
            runtimeId: "user-a::strategy-a::EURUSD::LIVE",
            strategyInstance: {},
            profile: { userId: "user-a", mode: "LIVE", symbol: "EURUSD", strategyName: "strategy-a" },
        })).rejects.toThrow("accountId is required for PAPER/LIVE runtimes");
    });

    test("failed runtime boot emits a scoped runtime failure event", async () => {
        const lifecycle = new RuntimeLifecycle();
        const createBroker = jest.spyOn(RuntimeBrokerFactory, "createBroker").mockImplementation(() => {
            const error = new Error("Broker initialization failed");
            error.code = "BROKER_INIT_FAILED";
            throw error;
        });
        const emit = jest.spyOn(bus, "emit");

        await expect(lifecycle.boot({
            runtimeId: "user-a::strategy-a::EURUSD::PAPER::account-a",
            strategyInstance: {},
            profile: {
                userId: "user-a",
                accountId: "account-a",
                mode: "PAPER",
                symbol: "EURUSD",
                strategyName: "strategy-a",
            },
        })).rejects.toThrow("Broker initialization failed");

        expect(emit).toHaveBeenCalledWith(EVENTS.RUNTIME.FAILED, expect.objectContaining({
            runtimeId: "user-a::strategy-a::EURUSD::PAPER::account-a",
            strategyId: "strategy-a",
            errorCode: "BROKER_INIT_FAILED",
        }), expect.objectContaining({
            userId: "user-a",
            accountId: "account-a",
            runtimeId: "user-a::strategy-a::EURUSD::PAPER::account-a",
        }));

        createBroker.mockRestore();
        emit.mockRestore();
    });
});
