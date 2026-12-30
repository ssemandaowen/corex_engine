"use strict";

const crypto = require("crypto");

function reconciliationError(cause) {
    const error = new Error("SOCKETX_EXECUTION_OUTCOME_UNKNOWN");
    error.code = "SOCKETX_EXECUTION_OUTCOME_UNKNOWN";
    error.retryable = false;
    if (cause) error.cause = cause;
    return error;
}

class SocketXExecutionClient {
    constructor({ send, timeoutMs = 30_000, requestId = () => crypto.randomUUID() } = {}) {
        this.send = send;
        this.timeoutMs = Math.max(1, Number(timeoutMs) || 30_000);
        this.requestId = requestId;
        this.pending = new Map();
    }

    execute(command) {
        if (typeof this.send !== "function") {
            const error = new Error("SOCKETX_EXECUTION_BRIDGE_NOT_CONFIGURED");
            error.code = "SOCKETX_EXECUTION_BRIDGE_NOT_CONFIGURED";
            error.retryable = true;
            return Promise.reject(error);
        }

        const requestId = String(this.requestId());
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(requestId);
                reject(reconciliationError());
            }, this.timeoutMs);
            this.pending.set(requestId, { resolve, reject, timer });

            try {
                this.send({ type: "SOCKETX_EXECUTION_REQUEST", requestId, payload: command }, (error) => {
                    if (!error) return;
                    const pending = this.pending.get(requestId);
                    if (!pending) return;
                    this.pending.delete(requestId);
                    clearTimeout(pending.timer);
                    pending.reject(reconciliationError(error));
                });
            } catch (error) {
                const pending = this.pending.get(requestId);
                if (!pending) return;
                this.pending.delete(requestId);
                clearTimeout(pending.timer);
                pending.reject(reconciliationError(error));
            }
        });
    }

    handleMessage(message) {
        if (String(message?.type || "").toUpperCase() !== "SOCKETX_EXECUTION_RESULT") return false;
        const requestId = String(message.requestId || "");
        const pending = this.pending.get(requestId);
        if (!pending) return false;
        this.pending.delete(requestId);
        clearTimeout(pending.timer);

        const response = message.payload || {};
        if (response.outcomeUnknown) {
            pending.reject(reconciliationError(response.error));
        } else if (response.error) {
            const error = new Error(String(response.error.message || response.error.code || "SOCKETX_EXECUTION_FAILED"));
            error.code = String(response.error.code || "SOCKETX_EXECUTION_FAILED");
            error.retryable = response.error.retryable !== false;
            pending.reject(error);
        } else {
            pending.resolve(response.result || null);
        }
        return true;
    }
}

module.exports = { SocketXExecutionClient, reconciliationError };
