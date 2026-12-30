"use strict";

const { PluginInstallationRepository } = require("../src/plugin/PluginInstallationRepository");

function createPool(results = []) {
    const calls = [];
    const queue = Array.isArray(results) ? [...results] : [results];
    return {
        calls,
        query: jest.fn(async (sql, params) => {
            calls.push({ sql, params });
            return queue.shift() || { rows: [], rowCount: 0 };
        })
    };
}

describe("PluginInstallationRepository", () => {
    test("persists an installation against the authenticated user and plugin version", async () => {
        const pool = createPool({ rows: [{
            user_id: "user-a", plugin_id: "twelvedata", plugin_version: "1.2.3",
            status: "installed", installed_at: "now", updated_at: "now"
        }] });
        const repository = new PluginInstallationRepository({ pool });

        await expect(repository.install("user-a", { id: "twelvedata", version: "1.2.3" }))
            .resolves.toMatchObject({ userId: "user-a", pluginId: "twelvedata", pluginVersion: "1.2.3", status: "installed" });

        expect(pool.query).toHaveBeenCalledWith(
            expect.stringContaining("ON CONFLICT (user_id, plugin_id) DO UPDATE"),
            ["user-a", "twelvedata", "1.2.3"]
        );
    });

    test("checks installation through the owning trading account", async () => {
        const pool = createPool({ rows: [{ exists: 1 }] });
        const repository = new PluginInstallationRepository({ pool });

        await expect(repository.isInstalledForAccount("account-a", "twelvedata")).resolves.toBe(true);
        expect(pool.query).toHaveBeenCalledWith(
            expect.stringContaining("JOIN user_plugin_installations i ON i.user_id = a.user_id"),
            ["account-a", "twelvedata"]
        );
    });

    test("does not report another user's installation as installed", async () => {
        const pool = createPool({ rows: [] });
        const repository = new PluginInstallationRepository({ pool });

        await expect(repository.isInstalled("user-b", "twelvedata")).resolves.toBe(false);
        expect(pool.query).toHaveBeenCalledWith(
            expect.stringContaining("WHERE user_id = $1 AND plugin_id = $2 AND status = 'installed'"),
            ["user-b", "twelvedata"]
        );
    });

    test("uninstalls only the authenticated user's installation", async () => {
        const pool = createPool({ rows: [{
            user_id: "user-a", plugin_id: "metaapi", plugin_version: "2.0.0",
            status: "uninstalled", installed_at: "then", updated_at: "now"
        }] });
        const repository = new PluginInstallationRepository({ pool });

        await expect(repository.uninstall("user-a", "metaapi")).resolves.toMatchObject({ status: "uninstalled" });
        expect(pool.query).toHaveBeenCalledWith(
            expect.stringContaining("WHERE i.user_id = $1 AND i.plugin_id = $2 AND i.status = 'installed'"),
            ["user-a", "metaapi"]
        );
    });

    test("blocks uninstall while the user's connector has active pinned runtimes", async () => {
        const pool = createPool([
            { rows: [] },
            { rows: [{
                user_id: "user-a", plugin_id: "twelvedata", plugin_version: "1.2.3",
                status: "installed", installed_at: "then", updated_at: "then"
            }] },
            { rows: [{ runtime_id: "user-a::Momentum::ACCOUNT::paper-a" }] }
        ]);
        const repository = new PluginInstallationRepository({ pool });

        await expect(repository.uninstall("user-a", "twelvedata")).resolves.toMatchObject({
            blocked: true,
            runtimeIds: ["user-a::Momentum::ACCOUNT::paper-a"]
        });
        expect(pool.query).toHaveBeenCalledTimes(3);
    });

    test("rejects invalid plugin IDs and missing versions", async () => {
        const pool = createPool();
        const repository = new PluginInstallationRepository({ pool });
        await expect(repository.install("user-a", { id: "../bad", version: "1" })).rejects.toThrow("PLUGIN_ID_INVALID");
        await expect(repository.install("user-a", { id: "valid", version: "" })).rejects.toThrow("PLUGIN_VERSION_INVALID");
        expect(pool.query).not.toHaveBeenCalled();
    });
});
