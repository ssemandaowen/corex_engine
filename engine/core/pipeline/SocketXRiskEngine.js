"use strict";

const SignalProcessingEngine = require("./SignalProcessingEngine");

const SocketXRiskEngine = {
    check(broker, intent, context = {}) {
        const result = SignalProcessingEngine.validateForCommand({
            broker,
            intent,
            runtimeId: context.runtimeId || "socket_x",
        });
        if (!result?.accepted) {
            return {
                reasonCode: "RISK_LIMIT_EXCEEDED",
                reason: "Portfolio risk limit exceeded",
            };
        }
        return null;
    },
};

module.exports = { SocketXRiskEngine };