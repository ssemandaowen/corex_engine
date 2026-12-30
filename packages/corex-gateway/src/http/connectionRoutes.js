"use strict";

const express = require("express");
const { ConnectionManager } = require("../plugin/ConnectionManager");

function createConnectionRouter({ connectionsService, pluginManager, accountRepository, installationRepository } = {}) {
    if (!connectionsService || typeof connectionsService.saveConnection !== "function") {
        throw new TypeError("connectionsService is required");
    }
    if (!pluginManager || typeof pluginManager.getPlugin !== "function") {
        throw new TypeError("pluginManager is required");
    }
    if (!accountRepository || typeof accountRepository.getByAccountId !== "function") {
        throw new TypeError("accountRepository is required");
    }
    if (!installationRepository || typeof installationRepository.isInstalled !== "function") {
        throw new TypeError("installationRepository is required");
    }

    const router = express.Router();

    // Cache a recovered manager per authenticated user/account pair. Durable
    // connection identity and configuration remain in ConnectionsService.
    const managerCache = new Map();

    function resolveAccountId(req) {
        const accountId = String(req.body?.accountId || req.query?.accountId || "").trim();
        if (!accountId) throw new Error("ACCOUNT_ID_REQUIRED");
        return accountId;
    }

    router.use(async (req, res, next) => {
        const userId = req.user?.sub;
        if (!userId) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });

        let accountId;
        try {
            accountId = resolveAccountId(req);
        } catch {
            return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
        }

        try {
            const account = await accountRepository.getByAccountId(accountId);
            if (!account || String(account.userId) !== String(userId)) {
                return res.status(404).json({ success: false, error: "TRADING_ACCOUNT_NOT_FOUND" });
            }
            req.accountId = accountId;
            return next();
        } catch {
            return res.status(500).json({ success: false, error: "ACCOUNT_OWNERSHIP_CHECK_FAILED" });
        }
    });

    async function getManager(req) {
        const accountId = req.accountId;
        const userId = String(req.user.sub);
        const cacheKey = `${userId}::${accountId}`;
        let entry = managerCache.get(cacheKey);
        if (!entry) {
            const manager = new ConnectionManager({
                accountId,
                userId,
                pluginManager,
                connectionsService,
                installationRepository
            });
            entry = { manager, ready: manager.recover() };
            managerCache.set(cacheKey, entry);
        }
        try {
            await entry.ready;
            return entry.manager;
        } catch (error) {
            if (managerCache.get(cacheKey) === entry) managerCache.delete(cacheKey);
            throw error;
        }
    }

    // GET /connections — list connections for an account
    router.get("/", async (req, res) => {
        try {
            const manager = await getManager(req);
            const pluginId = req.query.pluginId ? String(req.query.pluginId).trim() : undefined;
            const items = manager.list({ pluginId });
            return res.json({ success: true, payload: { items, count: items.length } });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_LIST_FAILED" });
        }
    });

    // GET /connections/:connectionId — get a single connection
    router.get("/:connectionId", async (req, res) => {
        try {
            const manager = await getManager(req);
            const connection = manager.get(req.params.connectionId);
            if (!connection) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
            return res.json({ success: true, payload: connection });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_LOOKUP_FAILED" });
        }
    });

    // POST /connections — create a new connection (URLs, credentials, account mapping)
    router.post("/", async (req, res) => {
        try {
            const manager = await getManager(req);
            const { pluginId, config = {}, credentials = {} } = req.body || {};
            if (!pluginId) return res.status(400).json({ success: false, error: "PLUGIN_ID_REQUIRED" });
            const connection = await manager.create({ pluginId, config, credentials });
            return res.status(201).json({ success: true, payload: connection });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            if (message.includes("not registered")) {
                return res.status(404).json({ success: false, error: "PLUGIN_NOT_REGISTERED" });
            }
            if (message.includes("not installed")) {
                return res.status(409).json({ success: false, error: "PLUGIN_NOT_INSTALLED" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_CREATE_FAILED" });
        }
    });

    // PATCH /connections/:connectionId — update connection config/status/health
    router.patch("/:connectionId", async (req, res) => {
        try {
            const manager = await getManager(req);
            const patch = req.body || {};
            const updated = await manager.update(req.params.connectionId, patch);
            return res.json({ success: true, payload: updated });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            if (message.includes("not found")) {
                return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
            }
            if (message.includes("CONNECTION_STATUS_INVALID")) {
                return res.status(400).json({ success: false, error: "CONNECTION_STATUS_INVALID" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_UPDATE_FAILED" });
        }
    });

    // DELETE /connections/:connectionId — revoke a connection
    router.delete("/:connectionId", async (req, res) => {
        try {
            const manager = await getManager(req);
            const ok = await manager.revoke(req.params.connectionId);
            if (!ok) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
            return res.json({ success: true, payload: { revoked: true } });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            if (message.includes("not found")) {
                return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_REVOKE_FAILED" });
        }
    });

    // GET /connections/:connectionId/health — connection health check
    router.get("/:connectionId/health", async (req, res) => {
        try {
            const manager = await getManager(req);
            const connection = manager.get(req.params.connectionId);
            if (!connection) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND" });
            return res.json({
                success: true,
                payload: {
                    connectionId: req.params.connectionId,
                    accountId: connection.accountId,
                    pluginId: connection.pluginId,
                    health: connection.health,
                    status: connection.status,
                    updatedAt: connection.updatedAt
                }
            });
        } catch (err) {
            const message = String(err.message || "");
            if (message.includes("ACCOUNT_ID_REQUIRED")) {
                return res.status(400).json({ success: false, error: "ACCOUNT_ID_REQUIRED" });
            }
            return res.status(500).json({ success: false, error: "CONNECTION_HEALTH_FAILED" });
        }
    });

    return router;
}

module.exports = { createConnectionRouter };
