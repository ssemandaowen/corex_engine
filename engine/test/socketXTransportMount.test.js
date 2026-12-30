"use strict";

/**
 * Real wire test for the mounted /socketx transport.
 *
 * The lifecycle suite mocks the transport; this one proves an actual WebSocket
 * upgrade reaches the protocol server, and that a connection arriving before
 * the execution chain exists is closed with a deterministic code instead of
 * hanging.
 */

const http = require("http");
const WebSocket = require("ws");
const { SocketXTransport } = require("../services/socketXTransport");

jest.setTimeout(20_000);

function once(emitter, event) {
    return new Promise((resolve, reject) => {
        emitter.once(event, (...args) => resolve(args));
        emitter.once("error", reject);
    });
}

async function listen(server) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server.address().port;
}

describe("Socket_X transport mount", () => {
    test("an upgrade on the transport path reaches the protocol server", async () => {
        const transport = new SocketXTransport();
        const received = [];
        const protocolServer = {
            handleConnection(ws) {
                ws.on("message", (raw) => {
                    received.push(raw.toString());
                    ws.send(JSON.stringify({ eventType: "HELLO_ACK" }));
                });
            },
        };
        transport.initServer({ getServer: () => protocolServer });

        const httpServer = http.createServer();
        httpServer.on("upgrade", (request, socket, head) => {
            if (!transport.handleUpgrade(request, socket, head)) socket.destroy();
        });
        const port = await listen(httpServer);
        const client = new WebSocket(`ws://127.0.0.1:${port}/socketx`);

        try {
            await once(client, "open");
            const message = once(client, "message");
            client.send(JSON.stringify({ type: "command" }));
            const [raw] = await message;

            expect(received).toEqual([JSON.stringify({ type: "command" })]);
            expect(JSON.parse(raw.toString())).toEqual({ eventType: "HELLO_ACK" });
        } finally {
            try { client.terminate(); } catch { /* best effort */ }
            transport.close();
            await new Promise((resolve) => httpServer.close(resolve));
        }
    });

    test("a connection is closed when the execution chain is not started", async () => {
        const transport = new SocketXTransport();
        transport.initServer({ getServer: () => null });

        const httpServer = http.createServer();
        httpServer.on("upgrade", (request, socket, head) => {
            if (!transport.handleUpgrade(request, socket, head)) socket.destroy();
        });
        const port = await listen(httpServer);
        const client = new WebSocket(`ws://127.0.0.1:${port}/socketx`);

        try {
            const [code] = await once(client, "close");
            expect(code).toBe(1011);
        } finally {
            try { client.terminate(); } catch { /* best effort */ }
            transport.close();
            await new Promise((resolve) => httpServer.close(resolve));
        }
    });

    test("handleUpgrade reports false when the transport is not mounted", () => {
        const transport = new SocketXTransport();
        expect(transport.handleUpgrade({}, {}, Buffer.alloc(0))).toBe(false);
        expect(transport.isMounted()).toBe(false);
    });

    test("a real client command travels transport -> protocol -> inbox -> worker handler -> authority", async () => {
        const { SocketXExecutionService } = require("../services/socketXExecutionService");
        const socketxCommand = require("../workers/jobs/socketxCommand");

        const ACCOUNT_ID = "cx_pap_01HZX89K329RVTNABCDEF1234";
        const RUNTIME_ID = "u1::Alpha::EURUSD::PAPER";
        const jobs = new Map();

        const jobQueue = {
            async enqueueIdempotent({ type, userId, payload, maxAttempts, idempotencyKey }) {
                const existing = [...jobs.values()].find(
                    (job) => job.type === type && job.userId === userId
                        && job.payload?.inbox?.idempotencyKey === idempotencyKey
                );
                if (existing) return { job: existing, duplicate: true };
                const job = {
                    id: `job-${jobs.size + 1}`,
                    type, userId, payload, maxAttempts,
                    status: "queued", attempts: 0, result: null, error: null, progress: {},
                };
                jobs.set(job.id, job);
                return { job, duplicate: false };
            },
            async getJob({ id }) { return jobs.get(id) || null; },
            async findByPayloadKey({ type, userId, key, value }) {
                const parts = String(key).split(".");
                return [...jobs.values()].find((job) => {
                    if (job.type !== type || job.userId !== userId) return false;
                    let current = job.payload;
                    for (const part of parts) current = current?.[part];
                    return current === value;
                }) || null;
            },
            async updateProgress() { return true; },
        };

        const executionAuthority = {
            submit: jest.fn(async () => ({
                status: "FILLED", orderId: "o1", avgFillPrice: 1.1,
                symbol: "EURUSD", side: "BUY", quantity: 1,
            })),
        };
        const accountRepository = {
            getByAccountId: async (id) => (id === ACCOUNT_ID
                ? { accountId: ACCOUNT_ID, userId: "u1", type: "paper", status: "active" }
                : null),
        };
        const runtimeRegistry = {
            get: (id) => (id === RUNTIME_ID
                ? { runtimeId: RUNTIME_ID, userId: "u1", accountId: ACCOUNT_ID, mode: "PAPER", broker: {} }
                : null),
        };
        let executionHandler = null;
        const supervisor = {
            setSocketXExecutionHandler: (handler) => { executionHandler = handler; },
            setSocketXTerminalHandler: () => {},
        };

        const service = new SocketXExecutionService();
        service.start({
            jobWorkerSupervisor: supervisor,
            jobQueue,
            executionAuthority,
            runtimeRegistry,
            accountRepository,
            authPrincipalResolver: (token) => (token === "jwt" ? { userId: "u1" } : null),
        });

        const transport = new SocketXTransport();
        transport.initServer({ getServer: () => service.getServer() });

        const httpServer = http.createServer();
        httpServer.on("upgrade", (request, socket, head) => {
            if (!transport.handleUpgrade(request, socket, head)) socket.destroy();
        });
        const port = await listen(httpServer);
        const client = new WebSocket(`ws://127.0.0.1:${port}/socketx`);
        const messages = [];
        client.on("message", (raw) => messages.push(JSON.parse(raw.toString())));

        const baseEnvelope = (messageId) => ({
            schemaVersion: "2.0",
            kind: "command",
            operation: "socketx.command",
            messageId,
            correlationId: `corr-${messageId}`,
            runtimeId: RUNTIME_ID,
            mode: "paper",
            scope: { accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID },
            type: "command",
            timestamp: new Date().toISOString(),
        });

        try {
            await once(client, "open");

            client.send(JSON.stringify({
                ...baseEnvelope("hello-1"),
                operation: "socketx.hello",
                payload: { action: "HELLO", accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID, role: "controller", authToken: "jwt" },
            }));
            await waitFor(() => messages.some((m) => m.payload?.eventType === "HELLO_ACK"));

            client.send(JSON.stringify({
                ...baseEnvelope("cmd-1"),
                payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
            }));
            await waitFor(() => jobs.size === 1);

            const job = [...jobs.values()][0];
            expect(job.payload.inbox).toMatchObject({
                accountId: ACCOUNT_ID, userId: "u1", runtimeId: RUNTIME_ID, messageId: "cmd-1",
            });
            expect(executionAuthority.submit).not.toHaveBeenCalled();

            await socketxCommand.run(job, { executeSocketXCommand: executionHandler });

            expect(executionAuthority.submit).toHaveBeenCalledWith(expect.objectContaining({
                runtimeId: RUNTIME_ID, accountId: ACCOUNT_ID, source: "socketx",
            }));
            await waitFor(() => messages.some((m) => m.payload?.eventType === "FILL"));
        } finally {
            try { client.terminate(); } catch { /* best effort */ }
            transport.close();
            service.stop();
            await new Promise((resolve) => httpServer.close(resolve));
        }
    });
});

async function waitFor(predicate, { timeoutMs = 5000, intervalMs = 20 } = {}) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    throw new Error("waitFor timed out");
}
