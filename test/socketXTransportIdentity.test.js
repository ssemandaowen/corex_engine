"use strict";

const { SocketXServer } = require("corex-gateway");
const { RiskGateway } = require("../packages/corex-gateway/src/socketx/RiskGateway");
const RuntimeRegistry = require("../engine/core/runtime/RuntimeRegistry");

class MockSocket {
    constructor() { this.handlers = {}; this.sent = []; }
    on(event, handler) { this.handlers[event] = handler; }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {}
}

describe("Socket_X transport identity", () => {
    beforeEach(() => {
        SocketXServer.setAuthVerifier(() => ({ ok: true, userId: "u1" }));
    });

    test("mount server keeps account and runtime identities separate", async () => {
        const socket = new MockSocket();
        const identityResolver = {
            resolve: jest.fn(async ({ accountId, runtimeId }) => ({
                accountId,
                runtimeId,
                userId: "u1",
                mode: "PAPER",
            })),
        };
        const server = new SocketXServer({
            accountResolver: async () => ({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234", userId: "u1", type: "paper", status: "active" }),
            identityResolver,
        });

        server.handleConnection(socket);
        await socket.handlers.message(Buffer.from(JSON.stringify({
            schemaVersion: "2.0",
            kind: "command",
            operation: "socketx.hello",
            messageId: "hello-1",
            correlationId: "corr-1",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
            mode: "paper",
            scope: { accountId: "cx_pap_01HZX89K329RVTNABCDEF1234", runtimeId: "u1::Alpha::EURUSD::PAPER" },
            type: "command",
            timestamp: new Date().toISOString(),
            payload: {
                action: "HELLO",
                accountId: "cx_pap_01HZX89K329RVTNABCDEF1234",
                runtimeId: "u1::Alpha::EURUSD::PAPER",
                role: "controller",
                authToken: "jwt",
            },
        })));

        if (identityResolver.resolve.mock.calls.length === 0) {
            throw new Error(`HELLO dispatch did not reach resolver: ${JSON.stringify(socket.sent)}`);
        }
        expect(identityResolver.resolve).toHaveBeenCalledWith(expect.objectContaining({
            accountId: "cx_pap_01HZX89K329RVTNABCDEF1234",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
        }));
        const connection = Array.from(server.connections.values())[0];
        expect(connection.accountId).toBe("cx_pap_01HZX89K329RVTNABCDEF1234");
        expect(connection.runtimeId).toBe("u1::Alpha::EURUSD::PAPER");
        expect(server.runtimeIdClaims.has("cx_pap_01HZX89K329RVTNABCDEF1234")).toBe(true);
        expect(server.runtimeIdClaims.has("u1::Alpha::EURUSD::PAPER")).toBe(false);
        expect(socket.sent.some((item) => item.payload?.eventType === "HELLO_ACK")).toBe(true);

        server.destroy();
        expect(server.runtimeIdClaims.size).toBe(0);
    });

    test("observer cleanup removes the account-scoped observer entry", async () => {
        const accountId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const runtimeId = "u1::Alpha::EURUSD::PAPER";
        const socket = new MockSocket();
        const server = new SocketXServer({
            identityResolver: {
                resolve: jest.fn(async () => ({
                    accountId,
                    runtimeId,
                    userId: "u1",
                    mode: "PAPER",
                    account: { type: "paper" },
                })),
            },
        });

        server.handleConnection(socket);
        await socket.handlers.message(Buffer.from(JSON.stringify({
            schemaVersion: "2.0",
            kind: "command",
            operation: "socketx.hello",
            messageId: "hello-observer",
            correlationId: "corr-observer",
            runtimeId,
            mode: "paper",
            scope: { accountId, runtimeId },
            type: "command",
            timestamp: new Date().toISOString(),
            payload: { action: "HELLO", accountId, runtimeId, role: "observer", authToken: "jwt" },
        })));

        expect(server.accountObservers.get(accountId)?.size).toBe(1);
        socket.handlers.close();
        expect(server.accountObservers.has(accountId)).toBe(false);
        server.destroy();
    });

    test("rejects commands carrying another runtime identity before authority dispatch", async () => {
        const accountId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const runtimeId = "u1::Alpha::EURUSD::PAPER";
        const socket = new MockSocket();
        const authority = { submit: jest.fn() };
        RiskGateway.setExecutionAuthority(authority);
        const server = new SocketXServer({
            identityResolver: {
                resolve: jest.fn(async () => ({
                    accountId,
                    runtimeId,
                    userId: "u1",
                    mode: "PAPER",
                    account: { type: "paper" },
                })),
            },
        });

        server.handleConnection(socket);
        await socket.handlers.message(Buffer.from(JSON.stringify({
            schemaVersion: "2.0",
            kind: "command",
            operation: "socketx.hello",
            messageId: "hello-identity",
            correlationId: "corr-identity",
            runtimeId,
            mode: "paper",
            scope: { accountId, runtimeId },
            type: "command",
            timestamp: new Date().toISOString(),
            payload: { action: "HELLO", accountId, runtimeId, role: "controller", authToken: "jwt" },
        })));

        const mismatchedCommands = [
            {
                messageId: "command-wrong-runtime",
                runtimeId: "u2::Alpha::EURUSD::PAPER",
                scope: { accountId, runtimeId: "u2::Alpha::EURUSD::PAPER" },
            },
            {
                messageId: "command-wrong-account",
                runtimeId,
                scope: { accountId: "cx_pap_other", runtimeId },
            },
        ];
        for (const commandIdentity of mismatchedCommands) {
            await socket.handlers.message(Buffer.from(JSON.stringify({
                schemaVersion: "2.0",
                kind: "command",
                operation: "socketx.command",
                correlationId: "corr-command",
                mode: "paper",
                type: "command",
                timestamp: new Date().toISOString(),
                payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
                ...commandIdentity,
            })));
        }

        expect(socket.sent.filter((item) => item.payload?.reasonCode === "UNAUTHORIZED")).toHaveLength(2);
        expect(authority.submit).not.toHaveBeenCalled();
        server.destroy();
        RiskGateway.setExecutionAuthority(null);
    });
});
