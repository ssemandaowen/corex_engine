"use strict";

const { server, start, stop } = require("../server");
const broadcaster = require("../services/broadcaster");
const accountingExecutionService = require("../services/accountingExecutionService");
const socketXTransport = require("../services/socketXTransport");
const { RuntimeBrokerFactory } = require("corex-broker-contract");

describe("CoreX server Socket_X transport lifecycle boundary", () => {
    let listening;

    beforeEach(() => {
        listening = false;
        Object.defineProperty(server, "listening", {
            configurable: true,
            get: () => listening,
        });

        jest.spyOn(server, "listen").mockImplementation((_port, callback) => {
            listening = true;
            queueMicrotask(() => callback?.());
            return server;
        });
        jest.spyOn(server, "close").mockImplementation((callback) => {
            listening = false;
            callback?.();
            return server;
        });
        jest.spyOn(broadcaster, "initServer").mockImplementation(() => {});
        jest.spyOn(broadcaster, "stop").mockImplementation(() => {});
        jest.spyOn(accountingExecutionService, "start").mockImplementation(() => {});
        jest.spyOn(accountingExecutionService, "stop").mockResolvedValue();
        jest.spyOn(RuntimeBrokerFactory, "setExecutionFillHandler").mockImplementation(() => {});
        jest.spyOn(socketXTransport, "close");
    });

    afterEach(async () => {
        if (listening) await stop();
        jest.restoreAllMocks();
        delete server.listening;
    });

    test("startup mounts the /socketx upgrade with the engine transport and shutdown closes it", async () => {
        const initialErrorHandlers = server.listenerCount("error");
        const initSpy = jest.spyOn(socketXTransport, "initServer");
        const upgradeSpy = jest.spyOn(socketXTransport, "handleUpgrade").mockReturnValue(true);

        await expect(start()).resolves.toBe(server);

        expect(server.listen).toHaveBeenCalledTimes(1);
        expect(broadcaster.initServer).toHaveBeenCalledWith(server);
        expect(accountingExecutionService.start).toHaveBeenCalledTimes(1);
        expect(RuntimeBrokerFactory.setExecutionFillHandler).toHaveBeenCalledWith(accountingExecutionService.handleFill);
        expect(server.listenerCount("error")).toBe(initialErrorHandlers);

        expect(initSpy).toHaveBeenCalledTimes(1);
        expect(initSpy.mock.calls[0][0].getServer).toBeInstanceOf(Function);

        const upgradeHandler = server.listeners("upgrade").at(-1);
        const socket = { destroy: jest.fn() };
        await upgradeHandler(
            { url: "/socketx", headers: { host: "localhost" } },
            socket,
            Buffer.alloc(0),
        );
        expect(upgradeSpy).toHaveBeenCalledTimes(1);
        expect(socket.destroy).not.toHaveBeenCalled();

        await stop();

        expect(server.close).toHaveBeenCalledTimes(1);
        expect(socketXTransport.close).toHaveBeenCalledTimes(1);
        expect(broadcaster.stop).toHaveBeenCalledTimes(1);
        expect(accountingExecutionService.stop).toHaveBeenCalledTimes(1);
        expect(RuntimeBrokerFactory.setExecutionFillHandler).toHaveBeenCalledWith(null);
        expect(server.listeners("upgrade")).not.toContain(upgradeHandler);
    });

    test("an unknown upgrade path is still rejected", async () => {
        jest.spyOn(socketXTransport, "handleUpgrade").mockReturnValue(true);
        await start();

        const upgradeHandler = server.listeners("upgrade").at(-1);
        const socket = { destroy: jest.fn() };
        await upgradeHandler(
            { url: "/not-a-transport", headers: { host: "localhost" } },
            socket,
            Buffer.alloc(0),
        );

        expect(socketXTransport.handleUpgrade).not.toHaveBeenCalled();
        expect(socket.destroy).toHaveBeenCalledTimes(1);
    });
});
