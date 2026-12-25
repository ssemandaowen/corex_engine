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
        const currentPosition = brokerInstance.getPositionSnapshot(intent.symbol);

        // Exit/reduction intents must never be blocked by entry-risk controls.
        // They are still rejected when there is no matching open position.
        if (intent.intent === "EXIT") {
            if (!currentPosition || currentPosition.side === "FLAT") return null;
            return { accepted: true, signal: intent };
        }

        if (intent.intent !== "ENTER") return { accepted: true, signal: intent };

        const currentEquity = brokerInstance.getEquity();
        const initialAllocation = brokerInstance.initialCash;
        if (currentEquity === null || currentEquity === undefined ||
            !Number.isFinite(Number(currentEquity)) ||
            !Number.isFinite(Number(initialAllocation)) || Number(initialAllocation) <= 0) {
            log.warn(`[PROCESSING_RISK_BLOCK] Runtime ${runtimeId} blocked: account valuation is unavailable; new entries fail closed.`);
            return null;
        }

        const currentDrawdownPct = ((Number(initialAllocation) - Number(currentEquity)) / Number(initialAllocation)) * 100;
        const configuredMaxDrawdownPct = Number(brokerInstance.config?.maxDrawdownPct);
        const maxDrawdownThresholdPct = Number.isFinite(configuredMaxDrawdownPct) && configuredMaxDrawdownPct > 0
            ? configuredMaxDrawdownPct
            : this.maxDrawdownThresholdPct;
        if (currentDrawdownPct >= maxDrawdownThresholdPct) {
            log.error(`[PROCESSING_RISK_BLOCK] Runtime ${runtimeId} blocked: Account max drawdown limit reached (${currentDrawdownPct.toFixed(2)}% >= ${maxDrawdownThresholdPct}%).`);
            return null;
        }

        if (currentPosition?.side === intent.side && !intent.allowScaling) return null;
        return { accepted: true, signal: intent };
    }
}

module.exports = new SignalProcessingEngine();