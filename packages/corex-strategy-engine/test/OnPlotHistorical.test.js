"use strict";

const { Strategy } = require("../src/Strategy");
const Frame = require("../src/kernel/Frame");

class HistoricalPlotStrategy extends Strategy {
    static symbols = ["EURUSD"];
    static timeframe = "1m";
    static lookback = 5;
    static indicators = {
        ema: { type: "EMA", period: 3, source: "close" }
    };

    onPlot(ctx, bar) {
        ctx.plot("ema", ctx.indicators.ema.value, { placement: "overlay", type: "line" });
        ctx.plot("momentum", bar.close - bar.open, { placement: "pane", pane: "Momentum", type: "line" });
    }

    onBar() {
        throw new Error("onBar must not run during historical plotting");
    }

    onStart() {
        throw new Error("onStart must not run during historical plotting");
    }
}

function makeFrame(index, close) {
    const time = (index + 1) * 60_000;
    const frame = new Frame();
    frame.load({ symbol: "EURUSD", time, open: close - 0.01, high: close + 0.02, low: close - 0.02, close, volume: 10 });
    return frame;
}

describe("onPlot historical and restricted evaluation", () => {
    test("produces timestamp-aligned EMA and custom plot history without trading hooks", () => {
        const strategy = new HistoricalPlotStrategy({ symbols: ["EURUSD"] });
        const bars = [1.10, 1.11, 1.12, 1.13, 1.14].map((close, i) => makeFrame(i, close));

        strategy._ensureInitialized();
        const ema = strategy._indicatorManager.getIndicatorValue("ema");
        const updateSpy = jest.spyOn(ema, "update");
        const results = [];
        for (const frame of bars) {
            strategy.dataManager.ingestBar(frame);
            strategy._indicatorManager.updateIndicators(frame);
            results.push(strategy._evaluatePlotHistorical([frame]));
        }
        expect(updateSpy).toHaveBeenCalledTimes(bars.length);
        expect(results.every((result) => result.ok && result.implemented)).toBe(true);

        const snapshot = strategy.plotBuffer.getPlotSnapshot();
        expect(snapshot.series.ema.map((point) => point.time)).toEqual([180_000, 240_000, 300_000]);
        expect(snapshot.series.ema.at(-1).value).toBeCloseTo(1.13, 10);
        expect(snapshot.series.momentum).toHaveLength(5);
        expect(snapshot.seriesMetadata.ema).toMatchObject({ placement: "overlay", type: "line" });
        expect(snapshot.seriesMetadata.momentum).toMatchObject({ placement: "pane", pane: "Momentum", type: "line" });
    });

    test("a failing historical onPlot is isolated and later warmup frames still plot", () => {
        let calls = 0;
        class WarmupResilientStrategy extends Strategy {
            static symbols = ["EURUSD"];
            onPlot(ctx, bar) {
                calls++;
                if (calls === 1) throw new Error("first warmup plot failed");
                ctx.plot("warmup", bar.close);
            }
        }

        const strategy = new WarmupResilientStrategy({ symbols: ["EURUSD"] });
        const result = strategy._evaluatePlotHistorical([
            makeFrame(0, 1.10),
            makeFrame(1, 1.11)
        ]);

        expect(result).toMatchObject({ ok: true, implemented: true, points: 1 });
        expect(calls).toBe(2);
        expect(strategy.plotBuffer.getPlotSnapshot().series.warmup).toEqual([
            { time: 120_000, value: 1.11 }
        ]);
        strategy.destroy();
    });

    test("onPlot is bound to the strategy while its plot context remains restricted", () => {
        class RestrictedStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static params = { threshold: { type: "number", default: 1 } };
            static indicators = { ema: { type: "EMA", period: 2 } };
            onPlot(ctx) {
                expect(this).toBeInstanceOf(RestrictedStrategy);
                expect(this.params.threshold).toBe(1);
                expect(ctx.go).toBeUndefined();
                expect(ctx.flat).toBeUndefined();
                expect(ctx.state).toBeUndefined();
                expect(ctx.position).toBeUndefined();
                expect(ctx.mark).toBeUndefined();
                expect(ctx.indicators.ema.core).toBeUndefined();
                expect(Object.isFrozen(ctx.indicators.ema)).toBe(true);
                expect(Object.isFrozen(ctx.params)).toBe(true);
                ctx.plot("custom", 123);
            }
        }
        const strategy = new RestrictedStrategy({ symbols: ["EURUSD"] });
        strategy._evaluatePlotLive(makeFrame(0, 1.10).toPacket(), true, null);
        expect(strategy.plotBuffer.getPlotSnapshot().series.custom).toEqual([{ time: 60_000, value: 123 }]);
    });
});
