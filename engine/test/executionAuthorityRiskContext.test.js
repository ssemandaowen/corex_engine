"use strict";

const ExecutionAuthority = require("../core/execution/ExecutionAuthority");

describe("ExecutionAuthority account risk context", () => {
    test("passes the selected runtime identity and account entry to the universal risk engine", async () => {
        const entry = {
            runtimeId: "u1::strategy::EURUSD::PAPER::ACCOUNT::acct-1",
            accountId: "acct-1",
            mode: "PAPER",
            broker: { handle: jest.fn().mockResolvedValue({ status: "FILLED" }) },
            riskSettingsSnapshot: { schemaVersion: 1, settingsVersion: 3, maxDrawdownPct: 4 },
        };
        const registry = { get: jest.fn(() => entry) };
        const check = jest.fn(() => null);
        const authority = new ExecutionAuthority({ registry, riskEngine: { check } });

        await authority.submit({
            runtimeId: entry.runtimeId,
            accountId: entry.accountId,
            source: "socketx",
            intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        });

        expect(check).toHaveBeenCalledWith(
            entry.broker,
            expect.objectContaining({ intent: "ENTER", symbol: "EURUSD" }),
            expect.objectContaining({
                runtimeId: entry.runtimeId,
                accountId: entry.accountId,
                entry,
            })
        );
    });
});
