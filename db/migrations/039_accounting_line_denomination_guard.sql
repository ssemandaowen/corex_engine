-- ACCOUNTING-A3 hardening: additive database-level accounting invariants.
--
-- Migration 037 is already applied and must not be rewritten. This migration
-- adds defense-in-depth guarantees only; it creates no rows, drops no rows and
-- changes no existing accounting data.
--
-- Guarantees added here:
--   1. A journal line's currency/asset denomination must agree with the ledger
--      account it names. The adapter already checks this before inserting, and
--      the composite FK already enforces same-book ownership. This trigger makes
--      the denomination pairing true even for a direct SQL write.
--   2. A covering index supports deterministic per-journal line reads used by
--      replay mapping and projection rebuild ordering.

BEGIN;

-- A line may only reference an account in the same book (enforced by
-- accounting_journal_lines_book_account_fk) AND must carry that account's
-- denomination. The account row is looked up by the pair, so a missing account
-- is left to the FK to report with its own error code.
CREATE OR REPLACE FUNCTION corex_validate_accounting_line_denomination()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    account_currency CHAR(3);
    account_asset_id TEXT;
BEGIN
    SELECT currency, asset_id INTO account_currency, account_asset_id
      FROM ledger_accounts
     WHERE ledger_book_id = NEW.ledger_book_id
       AND ledger_account_id = NEW.ledger_account_id;

    IF NOT FOUND THEN
        -- The composite foreign key reports a precise missing/cross-book error.
        RETURN NEW;
    END IF;

    IF account_currency IS DISTINCT FROM NEW.currency
       OR account_asset_id IS DISTINCT FROM NEW.asset_id THEN
        RAISE EXCEPTION 'ACCOUNTING_LINE_DENOMINATION_MISMATCH'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'accounting_journal_lines_denomination_check';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS accounting_journal_lines_denomination_guard ON accounting_journal_lines;
CREATE TRIGGER accounting_journal_lines_denomination_guard
BEFORE INSERT ON accounting_journal_lines
FOR EACH ROW EXECUTE FUNCTION corex_validate_accounting_line_denomination();

-- Supports replay/rebuild reads that filter by book + journal and order by
-- line_index. The existing account index is optimised for the opposite access
-- pattern (account -> journals) and does not serve this ordering well.
CREATE INDEX IF NOT EXISTS idx_accounting_journal_lines_book_journal_line
    ON accounting_journal_lines(ledger_book_id, journal_id, line_index);

COMMENT ON FUNCTION corex_validate_accounting_line_denomination() IS
    'A3 hardening: a journal line must use the exact currency/asset denomination of its ledger account.';

COMMIT;
