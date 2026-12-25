BEGIN;

-- Durable lot/position linkage on immutable journal lines. Existing posted
-- journals are preserved; the new fields are NULL for historical rows.
ALTER TABLE accounting_journal_lines
    ADD COLUMN IF NOT EXISTS lot_id TEXT,
    ADD COLUMN IF NOT EXISTS instrument_id TEXT,
    ADD COLUMN IF NOT EXISTS position_id TEXT,
    ADD COLUMN IF NOT EXISTS position_side TEXT,
    ADD COLUMN IF NOT EXISTS quote_currency CHAR(3);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint
         WHERE conname = 'accounting_journal_lines_position_side_check'
           AND conrelid = 'accounting_journal_lines'::regclass
    ) THEN
        ALTER TABLE accounting_journal_lines
            ADD CONSTRAINT accounting_journal_lines_position_side_check
            CHECK (position_side IS NULL OR position_side IN ('LONG', 'SHORT')) NOT VALID;
    END IF;
END $$;

ALTER TABLE accounting_journal_lines
    VALIDATE CONSTRAINT accounting_journal_lines_position_side_check;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'accounting_journal_lines_quote_currency_check'
           AND conrelid = 'accounting_journal_lines'::regclass
    ) THEN
        ALTER TABLE accounting_journal_lines
            ADD CONSTRAINT accounting_journal_lines_quote_currency_check
            CHECK (quote_currency IS NULL OR quote_currency ~ '^[A-Z]{3}$') NOT VALID;
    END IF;
END $$;

ALTER TABLE accounting_journal_lines
    VALIDATE CONSTRAINT accounting_journal_lines_quote_currency_check;

CREATE INDEX IF NOT EXISTS idx_accounting_journal_lines_lot_position
    ON accounting_journal_lines (ledger_book_id, instrument_id, position_id, lot_id)
    WHERE lot_id IS NOT NULL;

-- Retry history and explicit dead-letter/replay metadata. FAILED remains the
-- persisted terminal status for compatibility with the existing status check;
-- dead_letter_at distinguishes a terminal dead-letter from a retryable failure.
ALTER TABLE accounting_execution_inbox
    ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS attempt_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dead_letter_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dead_letter_reason TEXT,
    ADD COLUMN IF NOT EXISTS replay_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS replay_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS replay_requested_by TEXT,
    ADD COLUMN IF NOT EXISTS replay_reason TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'accounting_execution_inbox_max_attempts_check'
           AND conrelid = 'accounting_execution_inbox'::regclass
    ) THEN
        ALTER TABLE accounting_execution_inbox
            ADD CONSTRAINT accounting_execution_inbox_max_attempts_check
            CHECK (max_attempts BETWEEN 1 AND 20) NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'accounting_execution_inbox_attempt_history_check'
           AND conrelid = 'accounting_execution_inbox'::regclass
    ) THEN
        ALTER TABLE accounting_execution_inbox
            ADD CONSTRAINT accounting_execution_inbox_attempt_history_check
            CHECK (jsonb_typeof(attempt_history) = 'array') NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'accounting_execution_inbox_replay_count_check'
           AND conrelid = 'accounting_execution_inbox'::regclass
    ) THEN
        ALTER TABLE accounting_execution_inbox
            ADD CONSTRAINT accounting_execution_inbox_replay_count_check
            CHECK (replay_count >= 0) NOT VALID;
    END IF;
END $$;

ALTER TABLE accounting_execution_inbox
    VALIDATE CONSTRAINT accounting_execution_inbox_max_attempts_check;
ALTER TABLE accounting_execution_inbox
    VALIDATE CONSTRAINT accounting_execution_inbox_attempt_history_check;
ALTER TABLE accounting_execution_inbox
    VALIDATE CONSTRAINT accounting_execution_inbox_replay_count_check;

CREATE INDEX IF NOT EXISTS idx_accounting_execution_inbox_ready_order
    ON accounting_execution_inbox (status, available_at, received_at, inbox_id);

-- Latest valuation observations survive process restarts. The adapter replaces
-- only the latest observation for a given book/instrument or currency pair.
CREATE TABLE IF NOT EXISTS accounting_valuation_observations (
    observation_id TEXT PRIMARY KEY,
    ledger_book_id TEXT NOT NULL REFERENCES ledger_books(ledger_book_id) ON DELETE RESTRICT,
    instrument_id TEXT NOT NULL,
    price NUMERIC(38, 18) NOT NULL CHECK (price > 0),
    quote_currency CHAR(3) NOT NULL,
    instrument_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    observed_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'FRESH' CHECK (status IN ('FRESH', 'STALE')),
    UNIQUE (ledger_book_id, instrument_id)
);

CREATE INDEX IF NOT EXISTS idx_accounting_valuation_observations_observed
    ON accounting_valuation_observations (ledger_book_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS accounting_fx_rate_observations (
    observation_id TEXT PRIMARY KEY,
    ledger_book_id TEXT NOT NULL REFERENCES ledger_books(ledger_book_id) ON DELETE RESTRICT,
    base_currency CHAR(3) NOT NULL,
    quote_currency CHAR(3) NOT NULL,
    rate NUMERIC(38, 18) NOT NULL CHECK (rate > 0),
    observed_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'FRESH' CHECK (status IN ('FRESH', 'STALE')),
    UNIQUE (ledger_book_id, base_currency, quote_currency),
    CHECK (base_currency <> quote_currency)
);

CREATE INDEX IF NOT EXISTS idx_accounting_fx_rate_observations_observed
    ON accounting_fx_rate_observations (ledger_book_id, observed_at DESC);

COMMIT;
