"use strict";

jest.mock("@data", () => ({
    MarketFeed: {
        getProviderStatuses: jest.fn(),
        getMetrics: jest.fn()
    }
}));

const { MarketFeed } = require("@data");
const { getMarketStatus, marketConnectivityLabel } = require("../services/marketStatus");

describe("market-data health aggregation", () => {
    beforeEach(() => {
        MarketFeed.getProviderStatuses.mockReset();
        MarketFeed.getMetrics.mockReset();
        MarketFeed.getMetrics.mockReturnValue({
            symbols: [],
            delivery: { runtimes: [] }
        });
    });

    test("exposes per-runtime connection and last-tick freshness", () => {
        MarketFeed.getProviderStatuses.mockReturnValue([{
            provider: "Twelve Data",
            connected: false,
            state: "RECONNECTING",
            reconnectAttempts: 2,
            nextReconnectAt: Date.now() + 5000,
            lastError: { code: "ENOTFOUND", message: "DNS lookup failed", hostname: "ws.twelvedata.com" },
            lastClose: { code: 1006, reason: "abnormal closure" },
            lastConnectedAt: Date.now() - 10000,
            connectionAttempts: 3,
            runtimes: [{
                runtimeId: "user-a::Alpha::EURUSD::PAPER::ACCOUNT::acct-a",
                symbol: "EURUSD",
                receivedTicks: 14,
                processedTicks: 14,
                failedTicks: 0,
                lastTickAt: Date.now() - 3000,
                lastTickAgeMs: 3000,
                connectionState: "RECONNECTING"
            }]
        }]);

        const status = getMarketStatus({ userId: "user-a" });

        expect(status.state).toBe("RECONNECTING");
        expect(status.runtimeStatuses).toHaveLength(1);
        expect(status.runtimeStatuses[0]).toMatchObject({
            runtimeId: "user-a::Alpha::EURUSD::PAPER::ACCOUNT::acct-a",
            connectionState: "RECONNECTING",
            receivedTicks: 14,
            processedTicks: 14,
            failedTicks: 0,
            lastError: { code: "ENOTFOUND", message: "DNS lookup failed", hostname: "ws.twelvedata.com" },
            lastClose: { code: 1006, reason: "abnormal closure" },
            connectionAttempts: 3
        });
        expect(status.lastError.code).toBe("ENOTFOUND");
        expect(status.lastClose.code).toBe(1006);
        expect(marketConnectivityLabel(status)).toBe("RECONNECTING");
    });

    test("does not include other users' global tick symbols in a scoped status", () => {
        MarketFeed.getMetrics.mockReturnValue({ symbols: [{ symbol: "BTCUSD" }] });
        MarketFeed.getProviderStatuses.mockReturnValue([{
            provider: "Twelve Data",
            connected: true,
            state: "CONNECTED",
            symbols: ["EURUSD"],
            runtimes: [{ runtimeId: "user-a::Alpha", symbol: "EURUSD" }]
        }]);

        const status = getMarketStatus({ userId: "user-a" });

        expect(status.symbols).toEqual(["EURUSD"]);
        expect(status.runtimeStatuses.map((runtime) => runtime.runtimeId)).toEqual(["user-a::Alpha"]);
    });

    test("reports a mixed provider fleet as degraded instead of disconnected", () => {
        MarketFeed.getProviderStatuses.mockReturnValue([
            { provider: "A", connected: true, state: "CONNECTED", runtimes: [] },
            { provider: "B", connected: false, state: "DISCONNECTED", runtimes: [] }
        ]);

        const status = getMarketStatus();

        expect(status.connected).toBe(false);
        expect(status.state).toBe("DEGRADED");
        expect(marketConnectivityLabel(status)).toBe("DEGRADED");
    });
});
