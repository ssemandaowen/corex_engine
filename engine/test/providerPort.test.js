"use strict";

const {
    createEngineProviderPort,
    normalizeBars,
    createArrayBarSource
} = require("../adapters/backtest/providerPort");

describe("package backtest provider port", () => {
    test("preserves unknown volume and emits NaN sentinel for the typed-array package boundary", async () => {
        const provider = {
            fetchHistory: jest.fn(async () => [
                { time: 2000, open: 11, high: 13, low: 10, close: 12, volume: null },
                { time: 1000, open: 10, high: 12, low: 9, close: 11, volume: 4 }
            ])
        };
        const signal = new AbortController().signal;
        const port = createEngineProviderPort({ fetchHistory: provider });
        const source = await port.open({
            options: { symbol: "AAPL", interval: "1d", outputsize: 2 }
        }, {
            market: { symbol: "AAPL", timeframe: "1d" },
            signal
        });
        const chunks = [];
        for await (const chunk of source.chunks({ signal })) chunks.push(chunk);
        expect(provider.fetchHistory).toHaveBeenCalledWith({
            symbol: "AAPL", interval: "1d", outputsize: 2, signal
        });
        expect(chunks).toHaveLength(1);
        expect(Number.isNaN(chunks[0].volume[1])).toBe(true);
    });

    test("rejects malformed OHLC rows and preserves nullable volume in normalized bars", () => {
        const bars = normalizeBars([
            { time: 1, open: 10, high: 12, low: 9, close: 11, volume: null },
            { time: 2, open: 10, high: 9, low: 8, close: 11, volume: 5 },
            { time: 3, open: 10, high: 12, low: 9, close: 11, volume: 3 }
        ]);
        expect(bars).toHaveLength(2);
        expect(bars[0].volume).toBeNull();
        expect(bars[1].time).toBe(3);
    });

    test("fails when provider response contains no valid bars", () => {
        expect(() => normalizeBars([
            { time: 1, open: 10, high: 9, low: 8, close: 11, volume: 1 }
        ])).toThrow("Provider returned no usable bars");
    });

    test("maps unknown volume to a NaN sentinel in chunk arrays", async () => {
        const source = createArrayBarSource([
            { time: 1, open: 10, high: 12, low: 9, close: 11, volume: null }
        ]);
        const chunks = [];
        for await (const chunk of source.chunks()) chunks.push(chunk);
        expect(Number.isNaN(chunks[0].volume[0])).toBe(true);
    });
});
