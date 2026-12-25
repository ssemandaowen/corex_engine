-- Allow multiple independent connector instances of the same provider per trading account.
-- Existing rows and connection IDs are preserved. Application writes must address
-- an existing connection by connection_id; omitting it creates a new connection.

BEGIN;

DO $$
DECLARE
    constraint_record RECORD;
BEGIN
    FOR constraint_record IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = current_schema()
          AND t.relname = 'connections'
          AND c.contype = 'u'
          AND (
              SELECT array_agg(a.attname ORDER BY a.attname)
              FROM unnest(c.conkey) AS key(attnum)
              JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = key.attnum
          ) = ARRAY['account_id', 'connector_type']::name[]
    LOOP
        EXECUTE format('ALTER TABLE connections DROP CONSTRAINT %I', constraint_record.conname);
    END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_connections_account_status_created
    ON connections(account_id, status, created_at);

COMMIT;
