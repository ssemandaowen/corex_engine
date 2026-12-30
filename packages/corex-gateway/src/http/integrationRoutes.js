"use strict";

const express = require("express");

function createIntegrationRouter({ pluginManager, capabilityRegistry, installationRepository } = {}) {
    if (!pluginManager || typeof pluginManager.discover !== "function" || typeof pluginManager.getPlugin !== "function") {
        throw new TypeError("pluginManager is required");
    }
    if (!capabilityRegistry || typeof capabilityRegistry.describe !== "function") {
        throw new TypeError("capabilityRegistry is required");
    }
    if (!installationRepository || typeof installationRepository.listInstalled !== "function" ||
        typeof installationRepository.isInstalled !== "function") {
        throw new TypeError("installationRepository is required");
    }

    const router = express.Router();
    const supportedAxes = new Set(["data", "execution"]);

    function requireUser(req, res) {
        const userId = String(req.user?.sub || "").trim();
        if (!userId) {
            res.status(401).json({ success: false, error: "UNAUTHORIZED" });
            return null;
        }
        return userId;
    }

    function publicPlugin(plugin, installed) {
        const descriptor = capabilityRegistry.describe(plugin.id);
        return {
            id: plugin.id,
            name: plugin.name || plugin.id,
            axis: plugin.axis,
            version: plugin.version,
            status: installed ? "installed" : "available",
            verified: plugin.verified === true,
            capabilities: descriptor?.capabilities || []
        };
    }

    router.get("/", async (req, res) => {
        const userId = requireUser(req, res);
        if (!userId) return;
        const axis = req.query.axis ? String(req.query.axis).trim().toLowerCase() : null;
        if (axis && !supportedAxes.has(axis)) {
            return res.status(400).json({ success: false, error: "INVALID_AXIS" });
        }
        try {
            const installedRows = await installationRepository.listInstalled(userId);
            const installedIds = new Set(installedRows.map((item) => item.pluginId));
            const items = pluginManager.discover()
                .filter((plugin) => !axis || plugin.axis === axis)
                .map((plugin) => publicPlugin(plugin, installedIds.has(plugin.id)));
            return res.json({ success: true, payload: { items, count: items.length } });
        } catch {
            return res.status(500).json({ success: false, error: "INTEGRATION_DISCOVERY_FAILED" });
        }
    });

    router.get("/:pluginId", async (req, res) => {
        const userId = requireUser(req, res);
        if (!userId) return;
        try {
            const plugin = pluginManager.getPlugin(req.params.pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "INTEGRATION_NOT_FOUND" });
            const installed = await installationRepository.isInstalled(userId, plugin.id);
            return res.json({ success: true, payload: publicPlugin(plugin, installed) });
        } catch {
            return res.status(500).json({ success: false, error: "INTEGRATION_LOOKUP_FAILED" });
        }
    });

    return router;
}

module.exports = { createIntegrationRouter };
