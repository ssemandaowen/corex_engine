"use strict";

/**
 * Socket_X command execution bridge (main process).
 *
 * The job worker persists a command as a `socketx.command` job and asks the
 * parent process to execute it over IPC. This module is the parent-side
 * endpoint: it re-establishes account/runtime ownership from the *persisted*
 * job identity (never from a client-supplied value) and submits through the
 * single ExecutionAuthority.
 *
 * Identity, mode and LIVE denial are all re-checked here because the worker
 * runs in a separate process and must not be trusted to carry authority.
 */

const OPERATION_STATUS_BY_RESULT = Object.freeze({
    REJECTED: "REJECTED",
    ERROR: "REJECTED",
    FILLED: "COMPLETED",
    ACCEPTED: "ACCEPTED",
    PENDING: "PENDING",
});

const OUTCOME_UNKNOWN = "SOCKETX_EXECUTION_OUTCOME_UNKNOWN";

function operationStatusFor(result) {
    const explicit = String(result?.operationStatus || "").toUpperCase();
    if (explicit) return explicit;
    return OPERATION_STATUS_BY_RESULT[String(result?.status || "").toUpperCase()] || "UNKNOWN";
}

function rejectionResult(error) {
    return {
        status: "REJECTED",
        reasonCode: String(error?.reasonCode || error?.code || "BROKER_ERROR"),
        reason: String(error?.message || "Socket_X command rejected"),
    };
}

function isRetryableInfrastructureError(error) {
    return String(error?.code || "") === "SOCKETX_IDENTITY_RESOLVER_NOT_CONFIGURED"
        || String(error?.code || "") === "SOCKETX_EXECUTION_AUTHORITY_NOT_CONFIGURED";
}

class SocketXCommandExecutor {
    constructor({ identityResolver, executionAuthority, publishOperation } = {}) {
        this.identityResolver = identityResolver || null;
        this.executionAuthority = executionAuthority || null;
        this.publishOperation = typeof publishOperation === "function" ? publishOperation : null;
    }

    async execute(command = {}) {
        const jobId = String(command.jobId || "").trim();
        const userId = String(command.userId || "").trim();
        const accountId = String(command.accountId || "").trim();
        const runtimeId = String(command.runtimeId || "").trim();
        const messageId = String(command.messageId || "").trim();
        const idempotencyKey = String(command.idempotencyKey || "").trim();
        const envelope = command.envelope;

        if (!jobId || !userId || !accountId || !runtimeId || !messageId || !idempotencyKey || !envelope) {
            throw new Error("SOCKETX_JOB_IDENTITY_INCOMPLETE");
        }
        if (String(envelope.messageId || "") !== messageId || String(envelope.runtimeId || "") !== runtimeId) {
            throw new Error("SOCKETX_JOB_ENVELOPE_IDENTITY_MISMATCH");
        }

        if (!this.identityResolver?.resolveJob) {
            throw Object.assign(new Error("SOCKETX_IDENTITY_RESOLVER_NOT_CONFIGURED"), {
                code: "SOCKETX_IDENTITY_RESOLVER_NOT_CONFIGURED",
                retryable: true,
            });
        }
        if (!this.executionAuthority?.submit) {
            throw Object.assign(new Error("SOCKETX_EXECUTION_AUTHORITY_NOT_CONFIGURED"), {
                code: "SOCKETX_EXECUTION_AUTHORITY_NOT_CONFIGURED",
                retryable: true,
            });
        }

        // Server-derived scope: ownership, account status and runtime mode come
        // from the account/runtime records, not from the message.
        let resolved;
        try {
            resolved = await this.identityResolver.resolveJob({ userId, accountId, runtimeId });
        } catch (error) {
            if (isRetryableInfrastructureError(error)) throw error;
            const rejected = rejectionResult(error);
            this._publish({ jobId, accountId, runtimeId, messageId, status: "REJECTED", result: rejected, envelope });
            return { ...rejected, operationId: jobId, operationStatus: "REJECTED" };
        }

        if (String(resolved?.mode || "").toUpperCase() === "LIVE") {
            const rejected = {
                status: "REJECTED",
                reasonCode: "LIVE_EXECUTION_DISABLED",
                reason: "LIVE execution is disabled until real-broker conformance and reconciliation are verified",
            };
            this._publish({ jobId, accountId, runtimeId, messageId, status: "REJECTED", result: rejected, envelope });
            return { ...rejected, operationId: jobId, operationStatus: "REJECTED" };
        }

        let result;
        try {
            result = await this.executionAuthority.submit({
                runtimeId,
                accountId,
                source: "socketx",
                idempotencyKey,
                intent: envelope.payload,
            });
        } catch (error) {
            const unknown = String(error?.code || "") === OUTCOME_UNKNOWN;
            const status = unknown ? "RECONCILIATION_REQUIRED" : "REJECTED";
            const rejected = rejectionResult(error);
            this._publish({ jobId, accountId, runtimeId, messageId, status, result: rejected, envelope });
            if (unknown) {
                // The order may or may not have reached the broker. Never retry
                // blindly; the operation stays queryable for reconciliation.
                error.retryable = false;
                throw error;
            }
            return { ...rejected, operationId: jobId, operationStatus: "REJECTED" };
        }

        const operationStatus = operationStatusFor(result);
        this._publish({ jobId, accountId, runtimeId, messageId, status: operationStatus, result, envelope });
        return { ...result, operationId: jobId, operationStatus };
    }

    _publish({ jobId, accountId, runtimeId, messageId, status, result, envelope }) {
        if (!this.publishOperation) return;
        try {
            this.publishOperation({
                operationId: jobId,
                accountId,
                runtimeId,
                messageId,
                status,
                result,
                envelope,
            });
        } catch {
            // Delivery is best effort. The durable job row remains the
            // authoritative operation record and is queryable after restart.
        }
    }
}

module.exports = { SocketXCommandExecutor, operationStatusFor };
