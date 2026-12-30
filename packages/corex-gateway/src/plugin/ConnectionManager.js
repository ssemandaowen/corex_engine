"use strict";

const crypto = require("crypto");

function cloneSafe(value) {
    if (Array.isArray(value)) return value.map(cloneSafe);
    if (value && typeof value === "object") {
        const copy = {};
        for (const [key, child] of Object.entries(value)) copy[key] = cloneSafe(child);
        return copy;
    }
    return value;
}

class ConnectionManager {
    constructor({ accountId, userId, pluginManager, connectionsService, installationRepository, clock = () => new Date() } = {}) {
        if (!accountId) throw new TypeError("accountId is required");
        if (!userId) throw new TypeError("userId is required");
        if (!pluginManager) throw new TypeError("pluginManager is required");
        if (!connectionsService || typeof connectionsService.saveConnection !== "function") {
            throw new TypeError("connectionsService is required");
        }
        if (!installationRepository || typeof installationRepository.isInstalled !== "function") {
            throw new TypeError("installationRepository is required");
        }
        this.accountId = String(accountId);
        this.userId = String(userId);
        this.pluginManager = pluginManager;
        this.connectionsService = connectionsService;
        this.installationRepository = installationRepository;
        this.clock = clock;
        this._connections = new Map();
    }

    async create({ pluginId, config = {}, credentials = {} } = {}) {
        const plugin = this.pluginManager.getPlugin(pluginId);
        if (!plugin) throw new Error("plugin is not registered: " + pluginId);
        if (!await this.installationRepository.isInstalled(this.userId, pluginId)) {
            throw new Error("plugin is not installed: " + pluginId);
        }

        const saved = await this.connectionsService.saveConnection(this.accountId, pluginId, config, credentials);
        const connectionId = String(saved?.connectionId || crypto.randomUUID());
        const record = Object.freeze({
            connectionId,
            accountId: this.accountId,
            pluginId,
            config: cloneSafe(config),
            status: "active",
            health: "unknown",
            settingsVersion: Number(saved?.settingsVersion || 1),
            createdAt: this.clock().toISOString(),
            updatedAt: this.clock().toISOString()
        });
        this._connections.set(connectionId, record);
        return this.get(connectionId);
    }

    async recover() {
        if (typeof this.connectionsService.listConnections !== "function") return this.list();
        const rows = await this.connectionsService.listConnections(this.accountId, { includeRevoked: false });
        for (const row of rows || []) {
            const connectionId = String(row?.connectionId || "");
            if (!connectionId) continue;
            const pluginId = String(row?.connectorType || "");
            if (!this.pluginManager.getPlugin(pluginId)) continue;
            if (!await this.installationRepository.isInstalled(this.userId, pluginId)) continue;
            const record = Object.freeze({
                connectionId,
                accountId: this.accountId,
                pluginId,
                config: cloneSafe(row.config || {}),
                status: row.status === "active" ? "active" : "disabled",
                health: row.status === "active" ? "unknown" : "disconnected",
                settingsVersion: Number(row.settingsVersion || 1),
                createdAt: this.clock().toISOString(),
                updatedAt: this.clock().toISOString()
            });
            this._connections.set(connectionId, record);
        }
        return this.list();
    }

    get(connectionId) {
        const record = this._connections.get(String(connectionId || ""));
        if (!record) return null;
        return cloneSafe(record);
    }

    list({ pluginId } = {}) {
        const records = [];
        for (const record of this._connections.values()) {
            if (pluginId && record.pluginId !== pluginId) continue;
            records.push(cloneSafe(record));
        }
        return records;
    }

    _applyLocalPatch(connectionId, patch = {}) {
        const id = String(connectionId || "");
        const record = this._connections.get(id);
        if (!record) throw new Error("connection not found: " + id);
        const next = { ...record, updatedAt: this.clock().toISOString() };
        for (const key of ["status", "health"]) {
            if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = cloneSafe(patch[key]);
        }
        const immutable = Object.freeze(next);
        this._connections.set(id, immutable);
        return cloneSafe(immutable);
    }

    async update(connectionId, patch = {}) {
        const id = String(connectionId || "");
        const record = this._connections.get(id);
        if (!record) throw new Error("connection not found: " + id);
        let settingsVersion = record.settingsVersion;
        let config = record.config;
        if (Object.prototype.hasOwnProperty.call(patch, "config")) {
            if (typeof this.connectionsService.updateConnectionConfig !== "function") {
                throw new Error("CONNECTION_CONFIG_UPDATE_UNAVAILABLE");
            }
            const saved = await this.connectionsService.updateConnectionConfig(id, this.accountId, patch.config);
            settingsVersion = Number(saved?.settingsVersion || settingsVersion);
            config = cloneSafe(patch.config);
        }
        if (Object.prototype.hasOwnProperty.call(patch, "status")) {
            if (typeof this.connectionsService.updateConnectionStatus !== "function") {
                throw new Error("CONNECTION_STATUS_UPDATE_UNAVAILABLE");
            }
            await this.connectionsService.updateConnectionStatus(id, this.accountId, patch.status);
        }
        const next = { ...record, config, settingsVersion, updatedAt: this.clock().toISOString() };
        for (const key of ["status", "health"]) {
            if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = cloneSafe(patch[key]);
        }
        const immutable = Object.freeze(next);
        this._connections.set(id, immutable);
        return cloneSafe(immutable);
    }

    async enable(connectionId) {
        return this.update(connectionId, { status: "active", health: "unknown" });
    }

    async disable(connectionId) {
        return this.update(connectionId, { status: "disabled", health: "disconnected" });
    }

    async revoke(connectionId) {
        const id = String(connectionId || "");
        const record = this._connections.get(id);
        if (!record) throw new Error("connection not found: " + id);
        if (typeof this.connectionsService.revokeConnection === "function") {
            await this.connectionsService.revokeConnection(id, this.accountId);
        }
        this._connections.delete(id);
        return true;
    }

    setHealth(connectionId, health) {
        if (!["healthy", "degraded", "disconnected", "unknown"].includes(health)) {
            throw new Error("invalid connection health: " + health);
        }
        return this.update(connectionId, { health });
    }

    count() {
        return this._connections.size;
    }
}

module.exports = { ConnectionManager };
