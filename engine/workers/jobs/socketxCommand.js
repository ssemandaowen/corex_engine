"use strict";

const OPERATION_STATUS_BY_RESULT = Object.freeze({
    REJECTED: "REJECTED",
    ERROR: "REJECTED",
    FILLED: "COMPLETED",
    ACCEPTED: "ACCEPTED",
    PENDING: "PENDING",
});

module.exports = {
    type: "socketx.command",

    async run(job, ctx) {
        const payload = job?.payload || {};
        const inbox = payload.inbox || {};
        const envelope = payload.envelope;
        const userId = String(job?.userId || inbox.userId || "").trim();
        const accountId = String(inbox.accountId || "").trim();
        const runtimeId = String(inbox.runtimeId || envelope?.runtimeId || "").trim();
        const messageId = String(inbox.messageId || envelope?.messageId || "").trim();
        const idempotencyKey = String(inbox.idempotencyKey || "").trim();

        if (!userId || userId !== String(inbox.userId || "").trim()) {
            throw new Error("SOCKETX_JOB_USER_MISMATCH");
        }
        if (!accountId || !runtimeId || !messageId || !idempotencyKey || !envelope) {
            throw new Error("SOCKETX_JOB_IDENTITY_INCOMPLETE");
        }
        if (String(envelope.messageId || "") !== messageId || String(envelope.runtimeId || "") !== runtimeId) {
            throw new Error("SOCKETX_JOB_ENVELOPE_IDENTITY_MISMATCH");
        }
        if (typeof ctx?.executeSocketXCommand !== "function") {
            throw new Error("SOCKETX_EXECUTION_BRIDGE_NOT_CONFIGURED");
        }

        const result = await ctx.executeSocketXCommand({
            jobId: String(job.id || ""),
            userId,
            accountId,
            runtimeId,
            messageId,
            idempotencyKey,
            envelope,
        });
        const operationStatus = String(
            result?.operationStatus
            || OPERATION_STATUS_BY_RESULT[String(result?.status || "").toUpperCase()]
            || "UNKNOWN"
        ).toUpperCase();

        return {
            operationStatus,
            operationId: String(job.id || ""),
            accountId,
            userId,
            runtimeId,
            messageId,
            idempotencyKey,
            result: result || null,
        };
    }
};
