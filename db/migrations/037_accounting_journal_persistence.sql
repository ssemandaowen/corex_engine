-- Additive CoreX accounting persistence for ACCOUNTING-A3.
-- No legacy fills, orders, balances or ambiguous account ownership are backfilled.
-- Posting data is inserted only by the accounting PostgreSQL adapter.

BEGIN;

CREATE TABLE IF NOT EXISTS ledger_books (
    ledger_book_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    trading_account_id TEXT,
    mode TEXT NOT NULL CHECK (mode IN ('LIVE', 'PAPER', 'BACKTEST')),
    backtest_run_id TEXT,
    reporting_currency CHAR(3) NOT NULL CHECK (reporting_currency ~ '^[A-Z]{3}$'),
    functional_currency CHAR(3) NOT NULL CHECK (functional_currency ~ '^[A-Z]{3}$'),
    schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (mode IN ('LIVE', 'PAPER') AND trading_account_id IS NOT NULL AND backtest_run_id IS NULL)
        OR
        (mode = 'BACKTEST' AND trading_account_id IS NULL AND backtest_run_id IS NOT NULL)
    ),
    CONSTRAINT ledger_books_trading_account_fk
        FOREIGN KEY (trading_account_id)
        REFERENCES trading_accounts(account_id) ON DELETE RESTRICT,
    CONSTRAINT ledger_books_scope_uq
        UNIQUE (ledger_book_id, trading_account_id, mode),
    CONSTRAINT ledger_books_mode_uq
        UNIQUE (ledger_book_id, mode)
);

CREATE INDEX idx_ledger_books_owner ON ledger_books(user_id, mode);
CREATE INDEX idx_ledger_books_trading_account
    ON ledger_books(trading_account_id) WHERE trading_account_id IS NOT NULL;
CREATE UNIQUE INDEX ledger_books_backtest_run_uq
    ON ledger_books(backtest_run_id) WHERE mode = 'BACKTEST';

-- Enforce that LIVE/PAPER book ownership and mode agree with the existing
-- account identity. BACKTEST books have no trading-account relationship.
CREATE FUNCTION corex_validate_ledger_book_owner()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    account_user_id TEXT;
    account_type TEXT;
BEGIN
    IF NEW.mode = 'BACKTEST' THEN
        RETURN NEW;
    END IF;
    SELECT user_id, type INTO account_user_id, account_type
      FROM trading_accounts WHERE account_id = NEW.trading_account_id;
    IF NOT FOUND OR account_user_id <> NEW.user_id OR LOWER(account_type) <> LOWER(NEW.mode) THEN
        RAISE EXCEPTION 'ACCOUNTING_BOOK_ACCOUNT_SCOPE_INVALID'
            USING ERRCODE = '23514', CONSTRAINT = 'ledger_books_account_scope_check';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ledger_books_validate_owner
BEFORE INSERT OR UPDATE OF user_id, trading_account_id, mode ON ledger_books
FOR EACH ROW EXECUTE FUNCTION corex_validate_ledger_book_owner();

CREATE TABLE IF NOT EXISTS ledger_accounts (
    ledger_account_id TEXT PRIMARY KEY,
    ledger_book_id TEXT NOT NULL REFERENCES ledger_books(ledger_book_id) ON DELETE RESTRICT,
    account_type TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE')),
    category TEXT NOT NULL CHECK (category IN (
        'CASH', 'INVENTORY', 'CLEARING', 'RECEIVABLE', 'PAYABLE', 'FEES', 'TAX',
        'FUNDING', 'DIVIDEND', 'REALIZED_PNL', 'UNREALIZED_PNL', 'EQUITY', 'SUSPENSE'
    )),
    name TEXT NOT NULL,
    currency CHAR(3) CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
    asset_id TEXT,
    instrument_id TEXT,
    normal_side TEXT NOT NULL CHECK (normal_side IN ('DEBIT', 'CREDIT')),
    denomination_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (normal_side = CASE WHEN account_type IN ('ASSET', 'EXPENSE') THEN 'DEBIT' ELSE 'CREDIT' END),
    CHECK ((currency IS NOT NULL AND asset_id IS NULL) OR (currency IS NULL AND asset_id IS NOT NULL)),
    CHECK ((category = 'INVENTORY' AND instrument_id IS NOT NULL)
        OR (category <> 'INVENTORY' AND instrument_id IS NULL)),
    CONSTRAINT ledger_accounts_book_id_uq UNIQUE (ledger_book_id, ledger_account_id)
);
CREATE INDEX idx_ledger_accounts_book ON ledger_accounts(ledger_book_id, category);

-- Account identity and denomination define the meaning of every historical
-- journal line. Once an account has been used, those fields cannot be changed.
-- Display names may still be corrected without changing accounting meaning.
CREATE FUNCTION corex_guard_ledger_account_identity()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF EXISTS (
            SELECT 1 FROM accounting_journal_lines
             WHERE ledger_book_id = OLD.ledger_book_id
               AND ledger_account_id = OLD.ledger_account_id
        ) THEN
            RAISE EXCEPTION 'ACCOUNTING_LEDGER_ACCOUNT_IN_USE'
                USING ERRCODE = '55000';
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.ledger_account_id IS DISTINCT FROM OLD.ledger_account_id
       OR NEW.ledger_book_id IS DISTINCT FROM OLD.ledger_book_id THEN
        RAISE EXCEPTION 'ACCOUNTING_LEDGER_ACCOUNT_IDENTITY_IMMUTABLE'
            USING ERRCODE = '55000';
    END IF;

    IF EXISTS (
        SELECT 1 FROM accounting_journal_lines
         WHERE ledger_book_id = OLD.ledger_book_id
           AND ledger_account_id = OLD.ledger_account_id
    ) AND (
        NEW.account_type IS DISTINCT FROM OLD.account_type
        OR NEW.category IS DISTINCT FROM OLD.category
        OR NEW.currency IS DISTINCT FROM OLD.currency
        OR NEW.asset_id IS DISTINCT FROM OLD.asset_id
        OR NEW.instrument_id IS DISTINCT FROM OLD.instrument_id
        OR NEW.normal_side IS DISTINCT FROM OLD.normal_side
        OR NEW.denomination_key IS DISTINCT FROM OLD.denomination_key
    ) THEN
        RAISE EXCEPTION 'ACCOUNTING_LEDGER_ACCOUNT_IN_USE'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ledger_accounts_identity_guard
BEFORE UPDATE OR DELETE ON ledger_accounts
FOR EACH ROW EXECUTE FUNCTION corex_guard_ledger_account_identity();

CREATE TABLE IF NOT EXISTS accounting_journals (
    journal_id TEXT PRIMARY KEY,
    ledger_book_id TEXT NOT NULL REFERENCES ledger_books(ledger_book_id) ON DELETE RESTRICT,
    trading_account_id TEXT,
    mode TEXT NOT NULL CHECK (mode IN ('LIVE', 'PAPER', 'BACKTEST')),
    event_type TEXT NOT NULL CHECK (event_type IN (
        'OPENING_BALANCE', 'DEPOSIT', 'WITHDRAWAL', 'TRADE_FILL', 'FEE', 'TAX',
        'FUNDING', 'SWAP', 'DIVIDEND', 'WITHHOLDING', 'SETTLEMENT', 'ADJUSTMENT',
        'REVERSAL', 'RECONCILIATION'
    )),
    status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status = 'POSTED'),
    idempotency_key TEXT NOT NULL,
    source_system TEXT NOT NULL CHECK (source_system IN ('BROKER', 'PAPER', 'BACKTEST', 'COREX', 'RECONCILIATION', 'EXTERNAL')),
    source_event_id TEXT NOT NULL,
    source_connection_id TEXT,
    source_settings_version BIGINT CHECK (source_settings_version IS NULL OR source_settings_version >= 0),
    order_id TEXT,
    execution_id TEXT,
    settlement_id TEXT,
    reversal_of TEXT,
    event_time TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL,
    posted_at TIMESTAMPTZ NOT NULL,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    trace_id TEXT,
    correlation_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (mode IN ('LIVE', 'PAPER') AND trading_account_id IS NOT NULL)
        OR (mode = 'BACKTEST' AND trading_account_id IS NULL)
    ),
    CHECK ((event_type = 'REVERSAL' AND reversal_of IS NOT NULL)
        OR (event_type <> 'REVERSAL' AND reversal_of IS NULL)),
    CONSTRAINT accounting_journals_book_identity_uq
        UNIQUE (ledger_book_id, journal_id),
    CONSTRAINT accounting_journals_book_mode_fk
        FOREIGN KEY (ledger_book_id, mode)
        REFERENCES ledger_books(ledger_book_id, mode) ON DELETE RESTRICT,
    CONSTRAINT accounting_journals_book_account_mode_fk
        FOREIGN KEY (ledger_book_id, trading_account_id, mode)
        REFERENCES ledger_books(ledger_book_id, trading_account_id, mode) ON DELETE RESTRICT,
    CONSTRAINT accounting_journals_book_key_uq
        UNIQUE (ledger_book_id, idempotency_key),
    CONSTRAINT accounting_journals_source_event_uq
        UNIQUE (ledger_book_id, source_system, source_event_id),
    CONSTRAINT accounting_journals_idempotency_identity_uq
        UNIQUE (ledger_book_id, source_system, source_event_id, idempotency_key, journal_id),
    CONSTRAINT accounting_journals_reversal_same_book_fk
        FOREIGN KEY (ledger_book_id, reversal_of)
        REFERENCES accounting_journals(ledger_book_id, journal_id) ON DELETE RESTRICT
);
CREATE INDEX idx_accounting_journals_book_time
    ON accounting_journals(ledger_book_id, posted_at DESC, journal_id);
CREATE INDEX idx_accounting_journals_execution
    ON accounting_journals(ledger_book_id, execution_id) WHERE execution_id IS NOT NULL;
CREATE INDEX idx_accounting_journals_reversal
    ON accounting_journals(ledger_book_id, reversal_of) WHERE reversal_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS accounting_journal_lines (
    journal_line_id TEXT PRIMARY KEY,
    journal_id TEXT NOT NULL,
    ledger_book_id TEXT NOT NULL,
    ledger_account_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
    amount NUMERIC(38,18) NOT NULL CHECK (amount > 0),
    currency CHAR(3) CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
    asset_id TEXT,
    quantity NUMERIC(38,18) CHECK (quantity IS NULL OR quantity > 0),
    unit_price NUMERIC(38,18) CHECK (unit_price IS NULL OR unit_price > 0),
    fee_category TEXT,
    tax_category TEXT,
    description TEXT,
    line_index INTEGER NOT NULL CHECK (line_index >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((currency IS NOT NULL AND asset_id IS NULL) OR (currency IS NULL AND asset_id IS NOT NULL)),
    CONSTRAINT accounting_journal_lines_order_uq UNIQUE (journal_id, line_index),
    CONSTRAINT accounting_journal_lines_book_journal_fk
        FOREIGN KEY (ledger_book_id, journal_id)
        REFERENCES accounting_journals(ledger_book_id, journal_id)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT accounting_journal_lines_book_account_fk
        FOREIGN KEY (ledger_book_id, ledger_account_id)
        REFERENCES ledger_accounts(ledger_book_id, ledger_account_id) ON DELETE RESTRICT
);
CREATE INDEX idx_accounting_journal_lines_book_account
    ON accounting_journal_lines(ledger_book_id, ledger_account_id, journal_id);

-- Lines are inserted before their header within the same transaction so the
-- adapter can reject any later append to an already-posted journal. The deferred
-- composite FK requires the posted header to exist by commit.
CREATE FUNCTION corex_guard_accounting_journal_line_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    parent_status TEXT;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'ACCOUNTING_POSTED_RECORD_IMMUTABLE'
            USING ERRCODE = '55000';
    END IF;
    SELECT status INTO parent_status FROM accounting_journals
     WHERE ledger_book_id = NEW.ledger_book_id AND journal_id = NEW.journal_id;
    IF FOUND THEN
        RAISE EXCEPTION 'ACCOUNTING_JOURNAL_LINES_CLOSED'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER accounting_journal_lines_append_guard
BEFORE INSERT OR UPDATE OR DELETE ON accounting_journal_lines
FOR EACH ROW EXECUTE FUNCTION corex_guard_accounting_journal_line_mutation();

CREATE FUNCTION corex_guard_accounting_journal_immutability()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ACCOUNTING_POSTED_RECORD_IMMUTABLE'
        USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER accounting_journals_immutable
BEFORE UPDATE OR DELETE ON accounting_journals
FOR EACH ROW EXECUTE FUNCTION corex_guard_accounting_journal_immutability();

CREATE TABLE IF NOT EXISTS accounting_idempotency (
    ledger_book_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    source_system TEXT NOT NULL,
    source_event_id TEXT NOT NULL,
    journal_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    content_hash CHAR(64) NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT accounting_idempotency_book_key_pk PRIMARY KEY (ledger_book_id, idempotency_key),
    CONSTRAINT accounting_idempotency_source_uq UNIQUE (ledger_book_id, source_system, source_event_id),
    CONSTRAINT accounting_idempotency_journal_uq UNIQUE (ledger_book_id, journal_id),
    CONSTRAINT accounting_idempotency_journal_identity_fk
        FOREIGN KEY (ledger_book_id, source_system, source_event_id, idempotency_key, journal_id)
        REFERENCES accounting_journals(ledger_book_id, source_system, source_event_id, idempotency_key, journal_id)
        ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_balance_projections (
    ledger_book_id TEXT PRIMARY KEY REFERENCES ledger_books(ledger_book_id) ON DELETE RESTRICT,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    journal_count BIGINT NOT NULL CHECK (journal_count >= 0),
    line_count BIGINT NOT NULL CHECK (line_count >= 0),
    balances JSONB NOT NULL CHECK (jsonb_typeof(balances) = 'object'),
    last_posted_at TIMESTAMPTZ,
    projection_version BIGINT NOT NULL CHECK (projection_version > 0),
    rebuilt_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS accounting_outbox (
    outbox_id TEXT PRIMARY KEY,
    ledger_book_id TEXT NOT NULL,
    journal_id TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type = 'ACCOUNTING_JOURNAL_POSTED_V1'),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    delivery_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING', 'DELIVERED', 'FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at TIMESTAMPTZ,
    last_error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT accounting_outbox_journal_event_uq UNIQUE (journal_id, event_type),
    CONSTRAINT accounting_outbox_journal_fk
        FOREIGN KEY (ledger_book_id, journal_id)
        REFERENCES accounting_journals(ledger_book_id, journal_id) ON DELETE RESTRICT
);
CREATE INDEX idx_accounting_outbox_pending
    ON accounting_outbox(available_at, created_at)
    WHERE delivery_status = 'PENDING';

CREATE FUNCTION corex_guard_accounting_outbox_payload()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'ACCOUNTING_OUTBOX_EVENT_IMMUTABLE'
            USING ERRCODE = '55000';
    END IF;
    IF NEW.outbox_id IS DISTINCT FROM OLD.outbox_id
       OR NEW.ledger_book_id IS DISTINCT FROM OLD.ledger_book_id
       OR NEW.journal_id IS DISTINCT FROM OLD.journal_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'ACCOUNTING_OUTBOX_EVENT_IMMUTABLE'
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER accounting_outbox_payload_immutable
BEFORE UPDATE OR DELETE ON accounting_outbox
FOR EACH ROW EXECUTE FUNCTION corex_guard_accounting_outbox_payload();

COMMENT ON TABLE accounting_balance_projections IS
    'Rebuildable cache only; journal history is authoritative. A3 exposes no balance API until rebuild and freshness policy are implemented.';
COMMENT ON TABLE accounting_outbox IS
    'Transactional journal-posted events. Dispatcher/retry delivery is infrastructure follow-up; inserted atomically with the journal.';
COMMENT ON COLUMN accounting_journals.status IS
    'Persisted rows are POSTED only. Reversals and adjustments are new POSTED journals; originals are never marked REVERSED.';

COMMIT;
