"use strict";

/**
 * Versioned, capability-based contract for trusted market-data adapters.
 * Kept separate from the legacy DataProviderContract to avoid silently
 * breaking current engine consumers during adoption.
 */
const DATA_PROVIDER_PLUGIN_CONTRACT_VERSION = "1.0.0";
const TRANSPORTS = new Set(["websocket", "http-stream", "polling"]);
const PAGINATION_MODES = new Set(["none", "offset", "cursor", "time-range"]);
const PRICE_COMPONENTS = new Set(["mid", "bid", "ask", "last"]);
const EVIDENCE_STATES = Object.freeze(["unknown", "documented", "observed", "conformance-tested"]);
const EVIDENCE_STATE_RANK = Object.freeze(Object.fromEntries(EVIDENCE_STATES.map((state, index) => [state, index])));
const {
    validateCapabilityEvidenceBinding,
    validateProviderEvidenceCatalog
} = require("./ProviderEvidenceCatalog");

/**
 * Checks that a declaration does not claim an evidence state above its
 * provider evidence record's reviewed verdict. This is a rank gate only:
 * record authenticity and sequential promotion remain review/test duties.
 */
function validateEvidenceStatePromotion(declaredState, recordSupportedState) {
    if (!Object.prototype.hasOwnProperty.call(EVIDENCE_STATE_RANK, declaredState)) {
        return { valid: false, error: "unknown declared evidence state" };
    }
    if (!Object.prototype.hasOwnProperty.call(EVIDENCE_STATE_RANK, recordSupportedState)) {
        return { valid: false, error: "unknown evidence-record supported state" };
    }
    if (EVIDENCE_STATE_RANK[declaredState] > EVIDENCE_STATE_RANK[recordSupportedState]) {
        return {
            valid: false,
            error: "declared evidence state exceeds provider evidence record"
        };
    }
    return { valid: true, error: null };
}

function containsSensitiveField(value, path = "descriptor") {
    if (!value || typeof value !== "object") return null;
    for (const [key, child] of Object.entries(value)) {
        if (/^(api.?key|access.?token|refresh.?token|token|secret|password|credentials|authorization)$/i.test(key)) {
            return path + "." + key;
        }
        const nested = containsSensitiveField(child, path + "." + key);
        if (nested) return nested;
    }
    return null;
}

function validateProviderPluginDescriptor(descriptor) {
    const errors = [];
    if (!descriptor || typeof descriptor !== "object") {
        return { valid: false, errors: ["descriptor must be an object"] };
    }
    const sensitiveField = containsSensitiveField(descriptor);
    if (sensitiveField) errors.push("descriptor must not contain secret-bearing field: " + sensitiveField);
    if (descriptor.contractVersion !== DATA_PROVIDER_PLUGIN_CONTRACT_VERSION) {
        errors.push("unsupported contractVersion");
    }
    if (typeof descriptor.id !== "string" || !/^[a-z][a-z0-9_-]*$/.test(descriptor.id)) {
        errors.push("id must be a stable lowercase provider identifier");
    }
    if (typeof descriptor.version !== "string" || !descriptor.version.trim()) {
        errors.push("version must be a non-empty string");
    }
    if (descriptor.credentialKeys !== undefined &&
        (!Array.isArray(descriptor.credentialKeys) || descriptor.credentialKeys.some((key) => typeof key !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key)))) {
        errors.push("credentialKeys must be an array of safe field names");
    }
    if (descriptor.sideEffectRisk !== undefined &&
        !["none", "read-only", "can-trade"].includes(descriptor.sideEffectRisk)) {
        errors.push("sideEffectRisk must be none, read-only or can-trade");
    }

    const caps = descriptor.capabilities;
    if (!caps || typeof caps !== "object") {
        errors.push("capabilities must be an object");
        return { valid: false, errors };
    }

    const historical = caps.historical;
    if (!historical || typeof historical.supported !== "boolean") {
        errors.push("capabilities.historical.supported must be boolean");
    } else if (historical.supported) {
        if (!Array.isArray(historical.intervals) || historical.intervals.length === 0) {
            errors.push("historical intervals must be a non-empty array");
        }
        if (!(historical.maxBars === Infinity || (Number.isInteger(historical.maxBars) && historical.maxBars > 0))) {
            errors.push("historical maxBars must be a positive integer or Infinity");
        }
        if (!PAGINATION_MODES.has(historical.pagination)) {
            errors.push("historical pagination must be a supported mode");
        }
    }

    const realtime = caps.realtime;
    if (!realtime || typeof realtime.supported !== "boolean") {
        errors.push("capabilities.realtime.supported must be boolean");
    } else if (realtime.supported && !TRANSPORTS.has(realtime.transport)) {
        errors.push("realtime transport must be websocket, http-stream or polling");
    } else if (!realtime.supported && realtime.transport !== null) {
        errors.push("unsupported realtime capability must declare transport=null");
    }

    if (!caps.replay || typeof caps.replay.supported !== "boolean") {
        errors.push("capabilities.replay.supported must be boolean");
    }
    if (!Array.isArray(caps.priceComponents) ||
        caps.priceComponents.some((item) => !PRICE_COMPONENTS.has(item))) {
        errors.push("priceComponents must contain only mid, bid, ask or last");
    }

    return { valid: errors.length === 0, errors };
}

function validateProviderPluginCatalog(descriptors, evidenceCatalog) {
    if (!Array.isArray(descriptors)) {
        return { valid: false, errors: ["catalog must be an array"], providers: {} };
    }
    const providers = {};
    const errors = [];
    const evidenceResult = validateProviderEvidenceCatalog(evidenceCatalog);
    for (const error of evidenceResult.errors) errors.push("evidence catalog: " + error);

    for (const descriptor of descriptors) {
        const result = validateProviderPluginDescriptor(descriptor);
        const id = descriptor && descriptor.id;
        if (typeof id === "string") {
            if (providers[id]) errors.push("duplicate provider id: " + id);
            providers[id] = result;
            for (const capabilityName of ["historical", "realtime", "replay"]) {
                const capability = descriptor.capabilities && descriptor.capabilities[capabilityName];
                const evidence = validateCapabilityEvidenceBinding(id, capability, evidenceCatalog);
                for (const error of evidence.errors) {
                    errors.push(id + "." + capabilityName + ": " + error);
                }
            }
        }
        for (const error of result.errors) errors.push((id || "unknown") + ": " + error);
    }
    return { valid: errors.length === 0, errors, providers };
}

function validateProviderPlugin(instance, descriptor) {
    const descriptorResult = validateProviderPluginDescriptor(descriptor);
    const errors = [...descriptorResult.errors];
    if (!instance || typeof instance !== "object") {
        errors.push("provider instance must be an object");
        return { valid: false, errors };
    }

    for (const method of ["connect", "getCapabilities", "getStatus", "cleanup"]) {
        if (typeof instance[method] !== "function") errors.push("provider must implement " + method + "()");
    }

    const caps = descriptor && descriptor.capabilities;
    if (caps && caps.historical && caps.historical.supported && typeof instance.fetchHistory !== "function") {
        errors.push("historical capability requires fetchHistory()");
    }
    if (caps && caps.realtime && caps.realtime.supported) {
        if (typeof instance.subscribe !== "function") errors.push("realtime capability requires subscribe()");
        if (typeof instance.unsubscribe !== "function") errors.push("realtime capability requires unsubscribe()");
    }
    if (caps && caps.replay && caps.replay.supported && typeof instance.startReplay !== "function") {
        errors.push("replay capability requires startReplay()");
    }

    if (typeof instance.getCapabilities === "function" && caps) {
        try {
            const actual = instance.getCapabilities();
            for (const capability of ["historical", "realtime", "replay"]) {
                const expected = !!caps[capability]?.supported;
                const reported = !!actual?.[capability]?.supported;
                if (expected !== reported) {
                    errors.push("runtime capabilities contradict " + capability + " descriptor");
                }
            }
        } catch (error) {
            errors.push("getCapabilities() failed: " + error.message);
        }
    }

    return { valid: errors.length === 0, errors };
}

module.exports = {
    DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    validateProviderPluginDescriptor,
    validateProviderPluginCatalog,
    validateEvidenceStatePromotion,
    EVIDENCE_STATES,
    validateProviderPlugin,
    TRANSPORTS: Object.freeze([...TRANSPORTS]),
    PAGINATION_MODES: Object.freeze([...PAGINATION_MODES]),
    PRICE_COMPONENTS: Object.freeze([...PRICE_COMPONENTS])
};
