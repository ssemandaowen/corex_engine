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
        expect(receivedTicks).toHaveLength(2);
        expect(receivedTicks.map((tick) => tick.price)).toEqual([1.1000, 1.1010]);
        strategy.destroy();
    });

    test("onTick receives every accepted tick, including the tick that closes a bar", () => {
        const receivedTicks = [];
        const receivedBars = [];
        class BothHooksStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            onTick(ctx, tick) {
                receivedTicks.push({ time: tick.time, price: tick.price, isBar: ctx.isBar });
                return null;
            }
            onBar(ctx, bar) {
                receivedBars.push({ time: bar.time, close: bar.close, isBar: ctx.isBar });
                return null;
            }
        }

        const strategy = new BothHooksStrategy({ symbols: ["EURUSD"], timeframe: "1m" });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1000, volume: 2 });
        strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.1010, volume: 3 });

        expect(receivedTicks).toEqual([
            { time: 1_000, price: 1.1000, isBar: false },
            { time: 61_000, price: 1.1010, isBar: false }
        ]);
        expect(receivedBars).toEqual([
            { time: 0, close: 1.1000, isBar: true }
        ]);
        strategy.destroy();
    });

    test("live plot runs after onStart and onBar and can read strategy params", () => {
        const order = [];
        class PlotOrderStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            static params = { marker: { type: "number", default: 7 } };
            onStart() { order.push("start"); }
            onTick() { order.push("tick"); }
            onBar() { order.push("bar"); }
            onPlot(ctx) {
                expect(this.params.marker).toBe(7);
                order.push("plot");
                ctx.plot("marker", this.params.marker);
            }
        }

        const strategy = new PlotOrderStrategy({ symbols: ["EURUSD"], timeframe: "1m" });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1 });
        strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.2 });

        expect(order).toEqual(["start", "tick", "tick", "bar", "plot"]);
        expect(strategy.plotBuffer.getPlotSnapshot().series.marker).toHaveLength(1);
        strategy.destroy();
    });

    test("a tick signal takes priority over a bar signal on the closing tick", () => {
        class CompetingSignalsStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            onTick(ctx, tick) {
                if (tick.time === 61_000) {
                    return { intent: "EXIT", side: "FLAT", source: "tick-stop" };
                }
                return null;
            }
            onBar() {
                return { intent: "ENTER", side: "LONG", source: "bar-entry" };
            }
        }

        const strategy = new CompetingSignalsStrategy({ symbols: ["EURUSD"], timeframe: "1m" });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1 });
        const signal = strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.2 });

        expect(signal).toMatchObject({ intent: "EXIT", source: "tick-stop" });
        strategy.destroy();
    });

    test("a throwing onPlot cannot prevent onBar from executing", () => {
        const bars = [];
        class BrokenPlotStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            onPlot() {
                throw new Error("plot failure");
            }
            onBar(ctx, bar) {
                bars.push(bar);
                return null;
            }
        }

        const strategy = new BrokenPlotStrategy({ symbols: ["EURUSD"], timeframe: "1m" });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1 });
        strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.2 });

        expect(bars).toHaveLength(1);
        strategy.destroy();
    });

    test("the plot series limit cannot prevent a completed bar from trading", () => {
        const bars = [];
        class OverflowPlotStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static timeframe = "1m";
            onPlot(ctx) {
                for (let index = 0; index < 21; index++) ctx.plot(`series-${index}`, index);
            }
            onBar(ctx, bar) {
                bars.push(bar);
                return null;
            }
        }

        const strategy = new OverflowPlotStrategy({
            symbols: ["EURUSD"],
            timeframe: "1m",
            plotBufferOptions: { maxSeriesCount: 20 }
        });
        strategy.onTick({ symbol: "EURUSD", time: 1_000, price: 1.1 });
        strategy.onTick({ symbol: "EURUSD", time: 61_000, price: 1.2 });

        expect(bars).toHaveLength(1);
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

        expect(receivedTicks).toHaveLength(2);
        expect(receivedTicks.map((tick) => tick.price)).toEqual([1.1000, 1.1010]);
        strategy.destroy();
    });
});
