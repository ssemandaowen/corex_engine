"use strict";

class PluginInstallationRepository {
    constructor({ pool } = {}) {
        if (!pool || typeof pool.query !== "function") {
            throw new TypeError("pool is required");
        }
        this.pool = pool;
    }

    async listInstalled(userId) {
        const owner = String(userId || "").trim();
        if (!owner) throw new Error("USER_ID_REQUIRED");
        const { rows } = await this.pool.query(
            `SELECT user_id, plugin_id, plugin_version, status, installed_at, updated_at
             FROM user_plugin_installations
             WHERE user_id = $1 AND status = 'installed'
             ORDER BY plugin_id ASC`,
            [owner]
        );
        return (rows || []).map(mapRow);
    }

    async getInstallation(userId, pluginId) {
        const owner = String(userId || "").trim();
        const id = normalizePluginId(pluginId);
        if (!owner) throw new Error("USER_ID_REQUIRED");
        const { rows } = await this.pool.query(
            `SELECT user_id, plugin_id, plugin_version, status, installed_at, updated_at
             FROM user_plugin_installations
             WHERE user_id = $1 AND plugin_id = $2 AND status = 'installed'
             LIMIT 1`,
            [owner, id]
        );
        return mapRow(rows?.[0]);
    }

    async isInstalled(userId, pluginId) {
        return Boolean(await this.getInstallation(userId, pluginId));
    }

    async isInstalledForAccount(accountId, pluginId) {
        const account = String(accountId || "").trim();
        const id = normalizePluginId(pluginId);
        if (!account) throw new Error("ACCOUNT_ID_REQUIRED");
        const { rows } = await this.pool.query(
            `SELECT 1
             FROM trading_accounts a
             JOIN user_plugin_installations i ON i.user_id = a.user_id
             WHERE a.account_id = $1 AND i.plugin_id = $2 AND i.status = 'installed'
             LIMIT 1`,
            [account, id]
        );
        return Boolean(rows?.length);
    }

    async install(userId, descriptor) {
        const owner = String(userId || "").trim();
        if (!owner) throw new Error("USER_ID_REQUIRED");
        const id = normalizePluginId(descriptor?.id);
        const version = String(descriptor?.version || "").trim();
        if (!version || version.length > 80) throw new Error("PLUGIN_VERSION_INVALID");
        const { rows } = await this.pool.query(
            `INSERT INTO user_plugin_installations
                (user_id, plugin_id, plugin_version, status, installed_at, updated_at)
             VALUES ($1, $2, $3, 'installed', NOW(), NOW())
             ON CONFLICT (user_id, plugin_id) DO UPDATE
             SET plugin_version = EXCLUDED.plugin_version,
                 status = 'installed',
                 installed_at = CASE
                     WHEN user_plugin_installations.status = 'installed'
                     THEN user_plugin_installations.installed_at
                     ELSE NOW()
                 END,
                 updated_at = NOW()
             RETURNING user_id, plugin_id, plugin_version, status, installed_at, updated_at`,
            [owner, id, version]
        );
        return mapRow(rows?.[0]);
    }

    async uninstall(userId, pluginId) {
        const owner = String(userId || "").trim();
        const id = normalizePluginId(pluginId);
        if (!owner) throw new Error("USER_ID_REQUIRED");
        const { rows } = await this.pool.query(
            `UPDATE user_plugin_installations i
             SET status = 'uninstalled', updated_at = NOW()
             WHERE i.user_id = $1 AND i.plugin_id = $2 AND i.status = 'installed'
               AND NOT EXISTS (
                   SELECT 1
                   FROM trading_accounts a
                   JOIN connections c ON c.account_id = a.account_id
                   JOIN strategy_runtimes r
                     ON r.account_id = a.account_id
                    AND r.data_connection_id = c.connection_id
                   WHERE a.user_id = i.user_id
                     AND c.connector_type = i.plugin_id
                     AND UPPER(COALESCE(r.actual_state, '')) NOT IN ('STOPPED', 'DISABLED', 'FAILED', 'ERROR')
               )
             RETURNING i.user_id, i.plugin_id, i.plugin_version, i.status, i.installed_at, i.updated_at`,
            [owner, id]
        );
        if (rows?.[0]) return mapRow(rows[0]);

        const installation = await this.getInstallation(owner, id);
        if (!installation) return null;
        const active = await this.pool.query(
            `SELECT r.runtime_id
             FROM trading_accounts a
             JOIN connections c ON c.account_id = a.account_id
             JOIN strategy_runtimes r
               ON r.account_id = a.account_id
              AND r.data_connection_id = c.connection_id
             WHERE a.user_id = $1
               AND c.connector_type = $2
               AND UPPER(COALESCE(r.actual_state, '')) NOT IN ('STOPPED', 'DISABLED', 'FAILED', 'ERROR')
             ORDER BY r.runtime_id`,
            [owner, id]
        );
        return { ...installation, blocked: true, runtimeIds: (active.rows || []).map((row) => row.runtime_id) };
    }
}

function normalizePluginId(value) {
    const id = String(value || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(id)) throw new Error("PLUGIN_ID_INVALID");
    return id;
}

function mapRow(row) {
    if (!row) return null;
    return {
        userId: row.user_id,
        pluginId: row.plugin_id,
        pluginVersion: row.plugin_version,
        status: row.status,
        installedAt: row.installed_at,
        updatedAt: row.updated_at
    };
}

module.exports = { PluginInstallationRepository, normalizePluginId };
