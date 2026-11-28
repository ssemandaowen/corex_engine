"use strict";

const {
    validateProviderPluginCatalog,
    validateProviderPlugin
} = require("./ProviderPluginContract");
const { loadProviderEvidenceCatalog } = require("./ProviderEvidenceCatalog");

function cloneAndFreeze(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(cloneAndFreeze));
    if (value && typeof value === "object") {
        const copy = {};
        for (const [key, child] of Object.entries(value)) copy[key] = cloneAndFreeze(child);
        return Object.freeze(copy);
    }
    return value;
}

/**
 * Explicit v1 plugin registry. Registration and construction are both gated
 * by the provider's reviewed evidence record; this registry is separate from
 * the legacy DataProviderFactory compatibility path.
 */
class ProviderPluginRegistry {
    constructor(options = {}) {
        this._evidenceCatalog = options.evidenceCatalog || loadProviderEvidenceCatalog();
        this._entries = new Map();
    }

    register(descriptor, factory) {
        const id = descriptor && descriptor.id;
        if (typeof factory !== "function") {
            throw new TypeError("provider plugin factory must be a function");
        }
        if (this._entries.has(id)) {
            throw new Error("provider plugin already registered: " + id);
        }

        const validation = validateProviderPluginCatalog([descriptor], this._evidenceCatalog);
        if (!validation.valid) {
            throw new Error("provider plugin registration rejected: " + validation.errors.join("; "));
        }

        const immutableDescriptor = cloneAndFreeze(descriptor);
        this._entries.set(id, { descriptor: immutableDescriptor, factory });
        return immutableDescriptor;
    }

    has(providerId) {
        return this._entries.has(providerId);
    }

    getDescriptor(providerId) {
        const entry = this._entries.get(providerId);
        return entry ? entry.descriptor : null;
    }

    list() {
        return Array.from(this._entries.values(), (entry) => entry.descriptor);
    }

    async create(providerId, options = {}) {
        const entry = this._entries.get(providerId);
        if (!entry) throw new Error("provider plugin is not registered: " + providerId);

        const instance = await entry.factory(options);
        const validation = validateProviderPlugin(instance, entry.descriptor);
        if (!validation.valid) {
            if (instance && typeof instance.cleanup === "function") {
                try { await instance.cleanup(); } catch { /* preserve validation failure */ }
            }
            throw new Error("provider plugin instance rejected: " + validation.errors.join("; "));
        }
        return instance;
    }
}

module.exports = { ProviderPluginRegistry };
