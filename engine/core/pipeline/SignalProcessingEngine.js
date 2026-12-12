// engine/core/pipeline/SignalProcessingEngine.js
"use strict";

const logger = require("@utils/logger");
const RuntimeRegistry = require("../runtime/RuntimeRegistry");

const log = logger.createModuleLogger('SIGNAL_PROCESSING', {
    category: 'pipeline',
    ui: true,
    uiLevels: ['info', 'warn', 'error']
});

class SignalProcessingEngine {
    constructor() {
        this.maxDrawdownThresholdPct = 10.0;
        this.maxDailyLossLimit = 2500;
    }

    process(intent, context = {}) {
        const entry = RuntimeRegistry.get(context.strategyId);
        const brokerInstance = entry?.broker;
        if (!intent) return null;
        if (!brokerInstance) return null;

        const runtimeId = entry.runtimeId;

        if (!intent.intent || !intent.side || !intent.symbol) {
            log.error(`[PROCESSING_REJECTION] Runtime ${runtimeId} emitted a structurally malformed intent object.`);
            return null;
        }

        return this._validateRisk(intent, brokerInstance, runtimeId);
    }

    validateForCommand({ broker, intent, runtimeId = "socket_x" }) {
        if (!broker) return null;
        if (!intent || !intent.intent || !intent.side || !intent.symbol) {
            log.error(`[PROCESSING_REJECTION] Runtime ${runtimeId} emitted a structurally malformed intent object.`);
            return null;
        }
        return this._validateRisk(intent, broker, runtimeId);
    }

    _validateRisk(intent, brokerInstance, runtimeId) {
        const currentEquity = brokerInstance.getEquity();
        const initialAllocation = brokerInstance.initialCash;
        const currentDrawdownPct = ((initialAllocation - currentEquity) / initialAllocation) * 100;

        if (currentDrawdownPct >= this.maxDrawdownThresholdPct) {
            log.error(`[PROCESSING_RISK_BLOCK] Runtime ${runtimeId} blocked: Strategy crossed max drawdown limit ceiling (${currentDrawdownPct.toFixed(2)}% >= ${this.maxDrawdownThresholdPct}%).`);
            return null;
        }

        const positionSnapshot = brokerInstance.getPositionSnapshot(intent.symbol) || {};
        const currentPosition = Object.values(positionSnapshot.positions || {})[0] || null;
        const normalizeSide = (side) => {
            const value = String(side || "").toLowerCase();
            if (value === "buy") return "long";
            if (value === "sell") return "short";
            return value;
        };

        if (intent.intent === "EXIT" && !currentPosition) {
            return null;
        }

        if (
            intent.intent === "ENTER" &&
            currentPosition &&
            normalizeSide(currentPosition.side) === normalizeSide(intent.side) &&
            !intent.allowScaling
        ) {
            return null;
        }

        return { accepted: true, signal: intent };
    }
}

module.exports = new SignalProcessingEngine();