-- Persist user-owned, non-secret provider settings with the account connection.
-- Credentials remain isolated in the encrypted credentials JSONB column.
-- Additive only; this migration is intentionally not applied by this task.

BEGIN;

ALTER TABLE connections
    ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS settings_version BIGINT NOT NULL DEFAULT 1;

ALTER TABLE connections
    ADD CONSTRAINT connections_settings_version_positive
    CHECK (settings_version > 0);

COMMENT ON COLUMN connections.config_json IS
    'Validated non-secret, account-owned provider configuration. Never store credentials here.';
COMMENT ON COLUMN connections.settings_version IS
    'Monotonically increasing version of the saved non-secret provider configuration.';

COMMIT;
