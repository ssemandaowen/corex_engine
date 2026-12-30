"use strict";

const ExecutionAuthority = require("../engine/core/execution/ExecutionAuthority");
const { SocketXCommandExecutor } = require("../engine/core/execution/SocketXCommandExecutor");
const { SocketXExecutionService } = require("../engine/services/socketXExecutionService");
const socketxCommand = require("../engine/workers/jobs/socketxCommand");

const ACCOUNT_ID = "cx_pap_01HZX89K329RVTNABCDEF1234";
const RUNTIME_ID = "u1::Alpha::EURUSD::PAPER";

function registryFor(entry, runtimeId = RUNTIME_ID) {
    return { get: (id) => (id === runtimeId ? entry : null) };
}

class MockSocket {
    constructor() { this.handlers = {}; this.sent = []; }
    on(event, handler) { this.handlers[event] = handler; }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {}
}

class InMemoryJobQueue {
    constructor() { this.jobs = new Map(); this.seq = 0; }
    async enqueueIdempotent({ type, userId, payload, maxAttempts, idempotencyKey }) {
        const existing = [...this.jobs.values()].find(
            (job) => job.type === type
                && job.userId === userId
                && job.payload?.inbox?.idempotencyKey === idempotencyKey
        );
        if (existing) return { job: existing, duplicate: true };
        const job = {
            id: `job-${++this.seq}`,
            type,
            userId,
            payload,
            maxAttempts,
            status: "queued",
            attempts: 0,
            result: null,
            error: null,
            progress: {},
            updatedAt: Date.now(),
        };
        this.jobs.set(job.id, job);
        return { job, duplicate: false };
    }
    async getJob({ id, userId }) {
        const job = this.jobs.get(id);
        return job && (!userId || job.userId === userId) ? job : null;
    }
    async findByPayloadKey({ type, userId, key, value }) {
        const parts = String(key).split(".");
        return [...this.jobs.values()].find((job) => {
            if (job.type !== type || job.userId !== userId) return false;
            let current = job.payload;
            for (const part of parts) current = current?.[part];
            return current === value;
        }) || null;
    }
    async updateProgress() { return true; }
}

function helloEnvelope(messageId = "hello-1") {
    return {
        schemaVersion: "2.0",
        kind: "command",
        operation: "socketx.hello",
        messageId,
        correlationId: "corr-hello",
        runtimeId: RUNTIME_ID,
        mode: "paper",
        scope: { accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID },
        type: "command",
        timestamp: new Date().toISOString(),
        payload: { action: "HELLO", accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID, role: "controller", authToken: "jwt" },
    };
}

function commandEnvelope(messageId) {
    return {
        schemaVersion: "2.0",
        kind: "command",
        operation: "socketx.command",
        messageId,
        correlationId: "corr-command",
        runtimeId: RUNTIME_ID,
        mode: "paper",
        scope: { accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID },
        type: "command",
        timestamp: new Date().toISOString(),
        payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
    };
}

describe("ExecutionAuthority LIVE denial", () => {
    test("rejects LIVE at the authoritative boundary before any broker call or risk check", async () => {
        const broker = { handle: jest.fn() };
        const riskEngine = { check: jest.fn() };
        const authority = new ExecutionAuthority({
            registry: registryFor({ broker, accountId: ACCOUNT_ID, mode: "LIVE" }),
            riskEngine,
        });

        const result = await authority.submit({
            runtimeId: RUNTIME_ID,
            accountId: ACCOUNT_ID,
            source: "socketx",
            idempotencyKey: "live-1",
            intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        });

        expect(result).toMatchObject({ status: "REJECTED", reasonCode: "LIVE_EXECUTION_DISABLED" });
        expect(riskEngine.check).not.toHaveBeenCalled();
        expect(broker.handle).not.toHaveBeenCalled();
    });

    test("keeps the replay cache bounded under sustained duplicate keys", async () => {
        const broker = { handle: jest.fn().mockResolvedValue({ status: "FILLED", orderId: "o1" }) };
        const authority = new ExecutionAuthority({
            registry: registryFor({ broker, accountId: ACCOUNT_ID, mode: "PAPER" }),
        });
        authority._dedupMaxEntries = 10;

        for (let i = 0; i < 25; i++) {
            await authority.submit({
                runtimeId: RUNTIME_ID,
                accountId: ACCOUNT_ID,
                source: "socketx",
                idempotencyKey: `message-${i}`,
                intent: { action: "BUY", symbol: "EURUSD", quantity: 1 },
            });
        }

        expect(authority._dedup.size).toBeLessThanOrEqual(10);
    });
});

describe("SocketXCommandExecutor", () => {
    function buildExecutor(overrides = {}) {
        const publishOperation = overrides.publishOperation || jest.fn();
        const identityResolver = overrides.identityResolver || {
            resolveJob: jest.fn(async () => ({ userId: "u1", accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID, mode: "PAPER" })),
        };
        const executionAuthority = overrides.executionAuthority || {
            submit: jest.fn(async () => ({ status: "FILLED", orderId: "o1", avgFillPrice: 1.1 })),
        };
        const executor = new SocketXCommandExecutor({ identityResolver, executionAuthority, publishOperation });
        return { executor, identityResolver, executionAuthority, publishOperation };
    }

    function command(overrides = {}) {
        return {
            jobId: "job-1",
            userId: "u1",
            accountId: ACCOUNT_ID,
            runtimeId: RUNTIME_ID,
            messageId: "message-1",
            idempotencyKey: "key-1",
            envelope: commandEnvelope("message-1"),
            ...overrides,
        };
    }

    test("re-resolves ownership from the persisted job and submits through the authority", async () => {
        const { executor, identityResolver, executionAuthority, publishOperation } = buildExecutor();

        const result = await executor.execute(command());

        expect(identityResolver.resolveJob).toHaveBeenCalledWith({
            userId: "u1", accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID,
        });
        expect(executionAuthority.submit).toHaveBeenCalledWith(expect.objectContaining({
            runtimeId: RUNTIME_ID,
            accountId: ACCOUNT_ID,
            source: "socketx",
            idempotencyKey: "key-1",
        }));
        expect(result).toMatchObject({ operationStatus: "COMPLETED", status: "FILLED", operationId: "job-1" });
        expect(publishOperation).toHaveBeenCalledWith(expect.objectContaining({
            operationId: "job-1", status: "COMPLETED", messageId: "message-1",
        }));
    });

    test.each([
        ["FILLED", "COMPLETED"],
        ["ACCEPTED", "ACCEPTED"],
        ["PENDING", "PENDING"],
        ["UNRECOGNIZED_RESULT", "UNKNOWN"],
    ])("preserves broker result lifecycle: %s -> %s", async (brokerStatus, expectedStatus) => {
        const executionAuthority = {
            submit: jest.fn(async () => ({ status: brokerStatus })),
        };
        const { executor, publishOperation } = buildExecutor({ executionAuthority });

        const result = await executor.execute(command());

        expect(result.operationStatus).toBe(expectedStatus);
        expect(publishOperation).toHaveBeenCalledWith(expect.objectContaining({ status: expectedStatus }));
    });

    test("rejects when server-side ownership re-resolution fails and never dispatches", async () => {
        const identityResolver = {
            resolveJob: jest.fn(async () => {
                const error = new Error("ACCOUNT_NOT_OWNED_BY_PRINCIPAL");
                error.reasonCode = "UNAUTHORIZED";
                throw error;
            }),
        };
        const { executor, executionAuthority, publishOperation } = buildExecutor({ identityResolver });

        const result = await executor.execute(command());

        expect(result).toMatchObject({ operationStatus: "REJECTED", reasonCode: "UNAUTHORIZED" });
        expect(executionAuthority.submit).not.toHaveBeenCalled();
        expect(publishOperation).toHaveBeenCalledWith(expect.objectContaining({ status: "REJECTED" }));
    });

    test("denies LIVE resolved server-side even if the client said paper", async () => {
        const identityResolver = {
            resolveJob: jest.fn(async () => ({ userId: "u1", accountId: ACCOUNT_ID, runtimeId: RUNTIME_ID, mode: "LIVE" })),
        };
        const { executor, executionAuthority, publishOperation } = buildExecutor({ identityResolver });

        const result = await executor.execute(command());

        expect(result).toMatchObject({ operationStatus: "REJECTED", reasonCode: "LIVE_EXECUTION_DISABLED" });
        expect(executionAuthority.submit).not.toHaveBeenCalled();
        expect(publishOperation).toHaveBeenCalledWith(expect.objectContaining({ status: "REJECTED" }));
    });

    test("records RECONCILIATION_REQUIRED and does not retry an unknown outcome", async () => {
        const executionAuthority = {
            submit: jest.fn(async () => {
                const error = new Error("SOCKETX_EXECUTION_OUTCOME_UNKNOWN");
                error.code = "SOCKETX_EXECUTION_OUTCOME_UNKNOWN";
                error.retryable = false;
                throw error;
            }),
        };
        const { executor, publishOperation } = buildExecutor({ executionAuthority });

        await expect(executor.execute(command())).rejects.toMatchObject({
            code: "SOCKETX_EXECUTION_OUTCOME_UNKNOWN", retryable: false,
        });
        expect(publishOperation).toHaveBeenCalledWith(expect.objectContaining({ status: "RECONCILIATION_REQUIRED" }));
    });
});

describe("Socket_X execution chain wiring", () => {
    test("command -> durable inbox -> worker handler -> authority -> client", async () => {
        const socket = new MockSocket();
        const jobQueue = new InMemoryJobQueue();
        const executionAuthority = {
            submit: jest.fn(async () => ({
                status: "FILLED", orderId: "o1", avgFillPrice: 1.1,
                symbol: "EURUSD", side: "BUY", quantity: 1,
            })),
        };
        const accountRepository = {
            getByAccountId: jest.fn(async (id) => (id === ACCOUNT_ID
                ? { accountId: ACCOUNT_ID, userId: "u1", type: "paper", status: "active" }
                : null)),
        };
        const runtimeRegistry = registryFor({
            runtimeId: RUNTIME_ID, userId: "u1", accountId: ACCOUNT_ID, mode: "PAPER", broker: {},
        });
        const supervisor = {
            setSocketXExecutionHandler: jest.fn(),
            setSocketXTerminalHandler: jest.fn(),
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

        try {
            const server = service.getServer();
            server.handleConnection(socket);

            await socket.handlers.message(Buffer.from(JSON.stringify(helloEnvelope())));
            expect(socket.sent.some((item) => item.payload?.eventType === "HELLO_ACK")).toBe(true);

            await socket.handlers.message(Buffer.from(JSON.stringify(commandEnvelope("cmd-1"))));

            // Durable inbox row created before any execution.
            expect(jobQueue.jobs.size).toBe(1);
            const job = [...jobQueue.jobs.values()][0];
            expect(job.type).toBe("socketx.command");
            expect(job.payload.inbox).toMatchObject({
                accountId: ACCOUNT_ID, userId: "u1", runtimeId: RUNTIME_ID, messageId: "cmd-1",
            });
            expect(executionAuthority.submit).not.toHaveBeenCalled();

            // Durable duplicate protection: the same account+message identity
            // resolves to the same row across restarts.
            const duplicate = await service.getInbox().submit({
                accountId: ACCOUNT_ID,
                userId: "u1",
                runtimeId: RUNTIME_ID,
                messageId: "cmd-1",
                envelope: commandEnvelope("cmd-1"),
            });
            expect(duplicate.duplicate).toBe(true);
            expect(jobQueue.jobs.size).toBe(1);

            // Worker -> parent execution request.
            const executionHandler = supervisor.setSocketXExecutionHandler.mock.calls[0][0];
            const commandResult = await socketxCommand.run(job, { executeSocketXCommand: executionHandler });

            expect(executionAuthority.submit).toHaveBeenCalledWith(expect.objectContaining({
                runtimeId: RUNTIME_ID,
                accountId: ACCOUNT_ID,
                source: "socketx",
                idempotencyKey: job.payload.inbox.idempotencyKey,
            }));
            expect(commandResult.operationStatus).toBe("COMPLETED");

            // Terminal operation is delivered to the authenticated connection.
            expect(socket.sent.some((item) => item.payload?.eventType === "FILL")).toBe(true);
        } finally {
            service.stop();
        }
    });
});
