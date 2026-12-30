"use strict";

const path = require("node:path");

// The provider port is the only data acquisition path. The package-backed
// runner owns orchestration, so cancellation must propagate through the
// package simulation loop rather than a legacy manager loop.
jest.mock("@data", () => {
    const start = Date.UTC(2026, 0, 1);
    const bars = [];
    for (let i = 0; i < 1200; i++) {
        const price = 100 + (i % 17) * 0.1;
        bars.push({
            time: start + i * 60000,
            open: price,
            high: price + 0.2,
            low: price - 0.2,
            close: price,
            volume: 10
        });
    }
    return {
        MAX_BARS_LIMIT: 5000,
        DataProviderFactory: { fetchHistory: async () => bars },
        fetchGuardedHistory: async () => bars.map((bar) => ({ ...bar }))
    };
});

jest.mock("@core/services/accountingExecutionService", () => ({
    handleFill: jest.fn(async () => ({ accepted: true, status: "POSTED" })),
    ensureBacktestRun: jest.fn(async () => ({ bookId: "cancel-test-book" })),
    updateBacktestPriceObservation: jest.fn(async () => ({ equity: "10000" })),
    getBacktestSnapshot: jest.fn(async () => ({ equity: "10000" }))
}));

const { runEngineBacktest } = require("@core/services/backtestRunner");

const PROVIDER_PIN = Object.freeze({
    accountId: "account-1",
    connectionId: "connection-1",
    providerId: "yahoo",
    settingsVersion: 1,
    manifestVersion: "1.0.0",
    settingsHash: "b".repeat(64),
    options: {}
});

function makeInstance() {
    return {
        id: "cancellation-probe",
        name: "Cancellation probe",
        params: {},
        symbols: ["BTC/USD"],
        onBar() { return null; }
    };
}

describe("package backtest cancellation", () => {
    test("AbortSignal reaches the simulation batch boundary and cancels through the package runner", async () => {
        const controller = new AbortController();
        const progress = [];

        await expect(runEngineBacktest({
            instance: makeInstance(),
            options: {
                runtimeId: "cancel-signal-test",
                userId: "cancel-test-user",
                dataMode: "online",
                symbol: "BTC/USD",
                interval: "1m",
                initialCapital: 10000,
                rangeMode: "points",
                rangePoints: 1200,
                providerPin: PROVIDER_PIN,
                dataProvider: { fetchHistory: async () => [] },
                signal: controller.signal,
                onProgress: (event) => {
                    progress.push(event.stage);
                    if (event.stage === "SIMULATING") controller.abort();
                }
            },
            sourceHash: "a".repeat(64),
            onProgress: (event) => {
                progress.push(event.stage);
                if (event.stage === "SIMULATING") controller.abort();
            }
        })).rejects.toMatchObject({ code: "JOB_CANCELLED" });

        expect(progress).toContain("SIMULATING");
        expect(progress).toContain("CANCELLED");
    }, 60000);
});
