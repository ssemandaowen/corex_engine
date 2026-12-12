"use strict";

const YahooFinanceProvider = require("../src/providers/YahooFinanceProvider").YahooFinanceProvider;
const yahooLiveFixture = require("./fixtures/yahoo/live-history-sample.json");

const createMockYahoo = (overrides = {}) => {
    const calls = { chart: [] };
    const now = Date.now();
    const mock = {
        chart: async (symbol, queryOpts, moduleOpts) => {
            calls.chart.push({ symbol, ...queryOpts, moduleOpts });
            if (overrides.chartResult) return overrides.chartResult;
            if (overrides.chartError) throw overrides.chartError;
            return overrides.defaultResult || {
                quotes: [
                    { date: new Date(now - 2 * 60000), open: 100, high: 101, low: 99, close: 100.5, volume: 100 },
                    { date: new Date(now - 1 * 60000), open: 100.5, high: 102, low: 100, close: 101, volume: 150 },
                    { date: new Date(now), open: 101, high: 103, low: 100.5, close: 102, volume: 200 }
                ]
            };
        },
        cleanup: overrides.cleanup || (() => {})
    };
    return { mock, calls };
};

describe("YahooFinanceProvider", () => {
    describe("config shape (decision #4)", () => {
        test("accepts apiKey and yahooImpl injection", () => {
            const { mock } = createMockYahoo();
            const provider = new YahooFinanceProvider({ apiKey: "test-key", yahooImpl: mock });
            expect(provider._apiKey).toBe("test-key");
            expect(provider._yahooImpl).toBe(mock);
        });

        test("default apiKey is null", () => {
            const orig = process.env.YAHOO_API_KEY;
            delete process.env.YAHOO_API_KEY;
            const provider = new YahooFinanceProvider();
            expect(provider._apiKey).toBe(null);
            if (orig !== undefined) process.env.YAHOO_API_KEY = orig;
        });

        test("does not read credentials from process.env", () => {
            const orig = process.env.YAHOO_API_KEY;
            process.env.YAHOO_API_KEY = "must-not-be-used";
            try {
                const provider = new YahooFinanceProvider();
                expect(provider._apiKey).toBe(null);
            } finally {
                if (orig === undefined) delete process.env.YAHOO_API_KEY;
                else process.env.YAHOO_API_KEY = orig;
            }
        });
    });

    describe("contract compliance", () => {
        const methods = ["connect", "subscribe", "unsubscribe", "fetchHistory", "getCapabilities", "getStatus", "cleanup"];
        const provider = new YahooFinanceProvider();

        for (const m of methods) {
            test(`implements ${m}()`, () => {
                expect(typeof provider[m]).toBe("function");
            });
        }
    });

    describe("fetchHistory", () => {
        test("normalizes symbol before making request", async () => {
            const { mock, calls } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            await provider.subscribe(["AAPL"]);
            await provider.fetchHistory({ symbol: "aapl", interval: "1m", outputsize: 10 });

            expect(calls.chart.length).toBe(1);
            const call = calls.chart[0];
            expect(call.symbol).toBeTruthy();
        });

        test("returns OHLCV bars from chart result", async () => {
            const { mock } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            const bars = await provider.fetchHistory({ symbol: "AAPL", interval: "1d", outputsize: 10 });

            expect(bars).toHaveLength(3);
            expect(bars[0]).toMatchObject({
                open: 100,
                high: 101,
                low: 99,
                close: 100.5,
                volume: 100,
                symbol: "AAPL"
            });
            expect(typeof bars[0].time).toBe("number");
            expect(Number.isFinite(bars[0].time)).toBe(true);
            expect(bars[0].time).toBeGreaterThan(0);
        });

        test.each(Object.entries(yahooLiveFixture.symbols))("normalizes captured live %s bars", async (symbol, fixtureBars) => {
            const ticker = symbol === "BTC/USD" ? "BTC-USD" : symbol === "EUR/USD" ? "EURUSD=X" : symbol;
            const { mock, calls } = createMockYahoo({ chartResult: { quotes: fixtureBars.map((bar) => ({
                date: new Date(bar.time), open: bar.open, high: bar.high, low: bar.low,
                close: bar.close, volume: bar.volume
            })) } });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            const bars = await provider.fetchHistory({ symbol, interval: "1d", outputsize: 2 });
            expect(calls.chart[0].symbol).toBe(ticker);
            expect(bars).toEqual(fixtureBars.map((bar) => ({ ...bar, symbol: expect.any(String) })));
            expect(bars.every((bar) => bar.high >= Math.max(bar.open, bar.close, bar.low))).toBe(true);
        });

        test("maps canonical FX and crypto symbols to Yahoo Finance ticker syntax", () => {
            const provider = new YahooFinanceProvider();
            expect(provider._yahooSymbol("EURUSD")).toBe("EURUSD=X");
            expect(provider._yahooSymbol("BTCUSD")).toBe("BTC-USD");
            expect(provider._yahooSymbol("AAPL")).toBe("AAPL");
        });

        test("does not treat Yahoo FX placeholder volume as traded volume", async () => {
            const { mock } = createMockYahoo({ chartResult: { quotes: [
                { date: new Date(), open: 1.1, high: 1.11, low: 1.09, close: 1.105, volume: 0 }
            ] } });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            const bars = await provider.fetchHistory({ symbol: "EUR/USD", interval: "1d", outputsize: 1 });
            expect(bars[0].volume).toBeNull();
        });

        test("supports explicit symbol aliases from trusted provider config", () => {
            const provider = new YahooFinanceProvider({ symbolMap: { "BTC/USD": "BTC-USD" } });
            expect(provider._yahooSymbol("BTCUSD")).toBe("BTC-USD");
        });

        test("loads trusted symbol aliases from the account-owned JSON config field", () => {
            const provider = new YahooFinanceProvider({ symbolMapJson: '{"GOLD":"GC=F"}' });
            expect(provider._yahooSymbol("GOLD")).toBe("GC=F");
        });

        test("rejects malformed or unsafe symbol alias configuration", () => {
            expect(() => new YahooFinanceProvider({ symbolMapJson: "[]" })).toThrow(/Invalid symbolMapJson/);
            expect(() => new YahooFinanceProvider({ symbolMapJson: '{"GOLD":"bad ticker"}' })).toThrow(/invalid canonical symbol or Yahoo ticker/);
        });

        test("passes AbortSignal through yahoo-finance2 request options", async () => {
            const { mock, calls } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            const controller = new AbortController();
            await provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 2, signal: controller.signal });
            expect(calls.chart[0].moduleOpts.fetchOptions.signal).toBe(controller.signal);
        });

        test("rejects invalid intervals and invalid output sizes", async () => {
            const { mock, calls } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await expect(provider.fetchHistory({ symbol: "AAPL", interval: "3m", outputsize: 2 }))
                .rejects.toMatchObject({ code: "INVALID_INTERVAL" });
            await expect(provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: -1 }))
                .rejects.toMatchObject({ code: "DATA_INVALID" });
            expect(calls.chart).toHaveLength(0);
        });

        test("does not manufacture OHLCV values for incomplete provider rows", async () => {
            const { mock } = createMockYahoo({ chartResult: { quotes: [
                { date: new Date(), open: null, high: null, low: null, close: 12, volume: null },
                { date: new Date(), open: 10, high: 11, low: 9, close: 10.5, volume: null }
            ] } });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            const bars = await provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 10 });
            expect(bars).toHaveLength(1);
            expect(bars[0]).toMatchObject({ open: 10, high: 11, low: 9, close: 10.5, volume: null });
        });

        test("rejects a response containing no valid OHLC rows", async () => {
            const { mock } = createMockYahoo({ chartResult: { quotes: [
                { date: new Date(), open: null, high: null, low: null, close: 12, volume: null }
            ] } });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await expect(provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 10 }))
                .rejects.toMatchObject({ code: "DATA_INVALID" });
        });

        test("uses a seven-day range for each weekly bar", async () => {
            const { mock, calls } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.fetchHistory({ symbol: "AAPL", interval: "1wk", outputsize: 2 });
            expect(calls.chart[0].interval).toBe("1wk");
            expect(calls.chart[0].period2.getTime() - calls.chart[0].period1.getTime()).toBe(14 * 86400000);
        });

        test("caps bars at outputsize", async () => {
            const { mock } = createMockYahoo();
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            const bars = await provider.fetchHistory({ symbol: "AAPL", interval: "1d", outputsize: 2 });
            expect(bars).toHaveLength(2);
        });

        test("throws SYMBOL_NOT_FOUND for 404 errors from yahoo-finance2", async () => {
            const err404 = new Error("Request failed with status code 404");
            err404.result = { response: { status: 404 } };
            const { mock } = createMockYahoo({ chartError: err404 });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            await expect(
                provider.fetchHistory({ symbol: "FAKE", interval: "1m", outputsize: 10 })
            ).rejects.toMatchObject({ code: "SYMBOL_NOT_FOUND" });
        });

        test("throws RATE_LIMITED for 429 errors from yahoo-finance2", async () => {
            const err429 = new Error("Rate limited");
            err429.result = { response: { status: 429 } };
            const { mock } = createMockYahoo({ chartError: err429 });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            await expect(
                provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 10 })
            ).rejects.toMatchObject({ code: "RATE_LIMITED" });
        });

        test("throws PROVIDER_UNAVAILABLE for network errors", async () => {
            const netErr = new Error("Network error: ECONNREFUSED");
            const { mock } = createMockYahoo({ chartError: netErr });
            const provider = new YahooFinanceProvider({ yahooImpl: mock });
            await provider.connect();

            await expect(
                provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 10 })
            ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
        });
    });

    describe("getCapabilities", () => {
        test("returns maxBars=5000, streaming=false", () => {
            const provider = new YahooFinanceProvider();
            const caps = provider.getCapabilities();
            expect(caps.maxBars).toBe(5000);
            expect(caps.streaming).toBe(false);
            expect(caps.supportedIntervals).toContain("1m");
            expect(caps.supportedIntervals).toContain("1d");
        });
    });

    describe("subscribe / unsubscribe (symbol normalization)", () => {
        test("stores symbol mapping on subscribe", async () => {
            const provider = new YahooFinanceProvider();
            await provider.subscribe(["brka", "msft"]);

            expect(provider._symbolMap.has("BRKA")).toBe(true);
            expect(provider._symbolMap.get("BRKA")).toBe("brka");
        });

        test("removes symbol mapping on unsubscribe", async () => {
            const provider = new YahooFinanceProvider();
            await provider.subscribe(["msft"]);
            await provider.unsubscribe(["msft"]);

            expect(provider._symbolMap.has("MSFT")).toBe(false);
        });
    });

    describe("getStatus", () => {
        test("returns connected=false before connect", () => {
            const orig = process.env.YAHOO_API_KEY;
            delete process.env.YAHOO_API_KEY;
            const provider = new YahooFinanceProvider();
            const status = provider.getStatus();
            expect(status.connected).toBe(false);
            expect(status.authorized).toBe(false);
            if (orig !== undefined) process.env.YAHOO_API_KEY = orig;
        });

        test("returns authorized=true after connect with apiKey", async () => {
            const provider = new YahooFinanceProvider({ apiKey: "test" });
            await provider.connect();
            const status = provider.getStatus();
            expect(status.connected).toBe(true);
            expect(status.authorized).toBe(true);
        });
    });
});
