"use strict";

jest.mock("@core/strategyLoader", () => ({
    startStrategy: jest.fn(async () => ({ ok: true, runtimeId: "user-1::Alpha::EURUSD::PAPER::ACCOUNT::acct-1" }))
}));

jest.mock("@core/services/runtimeConnectionSelection", () => ({
    resolveRuntimeDataConnection: jest.fn()
}));

const bootloader = require("@core/strategyLoader");
const { resolveRuntimeDataConnection } = require("@core/services/runtimeConnectionSelection");
const loader = require("@core/core/loader/StrategyLoader");

describe("StrategyLoader execution start connection enforcement", () => {
    beforeEach(() => {
        bootloader.startStrategy.mockClear();
        resolveRuntimeDataConnection.mockReset();
    });

    test("pins the account-owned connection selected by the server", async () => {
        resolveRuntimeDataConnection.mockResolvedValue({
            ok: true,
            accountId: "acct-1",
            connectionId: "data-1",
            connectorType: "twelvedata",
            settingsVersion: 3
        });

        const result = await loader.start("user-1::Alpha", {
            mode: "PAPER",
            accountId: "acct-1",
            symbol: "EURUSD",
            params: { quantity: 1 }
        });

        expect(result.ok).toBe(true);
        expect(resolveRuntimeDataConnection).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: undefined,
            settingsVersion: undefined
        });
        expect(bootloader.startStrategy).toHaveBeenCalledWith("user-1::Alpha", expect.objectContaining({
            mode: "PAPER",
            accountId: "acct-1",
            symbol: "EURUSD",
            dataConnectionId: "data-1",
            dataConnectionSettingsVersion: 3
        }));
    });

    test("does not start a runtime when connection selection fails", async () => {
        resolveRuntimeDataConnection.mockResolvedValue({
            ok: false,
            reason: "DATA_CONNECTION_SELECTION_REQUIRED"
        });

        const result = await loader.start("user-1::Alpha", {
            mode: "PAPER",
            accountId: "acct-1",
            symbol: "EURUSD"
        });

        expect(result).toMatchObject({ ok: false, reason: "DATA_CONNECTION_SELECTION_REQUIRED" });
        expect(bootloader.startStrategy).not.toHaveBeenCalled();
    });

    test("uses a caller-provided connection and revision without re-picking", async () => {
        resolveRuntimeDataConnection.mockResolvedValue({
            ok: true,
            accountId: "acct-1",
            connectionId: "data-2",
            connectorType: "oanda",
            settingsVersion: 8
        });

        await loader.start("user-1::Alpha", {
            mode: "PAPER",
            accountId: "acct-1",
            symbol: "EURUSD",
            dataConnectionId: "data-2",
            dataConnectionSettingsVersion: 8
        });

        expect(resolveRuntimeDataConnection).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: "data-2",
            settingsVersion: 8
        });
        expect(bootloader.startStrategy).toHaveBeenCalledWith("user-1::Alpha", expect.objectContaining({
            dataConnectionId: "data-2",
            dataConnectionSettingsVersion: 8
        }));
    });

    test("leaves non-execution modes untouched", async () => {
        await loader.start("user-1::Alpha", { mode: "BACKTEST", symbol: "EURUSD" });

        expect(resolveRuntimeDataConnection).not.toHaveBeenCalled();
        expect(bootloader.startStrategy).toHaveBeenCalledWith("user-1::Alpha", {
            mode: "BACKTEST",
            symbol: "EURUSD"
        });
    });
});