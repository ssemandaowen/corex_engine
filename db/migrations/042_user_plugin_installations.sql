-- Durable user-owned plugin installations. Provider descriptors remain a server-side catalogue;
-- this table records which authenticated users have installed each connector/plugin.

BEGIN;

CREATE TABLE IF NOT EXISTS user_plugin_installations (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL CHECK (plugin_id ~ '^[a-z0-9][a-z0-9._-]{1,79}$'),
    plugin_version TEXT NOT NULL CHECK (length(plugin_version) BETWEEN 1 AND 80),
    status TEXT NOT NULL DEFAULT 'installed'
        CHECK (status IN ('installed', 'uninstalled')),
    installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, plugin_id)
);

-- Existing account-owned connections are evidence that the owner already had
-- this connector configured before installation tracking existed. Preserve
-- those working setups as legacy-installed rather than breaking them at cutover.
INSERT INTO user_plugin_installations (user_id, plugin_id, plugin_version, status)
SELECT DISTINCT
    a.user_id,
    LOWER(c.connector_type),
    'legacy',
    'installed'
FROM trading_accounts a
JOIN connections c ON c.account_id = a.account_id
WHERE a.user_id IS NOT NULL
  AND LOWER(c.connector_type) ~ '^[a-z0-9][a-z0-9._-]{1,79}$'
ON CONFLICT (user_id, plugin_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_user_plugin_installations_status
    ON user_plugin_installations(user_id, status, plugin_id);

COMMENT ON TABLE user_plugin_installations IS
    'Durable user-owned plugin installation state. Provider descriptors are discovered from trusted server-side registries.';

COMMIT;
