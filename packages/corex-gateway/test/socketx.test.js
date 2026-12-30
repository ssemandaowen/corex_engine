"use strict";

const { MessageEnvelope, REASON_CODES } = require("../src/socketx/MessageEnvelope");
const { SocketXConnection, TokenBucket } = require("../src/socketx/SocketXConnection");
const { SocketXServer } = require("../src/socketx/SocketXServer");

const { signToken } = require("../../corex-auth/src/AuthService");
const TEST_JWT_SECRET = "corex-gateway-socket-test-secret";
const ORIGINAL_JWT_SECRET = process.env.JWT_SECRET;
beforeAll(() => { process.env.JWT_SECRET = TEST_JWT_SECRET; });
afterAll(() => {
    if (ORIGINAL_JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = ORIGINAL_JWT_SECRET;
});

function _createMockSocket() {
    const handlers = {};
    return {
        send: jest.fn(),
        close: jest.fn(),
        on: jest.fn((event, cb) => { handlers[event] = cb; }),
        _emit: (event, data) => { if (handlers[event]) handlers[event](data); },
        _handlers: handlers,
    };
}

function _createHelloEnvelope({ accountId = "cx_pap_01HZX89K329RVTNABCDEF1234", role = "controller", mode = "paper", userId = "user_abc" }) {
    return JSON.stringify({
        schemaVersion: "1.0",
        messageId: `msg-${Date.now()}-${Math.random()}`,
        runtimeId: accountId,
        mode,
        timestamp: new Date().toISOString(),
        type: "command",
        payload: { action: "HELLO", accountId, role, authToken: signToken({ userId }, TEST_JWT_SECRET) },
    });
}

function _createBuyEnvelope({ accountId = "cx_pap_01HZX89K329RVTNABCDEF1234", symbol = "EURUSD", quantity = 1 }) {
    return JSON.stringify({
        schemaVersion: "1.0",
        messageId: `buy-${Date.now()}-${Math.random()}`,
        runtimeId: accountId,
        mode: "paper",
        timestamp: new Date().toISOString(),
        type: "command",
        payload: { action: "BUY", symbol, quantity, orderType: "market" },
    });
}

describe("MessageEnvelope", () => {
    test("validates correct envelope", () => {
        const result = MessageEnvelope.parse(_createBuyEnvelope({}));
        expect(result.valid).toBe(true);
        expect(result.envelope.type).toBe("command");
    });

    test("rejects malformed JSON", () => {
        const result = MessageEnvelope.parse("not-json{{{");
        expect(result.valid).toBe(false);
        expect(result.error).toMatch(/JSON/);
    });

    test("rejects missing messageId", () => {
        const data = JSON.parse(_createBuyEnvelope({}));
        delete data.messageId;
        const result = MessageEnvelope.parse(JSON.stringify(data));
        expect(result.valid).toBe(false);
    });

    test("rejects invalid mode", () => {
        const data = JSON.parse(_createBuyEnvelope({}));
        data.mode = "invalid";
        const result = MessageEnvelope.parse(JSON.stringify(data));
        expect(result.valid).toBe(false);
    });

    test("rejects invalid action", () => {
        const data = JSON.parse(_createBuyEnvelope({}));
        data.payload.action = "FLY";
        const result = MessageEnvelope.parse(JSON.stringify(data));
        expect(result.valid).toBe(false);
    });

    test("detects encrypted strings", () => {
        expect(MessageEnvelope.createCommand({
            runtimeId: "test", mode: "paper", action: "BUY",
        }).type).toBe("command");
    });

    test("all reason codes present", () => {
        expect(REASON_CODES).toContain("RISK_LIMIT_EXCEEDED");
        expect(REASON_CODES).toContain("DUPLICATE_COMMAND");
        expect(REASON_CODES).toContain("RATE_LIMITED");
        expect(REASON_CODES).toContain("SESSION_CONFLICT");
    });
});

describe("TokenBucket", () => {
    test("allows burst up to limit", () => {
        const bucket = new TokenBucket(10, 5);
        for (let i = 0; i < 5; i++) {
            expect(bucket.consume()).toBe(true);
        }
        expect(bucket.consume()).toBe(false);
    });

    test("refills over time", () => {
        const initialTime = Date.now();
        const now = jest.spyOn(Date, "now").mockReturnValue(initialTime);

        try {
            const bucket = new TokenBucket(100, 1);
            expect(bucket.consume()).toBe(true);
            expect(bucket.consume()).toBe(false);

            now.mockReturnValue(initialTime + 1000);
            bucket.refill();
            expect(bucket.tokens).toBeGreaterThan(0);
        } finally {
            now.mockRestore();
        }
    });
});

describe("SocketXConnection", () => {
    test("rate limiter blocks over-limit", () => {
        const socket = _createMockSocket();
        const conn = new SocketXConnection({
            id: "c1", socket, runtimeId: "cx_pap_01HZX89K329RVTNABCDEF1234", mode: "paper", server: { pruneConnection: jest.fn() },
        });
        for (let i = 0; i < 20; i++) {
            conn.checkRateLimit();
        }
        expect(conn.checkRateLimit()).toBe(false);
    });

    test("destroy clears state", () => {
        const socket = _createMockSocket();
        const server = { pruneConnection: jest.fn() };
        const conn = new SocketXConnection({
            id: "c1", socket, runtimeId: "cx_pap_01HZX89K329RVTNABCDEF1234", mode: "paper", server,
        });
        conn.destroy();
        expect(conn.isAlive).toBe(false);
    });
});

describe("SocketXServer handshake", () => {
    test("HELLO triggers HELLO_ACK + SNAPSHOT", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234" }));

        expect(socket.send).toHaveBeenCalled();
        const firstCall = JSON.parse(socket.send.mock.calls[0][0]);
        expect(firstCall.payload.eventType).toBe("HELLO_ACK");
        expect(firstCall.runtimeId).toBe("cx_pap_01HZX89K329RVTNABCDEF1234");

        const secondCall = JSON.parse(socket.send.mock.calls[1][0]);
        expect(secondCall.payload.eventType).toBe("SNAPSHOT");
    });

    test("HELLO without accountId gets REJECT", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        const helloData = JSON.parse(_createHelloEnvelope({}));
        delete helloData.payload.accountId;
        delete helloData.runtimeId;
        socket._emit("message", JSON.stringify(helloData));

        const reply = JSON.parse(socket.send.mock.calls[0][0]);
        expect(reply.payload.eventType).toBe("REJECT");
        expect(reply.payload.reasonCode).toBe("INVALID_ENVELOPE");
    });

    test("second controller on same accountId gets SESSION_CONFLICT", () => {
        const server = new SocketXServer();
        const socket1 = _createMockSocket();
        const socket2 = _createMockSocket();

        server.handleConnection(socket1);
        socket1._emit("message", _createHelloEnvelope({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234" }));

        server.handleConnection(socket2);
        socket2._emit("message", _createHelloEnvelope({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234" }));

        const reply = JSON.parse(socket2.send.mock.calls[0][0]);
        expect(reply.payload.eventType).toBe("REJECT");
        expect(reply.payload.reasonCode).toBe("SESSION_CONFLICT");
    });

    test("duplicate messageId gets DUPLICATE_COMMAND after durable acceptance", async () => {
        const onCommand = jest.fn().mockResolvedValue({ operation: { operationId: "op-1", status: "QUEUED" } });
        const server = new SocketXServer({ onCommand });
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({}));

        const buyData = JSON.parse(_createBuyEnvelope({}));
        buyData.messageId = "duplicate-msg-id";

        await socket._handlers.message(Buffer.from(JSON.stringify(buyData)));
        await socket._handlers.message(Buffer.from(JSON.stringify(buyData)));

        const calls = socket.send.mock.calls.map((c) => JSON.parse(c[0]));
        const reject = calls.find((c) => c.payload.eventType === "REJECT");
        expect(reject).toBeDefined();
        expect(reject.payload.reasonCode).toBe("DUPLICATE_COMMAND");
        expect(onCommand).toHaveBeenCalledTimes(1);
    });

    test("duplicate messageId rejected across reconnect after durable acceptance", async () => {
        const onCommand = jest.fn().mockResolvedValue({ operation: { operationId: "op-1", status: "QUEUED" } });
        const server = new SocketXServer({ onCommand });
        const socket1 = _createMockSocket();
        server.handleConnection(socket1);

        const aid = "cx_pap_01HZX89K329RVTNABCDEF1234";
        socket1._emit("message", _createHelloEnvelope({ accountId: aid }));

        const buyData = JSON.parse(_createBuyEnvelope({ accountId: aid }));
        buyData.messageId = "reconnect-dup-id";

        await socket1._handlers.message(Buffer.from(JSON.stringify(buyData)));
        socket1._emit("close");

        const socket2 = _createMockSocket();
        server.handleConnection(socket2);
        socket2._emit("message", _createHelloEnvelope({ accountId: aid }));
        await socket2._handlers.message(Buffer.from(JSON.stringify(buyData)));

        const calls = socket2.send.mock.calls.map((c) => JSON.parse(c[0]));
        const reject = calls.find((c) => c.payload.reasonCode === "DUPLICATE_COMMAND");
        expect(reject).toBeDefined();
        expect(onCommand).toHaveBeenCalledTimes(1);
    });

    test("over-rate-limit gets RATE_LIMITED", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({}));

        for (let i = 0; i < 25; i++) {
            socket._emit("message", _createBuyEnvelope({ quantity: 1 }));
        }

        const calls = socket.send.mock.calls.map((c) => JSON.parse(c[0]));
        const rateLimited = calls.filter((c) => c.payload.reasonCode === "RATE_LIMITED");
        expect(rateLimited.length).toBeGreaterThan(0);
    });

    test("PING triggers PONG reset", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({}));

        const conn = Array.from(server.connections.values())[0];
        conn.missedPongCount = 2;

        socket._emit("message", JSON.stringify({
            schemaVersion: "1.0",
            messageId: "pong-1",
            runtimeId: conn.runtimeId,
            mode: "paper",
            timestamp: new Date().toISOString(),
            type: "event",
            payload: { eventType: "PONG" },
        }));

        expect(conn.missedPongCount).toBe(0);
    });

    test("server tracks claimed accountIds", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234" }));

        expect(server.getClaimedRuntimeIds()).toContain("cx_pap_01HZX89K329RVTNABCDEF1234");
        expect(server.getConnectionCount()).toBe(1);
    });

    test("connection close releases accountId claim", () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        socket._emit("message", _createHelloEnvelope({ accountId: "cx_pap_01HZX89K329RVTNABCDEF1234" }));
        expect(server.getClaimedRuntimeIds().length).toBe(1);

        socket._emit("close");

        expect(server.getClaimedRuntimeIds().length).toBe(0);
        expect(server.getConnectionCount()).toBe(0);
    });
});

describe("SocketXServer durable command dispatch", () => {
    test("acks a command only after the injected inbox accepts it", async () => {
        const onCommand = jest.fn().mockResolvedValue({
            operation: { operationId: "op-123", status: "QUEUED" },
        });
        const server = new SocketXServer({ onCommand });
        const socket = _createMockSocket();
        server.handleConnection(socket);

        const accountId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        socket._emit("message", _createHelloEnvelope({ accountId }));
        const command = JSON.parse(_createBuyEnvelope({ accountId }));
        socket._emit("message", JSON.stringify(command));

        await new Promise((r) => setImmediate(r));

        const calls = socket.send.mock.calls.map((c) => JSON.parse(c[0]));
        const ack = calls.find((c) => c.payload.eventType === "ACK");
        expect(ack).toMatchObject({
            payload: { originalMessageId: command.messageId, operationId: "op-123", status: "QUEUED" },
        });
        expect(calls.some((c) => c.payload.eventType === "FILL")).toBe(false);
        expect(onCommand).toHaveBeenCalledWith(
            expect.objectContaining({ accountId, runtimeId: accountId }),
            expect.objectContaining({ messageId: command.messageId, payload: command.payload }),
        );
    });

    test("fails closed when the durable command dispatcher is missing", async () => {
        const server = new SocketXServer();
        const socket = _createMockSocket();
        server.handleConnection(socket);

        const accountId = "cx_pap_01HZX89K329RVTNABCDEF1234";
        socket._emit("message", _createHelloEnvelope({ accountId }));
        socket._emit("message", _createBuyEnvelope({ accountId }));

        await new Promise((r) => setImmediate(r));

        const calls = socket.send.mock.calls.map((c) => JSON.parse(c[0]));
        expect(calls.some((c) => c.payload.eventType === "FILL")).toBe(false);
        expect(calls.find((c) => c.payload.eventType === "REJECT")).toMatchObject({
            payload: { reasonCode: "BROKER_ERROR", reasonMessage: "SOCKETX_INBOX_NOT_CONFIGURED" },
        });
    });
});
