"use strict";

const crypto = require("crypto");

const LIVE_EXECUTION_DISABLED = "LIVE_EXECUTION_DISABLED";
const DEFAULT_DEDUP_MAX_ENTRIES = 5000;

/**
 * Server-owned order entry convergence point.
 * Resolves a broker only through RuntimeRegistry and never creates broker state itself.
 */
class ExecutionAuthority {
    constructor({ registry, riskEngine, riskGateway } = {}) {
        this.registry = registry;
        this.riskEngine = riskEngine || null;
        this.riskGateway = riskGateway || null;
        // Process-local, defense-in-depth replay cache. The durable duplicate
        // authority is the Socket_X inbox / job idempotency key persisted in
        // PostgreSQL; this map only short-circuits repeats inside one process.
        this._dedup = new Map();
        this._dedupMaxEntries = DEFAULT_DEDUP_MAX_ENTRIES;
    }

    setRiskEngine(riskEngine) {
        this.riskEngine = riskEngine;
    }

    setRiskGateway(riskGateway) {
        this.riskGateway = riskGateway;
    }

    normalizeIntent(input = {}) {
        const intent = String(input.intent || input.action || "").toUpperCase();
        const symbol = String(input.symbol || "").trim().toUpperCase();
        const quantity = Number(input.quantity ?? input.Volume);

        if (!symbol) throw new Error("SYMBOL_REQUIRED");

        if (intent === "BUY" || intent === "ENTER" || intent === "SELL") {
            if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("INVALID_QUANTITY");
            const side = intent === "SELL" || input.side === "short" ? "short"
                : intent === "ENTER" ? String(input.side || "long").toLowerCase() : "long";
            if (side !== "long" && side !== "short") throw new Error("INVALID_SIDE");
            return {
                intent: "ENTER",
                side,
                symbol,
                quantity,
                orderType: input.orderType || input.OrderType || "MARKET",
                sl: input.sl ?? input.stopLoss,
                tp: input.tp ?? input.takeProfit,
                price: input.price ?? input.limitPrice,
                stopPrice: input.stopPrice ?? input.StopPrice,
                allowScaling: input.allowScaling === true,
            };
        }

        if (intent === "EXIT") {
            if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("INVALID_QUANTITY");
            return { intent: "EXIT", side: input.side || null, symbol, quantity };
        }
        if (intent === "MODIFY") {
            return { intent: "MODIFY", side: null, symbol, quantity: 0,
                targetPositionId: input.targetPositionId, stopLoss: input.stopLoss, takeProfit: input.takeProfit };
        }
        if (intent === "CANCEL") {
            return { intent: "CANCEL", side: null, symbol, quantity: 0,
                targetOrderId: input.targetOrderId };
        }
        throw new Error("UNKNOWN_INTENT");
    }

    async submit({ runtimeId, accountId = null, source = "strategy", idempotencyKey = null, intent }) {
        if (!runtimeId) throw new Error("RUNTIME_ID_REQUIRED");

        const entry = this.registry?.get(runtimeId);
        if (!entry?.broker) {
            const error = new Error("RUNTIME_BROKER_NOT_FOUND");
            error.reasonCode = "RUNTIME_NOT_FOUND";
            throw error;
        }
        if (source === "socketx" && (!accountId || !entry.accountId || String(entry.accountId) !== String(accountId))) {
            const error = new Error("ACCOUNT_RUNTIME_MISMATCH");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        if (accountId && entry.accountId && String(entry.accountId) !== String(accountId)) {
            const error = new Error("ACCOUNT_RUNTIME_MISMATCH");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }

        // LIVE is denied at the authoritative boundary, not just hidden in the
        // UI or left unmounted at the transport. Nothing below this guard runs
        // until real-broker security and reconciliation are verified.
        if (String(entry.mode || "").toUpperCase() === "LIVE") {
            return {
                status: "REJECTED",
                reasonCode: LIVE_EXECUTION_DISABLED,
                reason: "LIVE execution is disabled until real-broker conformance and reconciliation are verified",
            };
        }

        const normalized = this.normalizeIntent(intent);
        const dedupeKey = idempotencyKey ? `${source}:${runtimeId}:${accountId || ""}:${idempotencyKey}` : null;
        if (dedupeKey && this._dedup.has(dedupeKey)) {
            return { ...this._dedup.get(dedupeKey), duplicate: true };
        }

        let risk;
        if (this.riskEngine?.check) {
            risk = this.riskEngine.check(entry.broker, normalized, {
                runtimeId,
                accountId: entry.accountId || accountId || null,
                entry,
            });
        } else if (this.riskGateway?.check) {
            risk = await this.riskGateway.check(entry.broker, normalized);
        }
        if (risk) {
            return { status: "REJECTED", reason: risk.reason, reasonCode: risk.reasonCode || "RISK_LIMIT_EXCEEDED" };
        }

        let result;
        try {
            if (normalized.intent === "MODIFY") {
                result = await entry.broker.modify(normalized.targetPositionId, {
                    stopLoss: normalized.stopLoss,
                    takeProfit: normalized.takeProfit,
                });
            } else if (normalized.intent === "CANCEL") {
                result = await entry.broker.cancel(normalized.targetOrderId);
            } else {
                result = await entry.broker.handle(normalized);
            }
        } catch (cause) {
            const error = new Error("SOCKETX_EXECUTION_OUTCOME_UNKNOWN");
            error.code = "SOCKETX_EXECUTION_OUTCOME_UNKNOWN";
            error.cause = cause;
            error.retryable = false;
            throw error;
        }

        const envelope = {
            status: result?.status || "ERROR",
            orderId: result?.orderId,
            ...(result?.executionId !== undefined ? { executionId: result.executionId } : {}),
            avgFillPrice: result?.avgFillPrice,
            ...(result?.filled !== undefined ? { filled: result.filled } : {}),
            ...(result?.quantity !== undefined ? { quantity: result.quantity } : {}),
            ...(result?.symbol !== undefined ? { symbol: result.symbol } : {}),
            ...(result?.side !== undefined ? { side: result.side } : {}),
            ...(result?.commission !== undefined ? { commission: result.commission } : {}),
            ...(result?.timestamp !== undefined ? { timestamp: result.timestamp } : {}),
            reason: result?.reason,
            reasonCode: result?.reasonCode,
            requestId: crypto.randomUUID ? crypto.randomUUID() : null,
            source,
            runtimeId,
            accountId: accountId || entry.accountId || null,
        };

        if (dedupeKey) {
            this._dedup.set(dedupeKey, envelope);
            this._pruneDedup();
        }
        return envelope;
    }

    _pruneDedup() {
        // Map preserves insertion order, so the first key is the oldest replay
        // entry. Bounded memory keeps a long-running process from leaking.
        while (this._dedup.size > this._dedupMaxEntries) {
            const oldest = this._dedup.keys().next().value;
            if (oldest === undefined) break;
            this._dedup.delete(oldest);
        }
    }

    clearDeduplication() {
        this._dedup.clear();
    }
}

module.exports = ExecutionAuthority;
module.exports.instance = null;
module.exports.LIVE_EXECUTION_DISABLED = LIVE_EXECUTION_DISABLED;
