"use strict";

const crypto = require("crypto");

const COMMAND_JOB_TYPE = "socketx.command";

function normalizeString(value) {
    return String(value || "").trim();
}

function buildIdempotencyKey({ accountId, messageId } = {}) {
    const account = normalizeString(accountId);
    const message = normalizeString(messageId);
    if (!account) throw new Error("SOCKETX_ACCOUNT_ID_REQUIRED");
    if (!message) throw new Error("SOCKETX_MESSAGE_ID_REQUIRED");
    return crypto.createHash("sha256").update(`${account}\n${message}`).digest("hex");
}

class SocketXInbox {
    constructor({ jobQueue, jobType = COMMAND_JOB_TYPE } = {}) {
        if (!jobQueue) throw new Error("SOCKETX_INBOX_JOB_QUEUE_REQUIRED");
        this.jobQueue = jobQueue;
        this.jobType = normalizeString(jobType) || COMMAND_JOB_TYPE;
    }

    async submit({ accountId, userId, runtimeId, messageId, envelope, maxAttempts = 3 } = {}) {
        const account = normalizeString(accountId);
        const owner = normalizeString(userId);
        const runtime = normalizeString(runtimeId || envelope?.runtimeId);
        const message = normalizeString(messageId);
        if (!account) throw new Error("SOCKETX_ACCOUNT_ID_REQUIRED");
        if (!owner) throw new Error("SOCKETX_USER_ID_REQUIRED");
        if (!runtime) throw new Error("SOCKETX_RUNTIME_ID_REQUIRED");
        if (!message) throw new Error("SOCKETX_MESSAGE_ID_REQUIRED");
        if (!envelope || typeof envelope !== "object") throw new Error("SOCKETX_ENVELOPE_REQUIRED");

        const idempotencyKey = buildIdempotencyKey({ accountId: account, messageId: message });
        const payload = {
            schemaVersion: "1.0",
            inbox: {
                kind: "socketx-command",
                accountId: account,
                userId: owner,
                runtimeId: runtime,
                messageId: message,
                idempotencyKey
            },
            envelope
        };

        let job;
        let duplicate = false;
        if (typeof this.jobQueue.enqueueIdempotent === "function") {
            const submitted = await this.jobQueue.enqueueIdempotent({
                type: this.jobType,
                userId: owner,
                payload,
                maxAttempts,
                idempotencyKey
            });
            job = submitted.job;
            duplicate = submitted.duplicate;
        } else {
            job = await this._findExisting({ accountId: account, userId: owner, idempotencyKey });
            duplicate = !!job;
            if (!job) {
                job = await this.jobQueue.enqueue({
                    type: this.jobType,
                    userId: owner,
                    payload,
                    maxAttempts
                });
            }
        }

        return { duplicate, job, idempotencyKey, operation: this.toOperation(job) };
    }

    async get({ accountId, userId, messageId, jobId } = {}) {
        const account = normalizeString(accountId);
        const message = normalizeString(messageId);
        if (!account) throw new Error("SOCKETX_ACCOUNT_ID_REQUIRED");
        if (jobId) {
            const job = await this.jobQueue.getJob({ id: jobId, userId });
            return job && job.payload?.inbox?.accountId === account ? job : null;
        }
        if (!message) throw new Error("SOCKETX_MESSAGE_ID_REQUIRED");
        const idempotencyKey = buildIdempotencyKey({ accountId: account, messageId: message });
        const job = await this._findExisting({ accountId: account, userId, idempotencyKey });
        return job && job.payload?.inbox?.accountId === account ? job : null;
    }

    async getOperationStatus({ accountId, userId, messageId } = {}) {
        const job = await this.get({ accountId, userId, messageId });
        return job ? this.toOperation(job) : null;
    }

    toOperation(job) {
        const inbox = job?.payload?.inbox || {};
        const progress = job?.progress && typeof job.progress === "object" ? job.progress : {};
        const operationStatus = String(
            job?.result?.operationStatus
            || (progress.stage === "RECONCILIATION_REQUIRED" ? "RECONCILIATION_REQUIRED" : "")
            || (job?.status === "queued" && progress.stage === "RETRYING" ? "RETRYING" : "")
            || ({ queued: "QUEUED", running: "PROCESSING", succeeded: "COMPLETED", failed: "FAILED", cancelled: "CANCELLED" }[job?.status] || "UNKNOWN")
        ).toUpperCase();
        return {
            operationId: job?.id || null,
            accountId: inbox.accountId || null,
            runtimeId: inbox.runtimeId || job?.payload?.envelope?.runtimeId || null,
            messageId: inbox.messageId || job?.payload?.envelope?.messageId || null,
            idempotencyKey: inbox.idempotencyKey || null,
            status: operationStatus,
            jobStatus: job?.status || null,
            result: job?.result || null,
            error: job?.error || null,
            progress,
            attempts: Number(job?.attempts || 0),
            maxAttempts: Number(job?.maxAttempts || 0),
            updatedAt: job?.updatedAt || null
        };
    }

    async ack({ jobId, result, workerId } = {}) {
        const id = normalizeString(jobId);
        if (!id) throw new Error("SOCKETX_JOB_ID_REQUIRED");
        const lockedBy = normalizeString(workerId);
        return this.jobQueue.updateProgress({
            id,
            status: "succeeded",
            result,
            progress: { stage: "DONE", message: "Socket_X command acknowledged", pct: 100, ts: Date.now() },
            expectedStatuses: ["running"],
            ...(lockedBy ? { lockedBy } : {})
        });
    }

    async cancel({ accountId, userId, messageId, jobId } = {}) {
        const id = normalizeString(jobId);
        if (id) return this.jobQueue.cancelJob({ id, userId });

        const account = normalizeString(accountId);
        const message = normalizeString(messageId);
        if (!account) throw new Error("SOCKETX_ACCOUNT_ID_REQUIRED");
        if (!message) throw new Error("SOCKETX_MESSAGE_ID_REQUIRED");
        const job = await this.get({ accountId: account, userId, messageId: message });
        if (!job) return false;
        return this.jobQueue.cancelJob({ id: job.id, userId });
    }

    async _findExisting({ accountId, userId, idempotencyKey }) {
        if (typeof this.jobQueue.findByPayloadKey === "function") {
            return this.jobQueue.findByPayloadKey({
                type: this.jobType,
                userId,
                key: "inbox.idempotencyKey",
                value: idempotencyKey
            });
        }

        const uid = normalizeString(userId);
        const rows = typeof this.jobQueue.listJobs === "function"
            ? await this.jobQueue.listJobs({ userId: uid, type: this.jobType, limit: 200 })
            : [];
        return (rows || []).find((job) => {
            const inbox = job?.payload?.inbox;
            return inbox?.accountId === accountId && inbox?.idempotencyKey === idempotencyKey;
        }) || null;
    }
}

SocketXInbox.COMMAND_JOB_TYPE = COMMAND_JOB_TYPE;
SocketXInbox.buildIdempotencyKey = buildIdempotencyKey;

module.exports = { SocketXInbox, COMMAND_JOB_TYPE, buildIdempotencyKey };
