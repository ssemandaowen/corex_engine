-- Durable provider connection revisions and runtime pins.
-- This migration is intentionally additive. It does not rewrite current credentials.
-- Rows whose credentials are not already encrypted are omitted from history;
-- re-save them after COREX_SECRETS_KEY is configured to create a safe revision.

CREATE TABLE IF NOT EXISTS connection_settings_versions (
    connection_id TEXT NOT NULL
        REFERENCES connections(connection_id) ON DELETE RESTRICT,
    settings_version BIGINT NOT NULL CHECK (settings_version > 0),
    config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    credentials JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (connection_id, settings_version),
    CHECK (jsonb_typeof(credentials) = 'object')
);

COMMENT ON TABLE connection_settings_versions IS
    'Immutable snapshots of account-owned connector settings. Only revisions with complete encrypted credentials are stored.';
COMMENT ON COLUMN connection_settings_versions.credentials IS
    'AES-256-GCM encrypted credential JSON only. Plaintext credentials are never copied into revision history.';

-- Preserve an existing revision only when every stored secret is already
-- encrypted. Empty credential objects are safe. Plaintext legacy secrets are
-- deliberately omitted; a later encrypted save creates a new complete revision.
INSERT INTO connection_settings_versions (
    connection_id, settings_version, config_json, credentials
)
SELECT
    c.connection_id,
    c.settings_version,
    COALESCE(c.config_json, '{}'::jsonb),
    COALESCE(c.credentials, '{}'::jsonb)
FROM connections c
WHERE jsonb_typeof(COALESCE(c.credentials, '{}'::jsonb)) = 'object'
  AND NOT EXISTS (
      SELECT 1
      FROM jsonb_each(
          CASE
              WHEN jsonb_typeof(COALESCE(c.credentials, '{}'::jsonb)) = 'object'
              THEN COALESCE(c.credentials, '{}'::jsonb)
              ELSE '{}'::jsonb
          END
      ) AS secret(key, value)
      WHERE jsonb_typeof(secret.value) <> 'string'
         OR (secret.value #>> '{}') NOT LIKE 'enc:v1:%'
  )
ON CONFLICT (connection_id, settings_version) DO NOTHING;

CREATE OR REPLACE FUNCTION corex_guard_connection_settings_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF EXISTS (
            SELECT 1
            FROM jsonb_each(
                CASE
                    WHEN jsonb_typeof(NEW.credentials) = 'object' THEN NEW.credentials
                    ELSE '{}'::jsonb
                END
            ) AS secret(key, value)
            WHERE jsonb_typeof(secret.value) <> 'string'
               OR (secret.value #>> '{}') NOT LIKE 'enc:v1:%'
        ) THEN
            RAISE EXCEPTION 'CONNECTION_SETTINGS_VERSION_CREDENTIALS_MUST_BE_ENCRYPTED';
        END IF;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'CONNECTION_SETTINGS_VERSION_IMMUTABLE';
END;
$$;

CREATE TRIGGER connection_settings_versions_immutable
BEFORE INSERT OR UPDATE OR DELETE ON connection_settings_versions
FOR EACH ROW EXECUTE FUNCTION corex_guard_connection_settings_version_mutation();

ALTER TABLE connections
    ADD CONSTRAINT connections_connection_account_unique
    UNIQUE (connection_id, account_id);

ALTER TABLE strategy_runtimes
    ADD COLUMN IF NOT EXISTS data_connection_id TEXT,
    ADD COLUMN IF NOT EXISTS data_connection_settings_version BIGINT,
    ADD COLUMN IF NOT EXISTS data_connection_mode TEXT NOT NULL DEFAULT 'UNRESOLVED';

-- Existing rows predate durable provider identity. Default them to UNRESOLVED;
-- in particular, active rows must not be assumed to use the legacy global
-- provider. A deliberate new start records LEGACY or PINNED explicitly.
ALTER TABLE strategy_runtimes
    ADD CONSTRAINT strategy_runtimes_data_connection_pin_check
    CHECK (
        (data_connection_mode = 'UNRESOLVED'
         AND data_connection_id IS NULL
         AND data_connection_settings_version IS NULL)
        OR
        (data_connection_mode = 'LEGACY'
         AND data_connection_id IS NULL
         AND data_connection_settings_version IS NULL)
        OR
        (data_connection_mode = 'PINNED'
         AND data_connection_id IS NOT NULL
         AND data_connection_settings_version IS NOT NULL
         AND data_connection_settings_version > 0
         AND account_id IS NOT NULL)
    );

ALTER TABLE strategy_runtimes
    ADD CONSTRAINT strategy_runtimes_data_connection_account_fk
    FOREIGN KEY (data_connection_id, account_id)
    REFERENCES connections (connection_id, account_id)
    ON DELETE RESTRICT;

ALTER TABLE strategy_runtimes
    ADD CONSTRAINT strategy_runtimes_data_connection_version_fk
    FOREIGN KEY (data_connection_id, data_connection_settings_version)
    REFERENCES connection_settings_versions (connection_id, settings_version)
    ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_strategy_runtimes_data_connection
    ON strategy_runtimes(data_connection_id, data_connection_settings_version)
    WHERE data_connection_id IS NOT NULL;
