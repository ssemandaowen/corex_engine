"use strict";

const CoreXPaperDriver = require("../packages/corex-broker-contract/src/drivers/CoreXPaperDriver");
const signalProcessingEngine = require("../engine/core/pipeline/SignalProcessingEngine");
const { bus, EVENTS } = require("@events/bus");

describe("PAPER equity risk validation", () => {
    test("an open position at entry price is not treated as an immediate drawdown", async () => {
        const broker = new CoreXPaperDriver({
            runtimeId: "u1::EquityRisk::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
        });
        broker._ready = true;
        broker._lastPrice = 1000;

        const intent = {
            intent: "ENTER",
            side: "long",
            symbol: "EURUSD",
        };
        expect(signalProcessingEngine.validateForCommand({
            broker,
            intent,
            runtimeId: broker.runtimeId,
        })).toEqual({ accepted: true, signal: intent });

        const fill = await broker.submit({
            Symbol: "EURUSD",
            Volume: 2,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(fill.status).toBe("FILLED");
        expect(broker.getEquity()).toBe(10000);
    });

    test("short positions preserve equity at entry and realize mark-to-market profit on close", async () => {
        const broker = new CoreXPaperDriver({
            runtimeId: "u1::ShortEquity::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
        });
        broker._ready = true;

        const entry = await broker.execute({
            intent: "ENTER",
            side: "short",
            symbol: "EURUSD",
            quantity: 2,
        }, { close: 1000, time: Date.now() });

        expect(entry).toBeTruthy();
        expect(broker.getEquity()).toBe(10000);

        const emit = jest.spyOn(bus, "emit");
        const exit = await broker.execute({
            intent: "EXIT",
            side: "short",
            symbol: "EURUSD",
            quantity: 2,
        }, { close: 900, time: Date.now() });

        expect(exit).toBeTruthy();
        expect(broker.getEquity()).toBe(10200);
        const metricsEvent = emit.mock.calls.find(([event]) => event === EVENTS.STRATEGY.METRICS_TICK);
        expect(metricsEvent[1].metrics.totalTrades).toBe(1);
        expect(metricsEvent[1].metrics.netProfit).toBe(200);
        emit.mockRestore();
    });

    test("risk validation blocks exits without a position and duplicate same-side entries", async () => {
        const broker = new CoreXPaperDriver({
            runtimeId: "u1::PositionRisk::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
        });
        broker._ready = true;
        broker._lastPrice = 1000;

        const exitIntent = { intent: "EXIT", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker,
            intent: exitIntent,
            runtimeId: broker.runtimeId,
        })).toBeNull();

        await broker.execute({
            intent: "ENTER",
            side: "long",
            symbol: "EURUSD",
            quantity: 1,
        }, { close: 1000, time: Date.now() });

        const duplicateEntry = { intent: "ENTER", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker,
            intent: duplicateEntry,
            runtimeId: broker.runtimeId,
        })).toBeNull();
    });
});
