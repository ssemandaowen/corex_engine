BEGIN;

ALTER TABLE strategy_runtimes
    ADD COLUMN IF NOT EXISTS execution_connection_id TEXT,
    ADD COLUMN IF NOT EXISTS execution_settings_version BIGINT,
    ADD COLUMN IF NOT EXISTS risk_settings_snapshot JSONB;

DO $migration$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'strategy_runtimes'::regclass
          AND conname = 'strategy_runtimes_execution_connection_account_fk'
    ) THEN
        ALTER TABLE strategy_runtimes
            ADD CONSTRAINT strategy_runtimes_execution_connection_account_fk
            FOREIGN KEY (execution_connection_id, account_id)
            REFERENCES connections(connection_id, account_id)
            ON DELETE RESTRICT NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'strategy_runtimes'::regclass
          AND conname = 'strategy_runtimes_execution_connection_version_fk'
    ) THEN
        ALTER TABLE strategy_runtimes
            ADD CONSTRAINT strategy_runtimes_execution_connection_version_fk
            FOREIGN KEY (execution_connection_id, execution_settings_version)
            REFERENCES connection_settings_versions(connection_id, settings_version)
            ON DELETE RESTRICT NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'strategy_runtimes'::regclass
          AND conname = 'strategy_runtimes_execution_connection_pin_check'
    ) THEN
        ALTER TABLE strategy_runtimes
            ADD CONSTRAINT strategy_runtimes_execution_connection_pin_check
            CHECK (
                (execution_connection_id IS NULL AND execution_settings_version IS NULL)
                OR (
                    execution_connection_id IS NOT NULL
                    AND execution_settings_version IS NOT NULL
                    AND execution_settings_version > 0
                    AND account_id IS NOT NULL
                )
            ) NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'strategy_runtimes'::regclass
          AND conname = 'strategy_runtimes_risk_snapshot_object_check'
    ) THEN
        ALTER TABLE strategy_runtimes
            ADD CONSTRAINT strategy_runtimes_risk_snapshot_object_check
            CHECK (risk_settings_snapshot IS NULL OR jsonb_typeof(risk_settings_snapshot) = 'object')
            NOT VALID;
    END IF;
END
$migration$;

ALTER TABLE strategy_runtimes
    VALIDATE CONSTRAINT strategy_runtimes_execution_connection_account_fk;
ALTER TABLE strategy_runtimes
    VALIDATE CONSTRAINT strategy_runtimes_execution_connection_version_fk;
ALTER TABLE strategy_runtimes
    VALIDATE CONSTRAINT strategy_runtimes_execution_connection_pin_check;
ALTER TABLE strategy_runtimes
    VALIDATE CONSTRAINT strategy_runtimes_risk_snapshot_object_check;

CREATE INDEX IF NOT EXISTS idx_strategy_runtimes_execution_connection
    ON strategy_runtimes (execution_connection_id, execution_settings_version)
    WHERE execution_connection_id IS NOT NULL;

COMMENT ON COLUMN strategy_runtimes.risk_settings_snapshot IS
    'Immutable risk settings snapshot applied to this runtime at start.';

COMMIT;
