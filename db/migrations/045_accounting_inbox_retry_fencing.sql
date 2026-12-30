-- ACCOUNTING-A5: bound failed execution retries and preserve account ordering.
BEGIN;

ALTER TABLE accounting_execution_inbox
    DROP CONSTRAINT IF EXISTS accounting_execution_inbox_status_check;

ALTER TABLE accounting_execution_inbox
    ADD CONSTRAINT accounting_execution_inbox_status_check
    CHECK (status IN ('PENDING', 'PROCESSING', 'POSTED', 'FAILED', 'BLOCKED'));

CREATE INDEX IF NOT EXISTS idx_accounting_execution_inbox_account_order
    ON accounting_execution_inbox(trading_account_id, mode, received_at, inbox_id)
    WHERE status <> 'POSTED';

COMMIT;
