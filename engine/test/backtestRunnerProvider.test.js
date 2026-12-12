"use strict";

const {
    buildSpec,
    runEngineBacktest
} = require("@core/services/backtestRunner");

const HASH = "a".repeat(64);

function buildPin(overrides = {}) {
    return {
        accountId: "account-1",
        connectionId: "connection-1",
        providerId: "yahoo",
        settingsVersion: 3,
        manifestVersion: "2.4.0",
        settingsHash: HASH,
        options: { region: "US" },
        ...overrides
    };
}

function buildInput(options = {}) {
    return {
        strategy: { id: "strategy-1", sourceHash: HASH, params: { fast: 5 } },
        symbol: "AAPL",
        timeframe: "1d",
        annualization: { barsPerYear: 252 },
        dataMode: "online",
        datasetRef: null,
        range: { mode: "points", points: 25 },
        initialCapital: 10000,
        options,
        limits: {
            maxBars: 5000, maxBytes: 1000000, batchSize: 500,
            barBudgetMs: 100, barBudgetStrikes: 5
        }
    };
}

describe("package backtest provider specification", () => {
    test("pins the selected provider connection revision without credentials", () => {
        const spec = buildSpec(buildInput({ providerPin: buildPin() }));
        expect(spec.data).toEqual({
            kind: "provider",
            provider: {
                providerId: "yahoo",
                connectionId: "connection-1",
                settingsVersion: "3",
                connectionSettingsHash: HASH,
                options: { region: "US", symbol: "AAPL", interval: "1d", outputsize: 25 }
            }
        });
        expect(JSON.stringify(spec)).not.toContain("apiKey");
        expect(JSON.stringify(spec)).not.toContain("accountId");
    });

    test("refuses an online spec without an account-owned connection pin", () => {
        expect(() => buildSpec(buildInput({}))).toThrow(expect.objectContaining({
            code: "PROVIDER_PIN_REQUIRED",
            retryable: false
        }));
    });

    test("refuses a pin that does not freeze the provider manifest version", () => {
        expect(() => buildSpec(buildInput({
            providerPin: buildPin({ manifestVersion: "" })
        }))).toThrow(expect.objectContaining({ code: "PROVIDER_PIN_REQUIRED" }));
    });

    test("refuses an online run when the worker did not resolve and connect its adapter", async () => {
        const instance = { id: "strategy-1", name: "Test", params: {}, onBar() {} };
        const options = {
            runtimeId: "job-1",
            userId: "user-1",
            dataMode: "online",
            symbol: "AAPL",
            interval: "1d",
            rangeMode: "points",
            rangePoints: 25,
            initialCapital: 10000,
            providerPin: buildPin()
        };
        await expect(runEngineBacktest({
            instance,
            options,
            sourceHash: HASH,
            onProgress: jest.fn()
        })).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: false });
    });

    test("refuses an online run that carries no pin at all", async () => {
        const instance = { id: "strategy-1", name: "Test", params: {}, onBar() {} };
        const options = {
            runtimeId: "job-1",
            userId: "user-1",
            dataMode: "online",
            symbol: "AAPL",
            interval: "1d",
            rangeMode: "points",
            rangePoints: 25,
            initialCapital: 10000
        };
        await expect(runEngineBacktest({
            instance,
            options,
            sourceHash: HASH,
            onProgress: jest.fn()
        })).rejects.toMatchObject({ code: "PROVIDER_PIN_REQUIRED", retryable: false });
    });
});