-- ACCOUNTING-A4: durable execution-event inbox for LIVE/PAPER ingestion.
-- The inbox preserves upstream evidence independently from journal posting so
-- transient database/metadata failures can be retried without losing fills.
BEGIN;

-- One account has exactly one authoritative book per execution mode.
CREATE UNIQUE INDEX IF NOT EXISTS ledger_books_account_mode_uq
    ON ledger_books(trading_account_id, mode)
    WHERE trading_account_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS accounting_execution_inbox (
    inbox_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    trading_account_id TEXT NOT NULL REFERENCES trading_accounts(account_id) ON DELETE RESTRICT,
    mode TEXT NOT NULL CHECK (mode IN ('LIVE', 'PAPER')),
    source_system TEXT NOT NULL CHECK (source_system IN ('BROKER', 'PAPER')),
    source_event_id TEXT NOT NULL,
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    payload_hash CHAR(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'PROCESSING', 'POSTED', 'FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lease_expires_at TIMESTAMPTZ,
    posted_journal_id TEXT REFERENCES accounting_journals(journal_id) ON DELETE RESTRICT,
    last_error_code TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    CONSTRAINT accounting_execution_inbox_source_uq
        UNIQUE (trading_account_id, mode, source_system, source_event_id),
    CONSTRAINT accounting_execution_inbox_mode_source_ck
        CHECK ((mode = 'PAPER' AND source_system = 'PAPER') OR (mode = 'LIVE' AND source_system = 'BROKER')),
    CONSTRAINT accounting_execution_inbox_posted_journal_ck
        CHECK ((status = 'POSTED') = (posted_journal_id IS NOT NULL))
);

CREATE OR REPLACE FUNCTION corex_validate_accounting_execution_inbox_owner()
RETURNS TRIGGER AS $$
DECLARE
    account_user_id TEXT;
BEGIN
    SELECT user_id INTO account_user_id
      FROM trading_accounts
     WHERE account_id = NEW.trading_account_id
     FOR SHARE;
    IF account_user_id IS NULL OR account_user_id IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'ACCOUNTING_EXECUTION_ACCOUNT_OWNER_MISMATCH'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER accounting_execution_inbox_owner_guard
    BEFORE INSERT OR UPDATE OF user_id, trading_account_id
    ON accounting_execution_inbox
    FOR EACH ROW EXECUTE FUNCTION corex_validate_accounting_execution_inbox_owner();

CREATE OR REPLACE FUNCTION corex_guard_accounting_execution_inbox_evidence()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.inbox_id IS DISTINCT FROM OLD.inbox_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.trading_account_id IS DISTINCT FROM OLD.trading_account_id
       OR NEW.mode IS DISTINCT FROM OLD.mode
       OR NEW.source_system IS DISTINCT FROM OLD.source_system
       OR NEW.source_event_id IS DISTINCT FROM OLD.source_event_id
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash THEN
        RAISE EXCEPTION 'ACCOUNTING_EXECUTION_INBOX_EVIDENCE_IMMUTABLE'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER accounting_execution_inbox_evidence_immutable
    BEFORE UPDATE ON accounting_execution_inbox
    FOR EACH ROW EXECUTE FUNCTION corex_guard_accounting_execution_inbox_evidence();

CREATE INDEX IF NOT EXISTS idx_accounting_execution_inbox_pending
    ON accounting_execution_inbox(available_at, received_at)
    WHERE status IN ('PENDING', 'FAILED');

CREATE INDEX IF NOT EXISTS idx_accounting_execution_inbox_expired
    ON accounting_execution_inbox(lease_expires_at)
    WHERE status = 'PROCESSING';

COMMIT;
