"use strict";

const runtimeRegistry = require("../core/runtime/RuntimeRegistry");

const RUNTIME_ID = "user-a::Alpha::EURUSD::PAPER::ACCOUNT::paper-a";

function reserve() {
    return runtimeRegistry.reserve({
        runtimeId: RUNTIME_ID,
        userId: "user-a",
        accountId: "paper-a",
        strategyName: "Alpha",
        symbol: "EURUSD",
        mode: "PAPER",
        owner: "test"
    });
}

function entry() {
    return {
        instance: {},
        broker: {},
        symbol: "EURUSD",
        mode: "PAPER",
        userId: "user-a",
        accountId: "paper-a",
        strategyName: "Alpha",
        actualState: "ACTIVE"
    };
}

describe("Runtime restart under the same identity (R2)", () => {
    afterEach(() => runtimeRegistry.clear());

    test("a removed runtime frees the identity and re-registers with a new ownership token", () => {
        const firstToken = reserve();
        runtimeRegistry.commitReservation(firstToken, entry());

        const committed = runtimeRegistry.get(RUNTIME_ID);
        expect(runtimeRegistry.has(RUNTIME_ID)).toBe(true);
        expect(committed.ownerToken).toBe(firstToken);

        expect(runtimeRegistry.isOwned(RUNTIME_ID)).toBe(true);
        expect(runtimeRegistry.parkedReservations()).toEqual([]);

        expect(runtimeRegistry.delete(RUNTIME_ID, { token: firstToken })).toBe(true);
        expect(runtimeRegistry.has(RUNTIME_ID)).toBe(false);
        expect(runtimeRegistry.isOwned(RUNTIME_ID)).toBe(false);
        expect(runtimeRegistry.parkedReservations()).toEqual([]);

        const secondToken = reserve();
        expect(secondToken).not.toBe(firstToken);

        runtimeRegistry.commitReservation(secondToken, entry());
        const restarted = runtimeRegistry.get(RUNTIME_ID);

        expect(restarted).not.toBe(committed);
        expect(restarted.ownerToken).toBe(secondToken);
        expect(runtimeRegistry.registeredEntries().map((e) => e.runtimeId)).toEqual([RUNTIME_ID]);
    });
});
