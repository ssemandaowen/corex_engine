"use strict";

const { Strategy } = require("../index");

describe("Strategy live tick-to-bar dispatch", () => {
    test("candle-based strategies receive completed candles through onBar", () => {
        const receivedBars = [];
        const receivedTicks = [];

        class LiveBarStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";

            onBar(ctx, bar) {
                receivedBars.push({ ...bar });
                return null;
            }

            onTick(ctx, tick) {
                receivedTicks.push({ ...tick });
                return null;
            }
        }

        const strategy = new LiveBarStrategy({ symbols: ["EURUSD"], timeframe: "1m" });

        // First tick opens a candle; the next timeframe tick closes it.
        expect(strategy.onTick({
            symbol: "EURUSD", time: 1_000, price: 1.1000, volume: 2
        })).toBeNull();
        expect(receivedBars).toHaveLength(0);

        strategy.onTick({
            symbol: "EURUSD", time: 61_000, price: 1.1010, volume: 3
        });

        expect(receivedBars).toHaveLength(1);
        expect(receivedBars[0]).toMatchObject({
            symbol: "EURUSD",
            time: 0,
            open: 1.1000,
            high: 1.1000,
            low: 1.1000,
            close: 1.1000,
            volume: 2
        });
        expect(receivedTicks).toHaveLength(0);
        strategy.destroy();
    });

    test("tick-only hooks remain supported for candle-based strategies", () => {
        const receivedTicks = [];
        class TickOnlyStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            onTick(ctx, tick) {
                receivedTicks.push({ ...tick });
                return null;
            }
        }

        const strategy = new TickOnlyStrategy({ symbols: ["EURUSD"], timeframe: "1m" });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1000 });
        strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.1010 });

        expect(receivedTicks).toHaveLength(1);
        expect(receivedTicks[0].price).toBe(1.1010);
        strategy.destroy();
    });
});
