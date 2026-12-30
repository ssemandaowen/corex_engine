"use strict";

const { RiskGateway } = require("../packages/corex-gateway/src/socketx/RiskGateway");
const { SocketXRiskEngine } = require("../engine/core/pipeline/SocketXRiskEngine");

describe("RiskGateway risk engine behavior", () => {
    beforeEach(() => {
        RiskGateway.setExecutionAuthority(null);
    });

    test("SocketXRiskEngine.check rejects drawdown breach", () => {
        const mockBroker = {
            getEquity: () => 800,
            initialCash: 1000,
            getPositionSnapshot: () => ({ positions: {} }),
        };
        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD" };

        const result = SocketXRiskEngine.check(mockBroker, intent);
        expect(result).toBeDefined();
        expect(result.reasonCode).toBe("RISK_LIMIT_EXCEEDED");
    });

    test("SocketXRiskEngine.check accepts within limits", () => {
        const mockBroker = {
            getEquity: () => 950,
            initialCash: 1000,
            getPositionSnapshot: () => ({ positions: {} }),
        };
        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD" };

        expect(SocketXRiskEngine.check(mockBroker, intent)).toBeNull();
    });

    test("SocketXRiskEngine.check blocks ENTER when already in position", () => {
        const mockBroker = {
            getEquity: () => 1000,
            initialCash: 1000,
            getPositionSnapshot: () => ({ positions: { EURUSD: { side: "long" } } }),
        };
        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD" };

        const result = SocketXRiskEngine.check(mockBroker, intent);
        expect(result).toBeDefined();
        expect(result.reasonCode).toBe("RISK_LIMIT_EXCEEDED");
    });

    test("SocketXRiskEngine.check allows scaling when allowScaling is set", () => {
        const mockBroker = {
            getEquity: () => 1000,
            initialCash: 1000,
            getPositionSnapshot: () => ({ positions: { EURUSD: { side: "long" } } }),
        };
        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD", allowScaling: true };

        expect(SocketXRiskEngine.check(mockBroker, intent)).toBeNull();
    });
});

describe("RiskGateway ExecutionAuthority routing", () => {
    beforeEach(() => {
        RiskGateway.setExecutionAuthority(null);
    });

    afterEach(() => {
        RiskGateway.setExecutionAuthority(null);
    });

    test("delegates Socket_X commands with separate account and runtime identities", async () => {
        const authority = { submit: jest.fn().mockResolvedValue({ status: "FILLED", orderId: "o1" }) };
        RiskGateway.setExecutionAuthority(authority);

        const connection = {
            accountId: "cx_pap_account-1",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
        };
        const command = {
            messageId: "message-1",
            runtimeId: connection.runtimeId,
            payload: {
                action: "BUY",
                symbol: "EURUSD",
                quantity: 1,
                orderType: "MARKET",
                stopLoss: 1.09,
                takeProfit: 1.12,
                limitPrice: 1.1,
                targetPositionId: "position-1",
                targetOrderId: "order-1",
            },
        };

        await expect(RiskGateway.submit({ connection, command })).resolves.toMatchObject({ status: "FILLED" });
        expect(authority.submit).toHaveBeenCalledWith({
            runtimeId: connection.runtimeId,
            accountId: connection.accountId,
            source: "socketx",
            idempotencyKey: command.messageId,
            intent: {
                action: "BUY",
                symbol: "EURUSD",
                quantity: 1,
                orderType: "MARKET",
                stopLoss: 1.09,
                takeProfit: 1.12,
                limitPrice: 1.1,
                targetPositionId: "position-1",
                targetOrderId: "order-1",
            },
        });
    });

    test("fails closed when ExecutionAuthority is missing without broker fallback", async () => {
        const result = await RiskGateway.submit({
            connection: { accountId: "cx_pap_account-1", runtimeId: "u1::Alpha::EURUSD::PAPER" },
            command: {
                messageId: "message-1",
                payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
            },
        });

        expect(result).toMatchObject({
            status: "REJECTED",
            reasonCode: "BROKER_ERROR",
        });
        expect(RiskGateway.registerBroker).toBeUndefined();
    });

    test("maps authority errors to rejection results", async () => {
        const authority = {
            submit: jest.fn().mockRejectedValue(Object.assign(new Error("runtime missing"), {
                reasonCode: "RUNTIME_NOT_FOUND",
            })),
        };
        RiskGateway.setExecutionAuthority(authority);

        const result = await RiskGateway.submit({
            connection: { accountId: "cx_pap_account-1", runtimeId: "u1::Alpha::EURUSD::PAPER" },
            command: { messageId: "message-1", payload: { action: "BUY", symbol: "EURUSD", quantity: 1 } },
        });

        expect(result).toMatchObject({ status: "REJECTED", reasonCode: "NOT_FOUND" });
    });

    test("engine startup injects the ExecutionAuthority instance", () => {
        const fs = require("fs");
        const path = require("path");
        const enginePath = path.join(__dirname, "../engine/core/engine.js");
        const engineSource = fs.readFileSync(enginePath, "utf8");

        expect(engineSource).toContain("ExecutionAuthority.instance = new ExecutionAuthority(");
        expect(engineSource).toContain("RiskGateway.setExecutionAuthority(ExecutionAuthority.instance)");
    });
});
