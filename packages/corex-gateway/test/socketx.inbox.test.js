"use strict";

const { SocketXInbox, buildIdempotencyKey } = require("../src/socketx/SocketXInbox");

class InMemoryJobQueue {
    constructor() {
        this.jobs = [];
        this.nextId = 1;
    }

    async enqueue({ type, userId, payload, maxAttempts }) {
        const job = {
            id: `job-${this.nextId++}`,
            type,
            status: "queued",
            userId: userId || null,
            payload,
            maxAttempts: maxAttempts || 3,
            attempts: 0,
            result: null
        };
        this.jobs.push(job);
        return job;
    }

    async findByPayloadKey({ type, userId, key, value }) {
        return this.jobs.find((job) =>
            job.type === type
            && (!userId || job.userId === userId)
            && job.payload?.inbox?.idempotencyKey === value
        ) || null;
    }

    async getJob({ id, userId }) {
        return this.jobs.find((job) => job.id === id && (!userId || job.userId === userId)) || null;
    }

    async listJobs({ userId, type, limit }) {
        return this.jobs
            .filter((job) => (!userId || job.userId === userId) && (!type || job.type === type))
            .slice(-limit);
    }

    async updateProgress({ id, status, result, progress, expectedStatuses, lockedBy }) {
        const job = this.jobs.find((entry) => entry.id === id);
        if (!job) return false;
        if (expectedStatuses && !expectedStatuses.includes(job.status)) return false;
        if (lockedBy && job.lockedBy !== lockedBy) return false;
        job.status = status || job.status;
        job.result = result === undefined ? job.result : result;
        job.progress = progress || job.progress;
        return true;
    }

    async cancelJob({ id, userId }) {
        const job = this.jobs.find((entry) => entry.id === id && (!userId || entry.userId === userId));
        if (!job || !["queued", "running"].includes(job.status)) return false;
        job.status = "cancelled";
        return true;
    }
}

describe("SocketXInbox durable command contracts", () => {
    test("buildIdempotencyKey is scoped by account and message", () => {
        expect(buildIdempotencyKey({ accountId: "cx_pap_1", messageId: "m1" }))
            .toBe(buildIdempotencyKey({ accountId: "cx_pap_1", messageId: "m1" }));
        expect(buildIdempotencyKey({ accountId: "cx_pap_1", messageId: "m1" }))
            .not.toBe(buildIdempotencyKey({ accountId: "cx_pap_2", messageId: "m1" }));
    });

    test("submit is replay-safe and stores a durable inbox payload", async () => {
        const queue = new InMemoryJobQueue();
        const inbox = new SocketXInbox({ jobQueue: queue });
        const runtimeId = "u1::Demo::EURUSD::PAPER";
        const envelope = { schemaVersion: "1.0", messageId: "m1", runtimeId, mode: "paper", type: "command", payload: { action: "BUY" } };

        const first = await inbox.submit({ accountId: "cx_pap_1", userId: "u1", runtimeId, messageId: "m1", envelope });
        const replay = await inbox.submit({ accountId: "cx_pap_1", userId: "u1", runtimeId, messageId: "m1", envelope });

        expect(first.duplicate).toBe(false);
        expect(replay.duplicate).toBe(true);
        expect(replay.job.id).toBe(first.job.id);
        expect(queue.jobs).toHaveLength(1);
        expect(queue.jobs[0].payload.inbox.accountId).toBe("cx_pap_1");
        expect(queue.jobs[0].payload.inbox.runtimeId).toBe(runtimeId);
        expect(queue.jobs[0].payload.inbox.messageId).toBe("m1");
    });

    test("get and cancel resolve the existing account-scoped command", async () => {
        const queue = new InMemoryJobQueue();
        const inbox = new SocketXInbox({ jobQueue: queue });
        await inbox.submit({
            accountId: "cx_live_1",
            userId: "u1",
            runtimeId: "u1::Demo::EURUSD::LIVE",
            messageId: "m2",
            envelope: { messageId: "m2", runtimeId: "u1::Demo::EURUSD::LIVE" },
        });

        const found = await inbox.get({ accountId: "cx_live_1", userId: "u1", messageId: "m2" });
        expect(found.id).toBe("job-1");

        const cancelled = await inbox.cancel({ accountId: "cx_live_1", userId: "u1", messageId: "m2" });
        expect(cancelled).toBe(true);
        expect(found.status).toBe("cancelled");
    });

    test("ack updates only a running job and preserves worker ownership", async () => {
        const queue = new InMemoryJobQueue();
        const inbox = new SocketXInbox({ jobQueue: queue });
        const submitted = await inbox.submit({
            accountId: "cx_pap_1",
            userId: "u1",
            runtimeId: "u1::Demo::EURUSD::PAPER",
            messageId: "m3",
            envelope: { messageId: "m3", runtimeId: "u1::Demo::EURUSD::PAPER" },
        });
        queue.jobs[0].status = "running";
        queue.jobs[0].lockedBy = "worker-1";

        const accepted = await inbox.ack({ jobId: submitted.job.id, workerId: "worker-1", result: { status: "accepted" } });
        expect(accepted).toBe(true);
        expect(queue.jobs[0].status).toBe("succeeded");
        expect(queue.jobs[0].result.status).toBe("accepted");

        const secondAck = await inbox.ack({ jobId: submitted.job.id, workerId: "worker-1", result: { status: "again" } });
        expect(secondAck).toBe(false);
    });

    test("validation rejects missing identity or envelope", async () => {
        const inbox = new SocketXInbox({ jobQueue: new InMemoryJobQueue() });
        await expect(inbox.submit({ accountId: "", userId: "u1", messageId: "m1", envelope: {} })).rejects.toThrow("SOCKETX_ACCOUNT_ID_REQUIRED");
        await expect(inbox.submit({
            accountId: "cx_pap_1", userId: "u1", runtimeId: "u1::Demo::EURUSD::PAPER", messageId: "", envelope: {},
        })).rejects.toThrow("SOCKETX_MESSAGE_ID_REQUIRED");
        await expect(inbox.submit({
            accountId: "cx_pap_1", userId: "u1", runtimeId: "u1::Demo::EURUSD::PAPER", messageId: "m1", envelope: null,
        })).rejects.toThrow("SOCKETX_ENVELOPE_REQUIRED");
    });
});
