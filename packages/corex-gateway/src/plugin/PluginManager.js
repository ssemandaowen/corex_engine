"use strict";

function deepClone(value) {
    if (Array.isArray(value)) return value.map(deepClone);
    if (value && typeof value === "object") {
        const copy = {};
        for (const [key, child] of Object.entries(value)) copy[key] = deepClone(child);
        return copy;
    }
    return value;
}

/**
 * Server-side provider catalogue only. User installation state is persisted
 * separately by PluginInstallationRepository and must never live in this
 * process-wide registry.
 */
class PluginManager {
    constructor({ providerRegistry, defaultAxis = null } = {}) {
        if (!providerRegistry || typeof providerRegistry.list !== "function") {
            throw new TypeError("providerRegistry is required");
        }
        this.providerRegistry = providerRegistry;
        this.defaultAxis = defaultAxis;
    }

    discover() {
        return this.providerRegistry.list().map((descriptor) => Object.freeze(deepClone({
            id: descriptor.id,
            name: descriptor.name || descriptor.id,
            axis: descriptor.axis || this.defaultAxis,
            version: descriptor.version,
            capabilities: descriptor.capabilities || [],
            credentialKeys: descriptor.credentialKeys || [],
            verified: descriptor.verified,
            status: "available"
        })));
    }

    getPlugin(pluginId) {
        const id = String(pluginId || "").trim();
        const descriptor = this.providerRegistry.getDescriptor(id);
        if (!descriptor) return null;
        return Object.freeze(deepClone({
            id,
            name: descriptor.name || id,
            axis: descriptor.axis || this.defaultAxis,
            version: descriptor.version,
            capabilities: descriptor.capabilities || [],
            credentialKeys: descriptor.credentialKeys || [],
            verified: descriptor.verified,
            status: "available"
        }));
    }
}

module.exports = { PluginManager };
