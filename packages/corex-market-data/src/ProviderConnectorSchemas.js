"use strict";

const TWELVEDATA_ACCOUNT_CONNECTOR_SCHEMA = Object.freeze({
    axis: "data",
    config: Object.freeze({}),
    secrets: Object.freeze(["apiKey"]),
    version: "1"
});

const YAHOO_ACCOUNT_CONNECTOR_SCHEMA = Object.freeze({
    axis: "data",
    config: Object.freeze({
        symbolMapJson: Object.freeze({ type: "string", required: false, default: "{}" })
    }),
    secrets: Object.freeze([]),
    version: "1"
});

const schemas = new Map();
const listeners = new Set();
const sideEffectRisks = new Map();

function registerProviderSideEffectRisk(providerId, risk) {
    const id = String(providerId || "").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || !["none", "read-only", "can-trade", "unknown"].includes(risk)) {
        throw new TypeError("provider side-effect risk must be registered with a stable id and known risk level");
    }
    if (schemas.has(id) && !["none", "read-only"].includes(risk)) {
        throw new Error("an existing account connector must remain explicitly classified as none or read-only");
    }
    sideEffectRisks.set(id, risk);
    return risk;
}

function freezeSchema(schema) {
    const copy = {
        axis: schema.axis,
        config: { ...(schema.config || {}) },
        secrets: [...(schema.secrets || [])],
        version: String(schema.version || "1")
    };
    for (const [key, definition] of Object.entries(copy.config)) {
        if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
            throw new TypeError("connector config fields must be schema objects");
        }
        copy.config[key] = Object.freeze({ ...definition });
    }
    Object.freeze(copy.config);
    Object.freeze(copy.secrets);
    return Object.freeze(copy);
}

function registerAccountConnectorSchema(connectorType, schema, { replace = false } = {}) {
    const id = String(connectorType || "").trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) throw new TypeError("connectorType must be a stable lowercase id");
    if (!schema || schema.axis !== "data" || !schema.config || typeof schema.config !== "object" || Array.isArray(schema.config)) {
        throw new TypeError("data connector schema requires axis=data and a config object");
    }
    for (const [key, definition] of Object.entries(schema.config)) {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || !definition || typeof definition !== "object" || Array.isArray(definition) ||
            !["string", "number", "boolean"].includes(definition.type) ||
            (definition.required !== undefined && typeof definition.required !== "boolean")) {
            throw new TypeError("connector config fields must use safe keys and string/number/boolean schemas");
        }
    }
    if (!Array.isArray(schema.secrets) || schema.secrets.some((key) => typeof key !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key))) {
        throw new TypeError("connector schema secrets must be safe field names");
    }
    const risk = sideEffectRisks.get(id);
    if (!["none", "read-only"].includes(risk)) {
        throw new Error("account connector schema requires a provider explicitly classified as none or read-only");
    }
    const frozen = freezeSchema(schema);
    const existing = schemas.get(id);
    if (existing && JSON.stringify(existing) === JSON.stringify(frozen)) return existing;
    if (existing && !replace) throw new Error("account connector schema already registered: " + id);
    // Let the account registry validate/accept the contribution before it
    // becomes visible in the provider schema catalogue.
    for (const listener of listeners) listener(id, frozen);
    schemas.set(id, frozen);
    return frozen;
}

function listAccountConnectorSchemas() {
    return Array.from(schemas, ([connectorType, schema]) => Object.freeze({ connectorType, schema }));
}

/**
 * Registers all current provider contributions and subscribes to future
 * trusted plugin registrations. The callback is supplied by corex-accounts;
 * this package never imports or depends on the account persistence package.
 */
function registerAccountConnectorSchemas(register) {
    if (typeof register !== "function") throw new TypeError("register must be a function");
    const results = listAccountConnectorSchemas().map(({ connectorType, schema }) => register(connectorType, schema));
    listeners.add(register);
    return results;
}

module.exports = {
    TWELVEDATA_ACCOUNT_CONNECTOR_SCHEMA,
    YAHOO_ACCOUNT_CONNECTOR_SCHEMA,
    registerProviderSideEffectRisk,
    registerAccountConnectorSchema,
    listAccountConnectorSchemas,
    registerAccountConnectorSchemas,
    get accountConnectorSchemas() { return listAccountConnectorSchemas(); }
};

