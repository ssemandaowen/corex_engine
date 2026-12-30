"use strict";

function cloneAndFreeze(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(cloneAndFreeze));
    if (value && typeof value === "object") {
        const copy = {};
        for (const [key, child] of Object.entries(value)) copy[key] = cloneAndFreeze(child);
        return Object.freeze(copy);
    }
    return value;
}

const PUBLIC_CAPABILITY_FIELDS = Object.freeze([
    "intervals",
    "maxBars",
    "pagination",
    "transport",
    "evidenceCapability",
    "evidence"
]);
const NON_CAPABILITY_FIELDS = new Set(["priceComponents"]);

class CapabilityRegistry {
    constructor({ pluginManager } = {}) {
        if (!pluginManager || typeof pluginManager.discover !== "function" || typeof pluginManager.getPlugin !== "function") {
            throw new TypeError("pluginManager is required");
        }
        this.pluginManager = pluginManager;
    }

    discover({ axis, capability, pluginId, status } = {}) {
        return this.pluginManager.discover()
            .filter((plugin) => !axis || plugin.axis === axis)
            .filter((plugin) => !pluginId || plugin.id === pluginId)
            .filter((plugin) => !status || plugin.status === status)
            .filter((plugin) => !capability || this.hasCapability(plugin, capability))
            .map((plugin) => this.describe(plugin.id));
    }

    describe(pluginId) {
        const plugin = this.pluginManager.getPlugin(pluginId);
        if (!plugin) return null;
        return cloneAndFreeze({
            pluginId: plugin.id,
            name: plugin.name || plugin.id,
            axis: plugin.axis,
            version: plugin.version,
            capabilities: this._normalizeCapabilities(plugin.capabilities),
            status: plugin.status,
            verified: plugin.verified === true
        });
    }

    getCapability(pluginId, capability) {
        const plugin = this.describe(pluginId);
        if (!plugin) return null;
        const id = String(capability || "").trim();
        const entry = plugin.capabilities.find((item) => item.id === id);
        if (!entry || entry.supported !== true) return null;
        return cloneAndFreeze({
            pluginId: plugin.pluginId,
            axis: plugin.axis,
            version: plugin.version,
            status: plugin.status,
            verified: plugin.verified,
            ...entry
        });
    }

    hasCapability(pluginOrId, capability) {
        const id = String(capability || "").trim();
        if (!id) return false;
        const plugin = typeof pluginOrId === "string"
            ? this.pluginManager.getPlugin(pluginOrId)
            : pluginOrId;
        if (!plugin) return false;
        return this._normalizeCapabilities(plugin.capabilities)
            .some((entry) => entry.id === id && entry.supported === true);
    }

    require(pluginId, capability) {
        const plugin = this.describe(pluginId);
        if (!plugin) throw new Error("plugin is not registered: " + pluginId);
        if (!this.hasCapability(plugin, capability)) {
            throw new Error("plugin capability is unavailable: " + pluginId + "::" + capability);
        }
        // Return the public descriptor, not the PluginManager record: that record
        // includes credential field names intended only for server-side setup.
        return plugin;
    }

    _normalizeCapabilities(capabilities) {
        if (Array.isArray(capabilities)) {
            return capabilities.map((value) => {
                const id = typeof value === "string" ? value : String(value?.id || "");
                const supported = typeof value === "string"
                    ? true
                    : value?.supported === true;
                return { id, supported };
            }).filter((entry) => entry.id);
        }
        if (capabilities && typeof capabilities === "object") {
            return Object.entries(capabilities)
                .filter(([id]) => !NON_CAPABILITY_FIELDS.has(id))
                .map(([id, value]) => {
                    const details = value && typeof value === "object" ? value : {};
                    const supported = value === true || details.supported === true;
                    const entry = { id, supported };
                    for (const key of PUBLIC_CAPABILITY_FIELDS) {
                        if (Object.prototype.hasOwnProperty.call(details, key)) {
                            entry[key] = details[key];
                        }
                    }
                    return entry;
                });
        }
        return [];
    }
}

module.exports = { CapabilityRegistry };
