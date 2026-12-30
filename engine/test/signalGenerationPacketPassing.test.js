"use strict";

const signalGenerationEngine = require("../core/pipeline/SignalGenerationEngine");

describe("signal-generation packet passing to strategy hooks", () => {
    afterEach(() => jest.restoreAllMocks());

    test("onTick receives the tick packet as its first argument", () => {
        const packet = { symbol: "EURUSD", price: 1.1000, time: 1000 };
        const onTickMock = jest.fn(() => null);
        const runtimeId = "user-a::PacketPassing::EURUSD::PAPER";
        const entry = {
            userId: "user-a",
            symbol: "EURUSD",
            instance: {
                isWarmedUp: () => true,
                onTick: onTickMock,
                params: {},
                currentBar: null,
                timeframe: "1m"
            },
            broker: { getEquity: () => 10000, initialCash: 10000 }
        };

        signalGenerationEngine._callStrategy(entry, packet, { source: "tick", seqNum: 1 });

        expect(onTickMock).toHaveBeenCalledTimes(1);
        expect(onTickMock).toHaveBeenCalledWith(packet);
    });

    test("dataManager.updateTick receives a Frame instance, not a raw packet object", () => {
        const packet = { symbol: "EURUSD", time: 1000, price: 1.1000, volume: 10 };
        const updateTickMock = jest.fn(() => ({ closed: false }));
        const dataManager = { updateTick: updateTickMock };
        const runtimeId = "user-a::FramePassing::EURUSD::PAPER";
        const entry = {
            userId: "user-a",
            symbol: "EURUSD",
            instance: {
                isWarmedUp: () => true,
                dataManager,
                params: {},
                currentBar: null,
                timeframe: "1m"
            },
            broker: { getEquity: () => 10000, initialCash: 10000 }
        };

        signalGenerationEngine._callStrategy(entry, packet, { source: "tick", seqNum: 1 });

        expect(updateTickMock).toHaveBeenCalledTimes(1);
        const [arg] = updateTickMock.mock.calls[0];
        expect(arg).toBeInstanceOf(require("corex-strategy-engine/src/kernel/Frame"));
        expect(arg.symbol).toBe("EURUSD");
        expect(arg.price).toBe(1.1000);
        expect(arg.t).toBe(1000);
    });

    test("invalid packet is rejected without calling updateTick", () => {
        const dataManager = { updateTick: jest.fn(() => ({ closed: false })) };
        const runtimeId = "user-a::RejectedPacket::EURUSD::PAPER";
        const entry = {
            userId: "user-a",
            symbol: "EURUSD",
            instance: {
                isWarmedUp: () => true,
                dataManager,
                params: {},
                currentBar: null,
                timeframe: "1m"
            },
            broker: { getEquity: () => 10000, initialCash: 10000 }
        };

        const result = signalGenerationEngine._callStrategy(entry, { bad: "packet" }, { source: "tick", seqNum: 1 });

        expect(result).toBeNull();
        expect(dataManager.updateTick).not.toHaveBeenCalled();
    });
});
