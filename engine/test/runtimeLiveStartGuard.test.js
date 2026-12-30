"use strict";

const strategyLoader = require("../strategyLoader");

describe("lower-level LIVE runtime start guard", () => {
    test("rejects LIVE before loading or booting a strategy", async () => {
        const result = await strategyLoader.startStrategy("user-a::Alpha", {
            userId: "user-a",
            accountId: "account-a",
            mode: "LIVE",
            symbol: "EURUSD",
        });

        expect(result).toEqual({ ok: false, reason: "LIVE_EXECUTION_NOT_READY" });
        expect(strategyLoader.isStartInFlight("user-a::Alpha")).toBe(false);
    });
});
