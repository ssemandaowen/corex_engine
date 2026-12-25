"use strict";

const { TwelveDataProvider } = require("../src/providers/TwelveDataProvider");

describe("TwelveDataProvider source identity", () => {
    test("tags normalized websocket and REST ticks with the runtime source id", async () => {
        const broker = {
            _normalize: jest.fn(() => ({ symbol: "eur/usd", price: 1.1 })),
            fetchLatestPrice: jest.fn(async () => ({ symbol: "eur/usd", price: 1.2 })),
            cleanup: jest.fn(async () => {}),
        };
        const provider = new TwelveDataProvider({ broker, sourceId: "runtime-a" });

        expect(broker._normalize({})).toMatchObject({ symbol: "EURUSD", sourceId: "runtime-a" });
        await expect(broker.fetchLatestPrice("EURUSD")).resolves.toMatchObject({
            symbol: "EURUSD",
            sourceId: "runtime-a",
        });
        await provider.cleanup();
    });
});
