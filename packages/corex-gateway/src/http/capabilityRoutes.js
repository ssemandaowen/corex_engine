"use strict";

const express = require("express");

function createCapabilityRouter({ capabilityRegistry, installationRepository } = {}) {
    if (!capabilityRegistry || typeof capabilityRegistry.discover !== "function" ||
        typeof capabilityRegistry.describe !== "function" || typeof capabilityRegistry.getCapability !== "function") {
        throw new TypeError("capabilityRegistry is required");
    }
    if (!installationRepository || typeof installationRepository.listInstalled !== "function" ||
        typeof installationRepository.isInstalled !== "function") {
        throw new TypeError("installationRepository is required");
    }

    const router = express.Router();
    const supportedAxes = new Set(["data", "execution"]);
    const supportedStatuses = new Set(["available", "installed"]);

    function requireUser(req, res) {
        const userId = String(req.user?.sub || "").trim();
        if (!userId) {
            res.status(401).json({ success: false, error: "UNAUTHORIZED" });
            return null;
        }
        return userId;
    }

    router.get("/", async (req, res) => {
        const userId = requireUser(req, res);
        if (!userId) return;
        const axis = req.query.axis ? String(req.query.axis).trim().toLowerCase() : undefined;
        const status = req.query.status ? String(req.query.status).trim().toLowerCase() : undefined;
        const capability = req.query.capability ? String(req.query.capability).trim() : undefined;
        const pluginId = req.query.pluginId ? String(req.query.pluginId).trim() : undefined;

        if (axis && !supportedAxes.has(axis)) return res.status(400).json({ success: false, error: "INVALID_AXIS" });
        if (status && !supportedStatuses.has(status)) return res.status(400).json({ success: false, error: "INVALID_PLUGIN_STATUS" });
        if (req.query.capability !== undefined && !capability) return res.status(400).json({ success: false, error: "CAPABILITY_REQUIRED" });
        if (req.query.pluginId !== undefined && !pluginId) return res.status(400).json({ success: false, error: "PLUGIN_ID_REQUIRED" });

        try {
            const installedRows = await installationRepository.listInstalled(userId);
            const installedIds = new Set(installedRows.map((item) => item.pluginId));
            const items = capabilityRegistry.discover({ axis, capability, pluginId })
                .map((plugin) => ({
                    ...plugin,
                    status: installedIds.has(plugin.pluginId) ? "installed" : "available"
                }))
                .filter((plugin) => !status || plugin.status === status);
            return res.json({ success: true, payload: { items, count: items.length } });
        } catch {
            return res.status(500).json({ success: false, error: "CAPABILITY_DISCOVERY_FAILED" });
        }
    });

    router.get("/:pluginId/:capability", async (req, res) => {
        const userId = requireUser(req, res);
        if (!userId) return;
        try {
            const plugin = capabilityRegistry.describe(req.params.pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "INTEGRATION_NOT_FOUND" });
            const capability = capabilityRegistry.getCapability(req.params.pluginId, req.params.capability);
            if (!capability) return res.status(404).json({ success: false, error: "CAPABILITY_UNAVAILABLE" });
            const installed = await installationRepository.isInstalled(userId, plugin.pluginId);
            return res.json({ success: true, payload: { ...capability, status: installed ? "installed" : "available" } });
        } catch {
            return res.status(500).json({ success: false, error: "CAPABILITY_LOOKUP_FAILED" });
        }
    });

    router.get("/:pluginId", async (req, res) => {
        const userId = requireUser(req, res);
        if (!userId) return;
        try {
            const plugin = capabilityRegistry.describe(req.params.pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "INTEGRATION_NOT_FOUND" });
            const installed = await installationRepository.isInstalled(userId, plugin.pluginId);
            return res.json({ success: true, payload: { ...plugin, status: installed ? "installed" : "available" } });
        } catch {
            return res.status(500).json({ success: false, error: "CAPABILITY_LOOKUP_FAILED" });
        }
    });

    return router;
}

module.exports = { createCapabilityRouter };
