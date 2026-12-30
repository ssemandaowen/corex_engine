"use strict";

const stateController = require("../../utils/stateController");

describe("runtime state ledger terminal transitions", () => {
    beforeEach(() => stateController.resetAll());

    test("allows OFFLINE to STOPPED so the state ledger matches runtime termination", () => {
        expect(stateController.getStatus("user-a::Alpha")).toBe("OFFLINE");

        expect(stateController.commit("user-a::Alpha", "STOPPED", { reason: "explicit_stop" })).toBe(true);

        expect(stateController.getStatus("user-a::Alpha")).toBe("STOPPED");
    });

    test("allows WARMING_UP to DEGRADED and then to STOPPED", () => {
        expect(stateController.commit("user-a::Alpha", "WARMING_UP")).toBe(true);
        expect(stateController.commit("user-a::Alpha", "DEGRADED", { reason: "warmup_incomplete" })).toBe(true);
        expect(stateController.getStatus("user-a::Alpha")).toBe("DEGRADED");
        expect(stateController.commit("user-a::Alpha", "STOPPED", { reason: "explicit_stop" })).toBe(true);
        expect(stateController.getStatus("user-a::Alpha")).toBe("STOPPED");
    });
});
