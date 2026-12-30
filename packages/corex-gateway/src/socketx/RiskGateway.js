"use strict";

const AUTH_ERROR_PATTERNS = [
    /401/,
    /unauthorized/i,
    /authentication/i,
    /credential/i,
    /token.*expired/i,
    /invalid.*token/i,
    /access.*denied/i,
    /forbidden/i,
];

function _isAuthError(err) {
    const msg = String(err?.message || "");
    return AUTH_ERROR_PATTERNS.some((re) => re.test(msg));
}

class RiskGateway {
    static _executionAuthority = null;

    static setExecutionAuthority(authority) {
        if (authority !== null && typeof authority?.submit !== "function") {
            throw new TypeError("ExecutionAuthority must expose submit()");
        }
        RiskGateway._executionAuthority = authority;
    }

    static async submit({ connection, command }) {
        const authority = RiskGateway._executionAuthority;
        if (!authority) {
            return {
                status: "REJECTED",
                reason: "Execution authority is not configured",
                reasonCode: "BROKER_ERROR",
            };
        }

        const payload = command?.payload || {};
        try {
            return await authority.submit({
                runtimeId: connection?.runtimeId || command?.runtimeId,
                accountId: connection?.accountId || command?.scope?.accountId || payload.accountId || null,
                source: "socketx",
                idempotencyKey: command?.messageId || null,
                intent: {
                    action: payload.action,
                    symbol: payload.symbol,
                    quantity: payload.quantity,
                    orderType: payload.orderType,
                    stopLoss: payload.stopLoss,
                    takeProfit: payload.takeProfit,
                    limitPrice: payload.limitPrice,
                    targetPositionId: payload.targetPositionId,
                    targetOrderId: payload.targetOrderId,
                },
            });
        } catch (err) {
            const reasonCode = err?.reasonCode === "RUNTIME_NOT_FOUND" ? "NOT_FOUND"
                : err?.reasonCode || (_isAuthError(err) ? "BROKER_UNAUTHORIZED" : "BROKER_ERROR");
            return { status: "REJECTED", reason: err?.message || "Command rejected", reasonCode };
        }
    }
}

module.exports = { RiskGateway };
