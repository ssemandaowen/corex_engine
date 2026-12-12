"use strict";

const stateManager = require("@utils/stateController");

describe("StateController compilation failure transitions", () => {
    beforeEach(() => stateManager.resetAll());

    test("allows a strategy compile failure to transition from OFFLINE to ERROR", () => {
        const strategyId = "u1::CompileFailure";

        expect(stateManager.getStatus(strategyId)).toBe("OFFLINE");
        expect(stateManager.commit(strategyId, "ERROR", { reason: "compile_failed" })).toBe(true);
        expect(stateManager.getStatus(strategyId)).toBe("ERROR");
    });
});
