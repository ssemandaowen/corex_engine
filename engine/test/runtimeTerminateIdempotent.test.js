"use strict";

jest.mock("@data", () => ({
    MarketFeed: {
        subscribe: jest.fn(async () => {}),
        unsubscribe: jest.fn(async () => {}),
        stop: jest.fn()
    },
    registerAccountConnectorSchemas: jest.fn(),
    providerPluginRegistry: {}
}));

jest.mock("corex-broker-contract", () => ({
    RuntimeBrokerFactory: { createBroker: jest.fn() },
    SymbolNormalizer: { normalize: (symbol) => ({ symbol: String(symbol).toUpperCase().replace("/", "") }) }
}));

const RuntimeLifecycle = require("../core/runtime/RuntimeLifecycle");
const runtimeRegistry = require("../core/runtime/RuntimeRegistry");
const { MarketFeed } = require("@data");

const RUNTIME_ID = "user-a::Alpha::EURUSD::PAPER::ACCOUNT::paper-a";

function commitRuntime() {
    const token = runtimeRegistry.reserve({
        runtimeId: RUNTIME_ID,
        userId: "user-a",
        accountId: "paper-a",
        strategyName: "Alpha",
        symbol: "EURUSD",
        mode: "PAPER",
        owner: "test"
    });

    const instance = { destroy: jest.fn(async () => {}) };
    const broker = { destroy: jest.fn(async () => {}) };

    runtimeRegistry.commitReservation(token, {
        instance,
        broker,
        symbol: "EURUSD",
        mode: "PAPER",
        userId: "user-a",
        accountId: "paper-a",
        strategyName: "Alpha",
        actualState: "ACTIVE",
        bootAbortController: new AbortController()
    });

    return { instance, broker };
}

describe("RuntimeLifecycle terminate (R2)", () => {
    afterEach(() => {
        runtimeRegistry.clear();
        jest.clearAllMocks();
    });

    test("releases the feed, destroys collaborators once, and leaves no registry state", async () => {
        const { instance, broker } = commitRuntime();
        const lifecycle = new RuntimeLifecycle();

        await expect(lifecycle.terminate(RUNTIME_ID)).resolves.toBe(true);

        expect(MarketFeed.unsubscribe).toHaveBeenCalledTimes(1);
        expect(MarketFeed.unsubscribe).toHaveBeenCalledWith(RUNTIME_ID, "EURUSD", null);
        expect(instance.destroy).toHaveBeenCalledTimes(1);
        expect(broker.destroy).toHaveBeenCalledTimes(1);
        expect(runtimeRegistry.has(RUNTIME_ID)).toBe(false);
        expect(runtimeRegistry.isReserved(RUNTIME_ID)).toBe(false);
        expect(runtimeRegistry.parkedReservations()).toEqual([]);
        expect(runtimeRegistry.registeredEntries()).toEqual([]);
    });

    test("a repeated terminate is a no-op and does not re-destroy collaborators", async () => {
        const { instance, broker } = commitRuntime();
        const lifecycle = new RuntimeLifecycle();

        await expect(lifecycle.terminate(RUNTIME_ID)).resolves.toBe(true);
        await expect(lifecycle.terminate(RUNTIME_ID)).resolves.toBe(false);

        expect(MarketFeed.unsubscribe).toHaveBeenCalledTimes(1);
        expect(instance.destroy).toHaveBeenCalledTimes(1);
        expect(broker.destroy).toHaveBeenCalledTimes(1);
        expect(runtimeRegistry.isOwned(RUNTIME_ID)).toBe(false);
    });
});
