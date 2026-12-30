"use strict";

const express = require("express");

function createPluginRouter({ pluginManager, capabilityRegistry, installationRepository } = {}) {
    if (!pluginManager || typeof pluginManager.discover !== "function" ||
        typeof pluginManager.getPlugin !== "function") {
        throw new TypeError("pluginManager is required");
    }
    if (!installationRepository || typeof installationRepository.listInstalled !== "function" ||
        typeof installationRepository.install !== "function" || typeof installationRepository.uninstall !== "function") {
        throw new TypeError("installationRepository is required");
    }

    const router = express.Router();

    function userId(req, res) {
        const id = String(req.user?.sub || "").trim();
        if (!id) {
            res.status(401).json({ success: false, error: "UNAUTHORIZED" });
            return null;
        }
        return id;
    }

    router.get("/", async (req, res) => {
        const owner = userId(req, res);
        if (!owner) return;
        try {
            const installed = await installationRepository.listInstalled(owner);
            const installedById = new Map(installed.map((item) => [item.pluginId, item]));
            const items = pluginManager.discover().map((plugin) => ({
                ...plugin,
                status: installedById.has(plugin.id) ? "installed" : "available",
                installation: installedById.get(plugin.id) || null
            }));
            return res.json({ success: true, payload: { items, count: items.length } });
        } catch {
            return res.status(500).json({ success: false, error: "PLUGIN_LIST_FAILED" });
        }
    });

    router.get("/:pluginId", async (req, res) => {
        const owner = userId(req, res);
        if (!owner) return;
        try {
            const plugin = pluginManager.getPlugin(req.params.pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "PLUGIN_NOT_FOUND" });
            const installation = await installationRepository.getInstallation(owner, plugin.id);
            return res.json({ success: true, payload: {
                ...plugin,
                status: installation ? "installed" : "available",
                installation
            } });
        } catch {
            return res.status(500).json({ success: false, error: "PLUGIN_LOOKUP_FAILED" });
        }
    });

    router.post("/", async (req, res) => {
        const owner = userId(req, res);
        if (!owner) return;
        const pluginId = String(req.body?.pluginId || "").trim();
        if (!pluginId) return res.status(400).json({ success: false, error: "PLUGIN_ID_REQUIRED" });
        try {
            const plugin = pluginManager.getPlugin(pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "PLUGIN_NOT_REGISTERED" });
            const installation = await installationRepository.install(owner, plugin);
            return res.status(201).json({ success: true, payload: {
                ...plugin,
                status: "installed",
                installation
            } });
        } catch (err) {
            if (err.message === "PLUGIN_ID_INVALID" || err.message === "PLUGIN_VERSION_INVALID") {
                return res.status(400).json({ success: false, error: err.message });
            }
            return res.status(500).json({ success: false, error: "PLUGIN_INSTALL_FAILED" });
        }
    });

    router.delete("/:pluginId", async (req, res) => {
        const owner = userId(req, res);
        if (!owner) return;
        try {
            const plugin = pluginManager.getPlugin(req.params.pluginId);
            if (!plugin) return res.status(404).json({ success: false, error: "PLUGIN_NOT_REGISTERED" });
            const installation = await installationRepository.uninstall(owner, plugin.id);
            if (!installation) return res.status(404).json({ success: false, error: "PLUGIN_NOT_INSTALLED" });
            if (installation.blocked) {
                return res.status(409).json({
                    success: false,
                    error: "PLUGIN_HAS_ACTIVE_RUNTIMES",
                    runtimeIds: installation.runtimeIds || []
                });
            }
            return res.json({ success: true, payload: { uninstalled: true, installation } });
        } catch (err) {
            if (err.message === "PLUGIN_ID_INVALID") return res.status(400).json({ success: false, error: err.message });
            return res.status(500).json({ success: false, error: "PLUGIN_UNINSTALL_FAILED" });
        }
    });

    return router;
}

module.exports = { createPluginRouter };
