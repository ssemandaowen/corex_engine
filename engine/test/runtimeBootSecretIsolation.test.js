"use strict";

const mockLogCalls = [];

jest.mock("@utils/logger", () => ({
    createModuleLogger: () => ({
        info: (...args) => mockLogCalls.push(args.join(" ")),
        warn: (...args) => mockLogCalls.push(args.join(" ")),
        error: (...args) => mockLogCalls.push(args.join(" ")),
        debug: (...args) => mockLogCalls.push(args.join(" "))
    }),
    info: (...args) => mockLogCalls.push(args.join(" ")),
    warn: (...args) => mockLogCalls.push(args.join(" ")),
    error: (...args) => mockLogCalls.push(args.join(" ")),
    debug: (...args) => mockLogCalls.push(args.join(" "))
}));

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
const { RuntimeBrokerFactory } = require("corex-broker-contract");

const RUNTIME_ID = "user-a::Alpha::EURUSD::PAPER::ACCOUNT::paper-a";
const SECRET = "top-secret-api-key-123";

describe("Boot secret isolation (SEC-04)", () => {
    afterEach(() => {
        runtimeRegistry.clear();
        mockLogCalls.length = 0;
        jest.clearAllMocks();
    });

    test("data-provider credentials reach only the provider, never the broker or logs", async () => {
        const broker = {
            initialize: jest.fn(async () => {}),
            destroy: jest.fn(async () => {})
        };
        RuntimeBrokerFactory.createBroker.mockReturnValue(broker);

        const provider = {
            fetchHistory: jest.fn(async () => []),
            cleanup: jest.fn(async () => {})
        };
        const connectionResolver = {
            resolve: jest.fn(async () => ({
                snapshot: {
                    connectionId: "conn-1",
                    connectorType: "oanda",
                    config: { apiKey: SECRET, accountId: "acct-1" },
                    settingsVersion: 2
                },
                credentials: { apiKey: SECRET }
            }))
        };
        const pluginRegistry = {
            getDescriptor: jest.fn(() => ({ capabilities: { realtime: { supported: true } } })),
            create: jest.fn(async () => provider)
        };

        const instance = {
            timeframe: "1m",
            lookback: 3,
            _ensureInitialized: jest.fn(),
            dataManager: { ingestBar: jest.fn() },
            _indicatorManager: { updateIndicators: jest.fn() },
            _attachRuntime: jest.fn(),
            destroy: jest.fn(async () => {})
        };

        const lifecycle = new RuntimeLifecycle({ connectionResolver, pluginRegistry });

        await expect(lifecycle.boot({
            runtimeId: RUNTIME_ID,
            strategyInstance: instance,
            profile: {
                runtimeId: RUNTIME_ID,
                userId: "user-a",
                accountId: "paper-a",
                strategyName: "Alpha",
                symbol: "EURUSD",
                mode: "PAPER",
                dataConnectionId: "conn-1",
                dataConnectionSettingsVersion: 2,
                executionConnectionId: "exec-conn-9"
            }
        })).resolves.toBe(true);

        expect(pluginRegistry.create).toHaveBeenCalledWith("oanda", expect.objectContaining({
            apiKey: SECRET,
            sourceId: RUNTIME_ID
        }));

        const brokerOptions = RuntimeBrokerFactory.createBroker.mock.calls[0][1];
        expect(brokerOptions.brokerConfig.connectionId).toBe("exec-conn-9");
        expect(JSON.stringify(brokerOptions)).not.toContain(SECRET);
        expect(JSON.stringify(brokerOptions)).not.toContain("apiKey");

        expect(mockLogCalls.join("\n")).not.toContain(SECRET);
        expect(mockLogCalls.join("\n")).not.toContain("apiKey");

        await lifecycle.terminate(RUNTIME_ID);
    });
});
