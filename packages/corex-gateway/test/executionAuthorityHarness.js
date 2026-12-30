"use strict";

const ExecutionAuthority = require("../../../engine/core/execution/ExecutionAuthority");
const { SocketXRiskEngine } = require("../../../engine/core/pipeline/SocketXRiskEngine");
const { RiskGateway } = require("../src/socketx/RiskGateway");

let brokers;
let authority;

function resetExecutionAuthority() {
    brokers = new Map();
    authority = new ExecutionAuthority({
        registry: {
            get: (runtimeId) => brokers.get(runtimeId) || null,
        },
        riskEngine: {
            check: (broker, intent) => {
                if (typeof broker.getEquity !== "function" || typeof broker.getPositionSnapshot !== "function") return null;
                return SocketXRiskEngine.check(broker, intent);
            },
        },
    });
    RiskGateway.setExecutionAuthority(authority);
    return authority;
}

function setRuntimeBroker(runtimeId, broker, { accountId = runtimeId, mode = "PAPER", userId = "user_abc" } = {}) {
    if (!authority) resetExecutionAuthority();
    brokers.set(runtimeId, { runtimeId, broker, accountId, mode, userId });
}

module.exports = { resetExecutionAuthority, setRuntimeBroker };
