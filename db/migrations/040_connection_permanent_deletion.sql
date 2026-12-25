-- Permanently remove a provider connection and encrypted credential history.
-- Historical runtime pin identity is retained without secrets in an audit table.
-- Runtime rows must be stopped before their pins can be detached.

BEGIN;

CREATE TABLE IF NOT EXISTS connection_deletion_runtime_audit (
    audit_id BIGSERIAL PRIMARY KEY,
    connection_id TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES trading_accounts(account_id) ON DELETE RESTRICT,
    connector_type TEXT NOT NULL,
    runtime_id VARCHAR(255) NOT NULL,
    settings_version BIGINT,
    runtime_state VARCHAR(20) NOT NULL,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deletion_reason TEXT NOT NULL DEFAULT 'USER_REQUEST',
    UNIQUE (connection_id, runtime_id)
);

CREATE INDEX IF NOT EXISTS idx_connection_deletion_runtime_audit_account
    ON connection_deletion_runtime_audit(account_id, deleted_at DESC);

COMMENT ON TABLE connection_deletion_runtime_audit IS
    'Non-secret audit of runtime connection pins detached during permanent connection deletion.';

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

    IF TG_OP = 'DELETE'
       AND current_setting('corex.allow_connection_settings_version_delete', true) = 'on' THEN
        RETURN OLD;
    END IF;

    RAISE EXCEPTION 'CONNECTION_SETTINGS_VERSION_IMMUTABLE';
END;
$$;

COMMIT;
