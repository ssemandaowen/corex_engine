"use strict";

const ExecutionAuthority = require("../engine/core/execution/ExecutionAuthority");

function createRegistry(entry) {
    return {
        get: jest.fn((runtimeId) => runtimeId === "u1::Demo::EURUSD::PAPER" ? entry : null),
    };
}

describe("ExecutionAuthority server-owned order entry", () => {
    test("uses the RuntimeRegistry broker and normalizes BUY", async () => {
        const broker = {
            handle: jest.fn().mockResolvedValue({ status: "FILLED", orderId: "o1", avgFillPrice: 1.1 }),
        };
        const authority = new ExecutionAuthority({
            registry: createRegistry({ broker, accountId: "cx_pap_1", mode: "PAPER" }),
        });

        const result = await authority.submit({
            runtimeId: "u1::Demo::EURUSD::PAPER",
            accountId: "cx_pap_1",
            source: "socketx",
            intent: { action: "BUY", symbol: "eurusd", quantity: 2 },
        });

        expect(result.status).toBe("FILLED");
        expect(broker.handle).toHaveBeenCalledWith(expect.objectContaining({
            intent: "ENTER", side: "long", symbol: "EURUSD", quantity: 2,
        }));
    });

    test("rejects an account/runtime mismatch before dispatch", async () => {
        const broker = { handle: jest.fn() };
        const authority = new ExecutionAuthority({
            registry: createRegistry({ broker, accountId: "cx_pap_1", mode: "PAPER" }),
        });

        await expect(authority.submit({
            runtimeId: "u1::Demo::EURUSD::PAPER",
            accountId: "cx_pap_2",
            source: "socketx",
            intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        })).rejects.toMatchObject({ reasonCode: "UNAUTHORIZED" });
        expect(broker.handle).not.toHaveBeenCalled();
    });

    test("fails closed when RuntimeRegistry has no broker", async () => {
        const authority = new ExecutionAuthority({ registry: { get: () => null } });
        await expect(authority.submit({
            runtimeId: "missing::runtime",
            intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        })).rejects.toMatchObject({ reasonCode: "RUNTIME_NOT_FOUND" });
    });

    test("blocks at the risk engine and does not dispatch", async () => {
        const broker = { handle: jest.fn() };
        const authority = new ExecutionAuthority({
            registry: createRegistry({ broker, accountId: null, mode: "PAPER" }),
            riskEngine: { check: jest.fn(() => ({ reasonCode: "RISK_LIMIT_EXCEEDED", reason: "blocked" })) },
        });

        const result = await authority.submit({
            runtimeId: "u1::Demo::EURUSD::PAPER",
            source: "strategy",
            intent: { intent: "ENTER", side: "long", symbol: "EURUSD", quantity: 1 },
        });

        expect(result.status).toBe("REJECTED");
        expect(result.reasonCode).toBe("RISK_LIMIT_EXCEEDED");
        expect(broker.handle).not.toHaveBeenCalled();
    });

    test("returns the cached result for a duplicate source idempotency key", async () => {
        const broker = { handle: jest.fn().mockResolvedValue({ status: "FILLED", orderId: "o1" }) };
        const authority = new ExecutionAuthority({ registry: createRegistry({ broker, accountId: "cx_pap_1", mode: "PAPER" }) });
        const request = {
            runtimeId: "u1::Demo::EURUSD::PAPER",
            accountId: "cx_pap_1",
            source: "socketx",
            idempotencyKey: "message-1",
            intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        };

        const first = await authority.submit(request);
        const second = await authority.submit(request);

        expect(first.status).toBe("FILLED");
        expect(second.duplicate).toBe(true);
        expect(broker.handle).toHaveBeenCalledTimes(1);
    });

    test("routes MODIFY and CANCEL through broker methods", async () => {
        const broker = {
            modify: jest.fn().mockResolvedValue({ status: "MODIFIED" }),
            cancel: jest.fn().mockResolvedValue({ status: "CANCELLED" }),
        };
        const authority = new ExecutionAuthority({ registry: createRegistry({ broker, accountId: null }) });

        await expect(authority.submit({
            runtimeId: "u1::Demo::EURUSD::PAPER",
            intent: { intent: "MODIFY", symbol: "EURUSD", quantity: 1, targetPositionId: "p1", stopLoss: 1.09 },
        })).resolves.toMatchObject({ status: "MODIFIED" });
        await expect(authority.submit({
            runtimeId: "u1::Demo::EURUSD::PAPER",
            intent: { intent: "CANCEL", symbol: "EURUSD", quantity: 1, targetOrderId: "o1" },
        })).resolves.toMatchObject({ status: "CANCELLED" });

        expect(broker.modify).toHaveBeenCalledWith("p1", { stopLoss: 1.09, takeProfit: undefined });
        expect(broker.cancel).toHaveBeenCalledWith("o1");
    });
});
