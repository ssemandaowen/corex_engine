"use strict";

const fs = require("fs");
const path = require("path");
const { stripTransactionEnvelope } = require("../../db/migrate");

const MIGRATION = path.join(__dirname, "..", "..", "db", "migrations", "037_accounting_journal_persistence.sql");
const A4_MIGRATION = path.join(__dirname, "..", "..", "db", "migrations", "038_accounting_execution_inbox.sql");
const HARDENING_MIGRATION = path.join(__dirname, "..", "..", "db", "migrations", "039_accounting_line_denomination_guard.sql");

describe("Migration runner transaction envelope", () => {
    test("keeps migration bodies inside the runner-owned transaction", () => {
        const wrapped = `BEGIN;
-- migration body
CREATE TABLE sample_table(id TEXT);
COMMIT;
`;
        expect(stripTransactionEnvelope(wrapped)).toBe(`-- migration body
CREATE TABLE sample_table(id TEXT);`);
    });

    test("strips the wrapper when comments precede BEGIN", () => {
        const wrapped = `-- migration preamble\nBEGIN;\n-- body\nSELECT 1;\nCOMMIT;`;
        expect(stripTransactionEnvelope(wrapped)).toBe(`-- migration preamble\n-- body\nSELECT 1;`);
    });

    test("leaves migrations without an outer transaction unchanged", () => {
        const sql = "CREATE TABLE sample_table(id TEXT);";
        expect(stripTransactionEnvelope(sql)).toBe(sql);
    });
});

describe("ACCOUNTING-A3 migration structure", () => {
    let sql;
    beforeAll(() => { sql = fs.readFileSync(MIGRATION, "utf8"); });

    test("is migration 037, additive, and creates the A3 persistence tables", () => {
        expect(path.basename(MIGRATION)).toBe("037_accounting_journal_persistence.sql");
        for (const table of ["ledger_books", "ledger_accounts", "accounting_journals",
            "accounting_journal_lines", "accounting_idempotency",
            "accounting_balance_projections", "accounting_outbox"]) {
            expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
        }
        expect(sql).not.toMatch(/\b(DROP TABLE|TRUNCATE|DELETE FROM|UPDATE trading_accounts)\b/i);
        expect(sql).not.toMatch(/INSERT INTO (accounting_journals|ledger_books|ledger_accounts)/i);
    });

    test("scopes books, journals and ledger-account lines in PostgreSQL", () => {
        expect(sql).toContain("ledger_books_mode_uq");
        expect(sql).toContain("accounting_journals_book_mode_fk");
        expect(sql).toContain("accounting_journal_lines_book_account_fk");
        expect(sql).toContain("ledger_books_validate_owner");
        expect(sql).toContain("mode = 'BACKTEST'");
        expect(sql).toContain("trading_account_id IS NULL");
        expect(sql).toContain("backtest_run_id IS NOT NULL");
    });

    test("enforces source and idempotency uniqueness and exact decimal storage", () => {
        expect(sql).toContain("accounting_journals_book_key_uq");
        expect(sql).toContain("accounting_journals_source_event_uq");
        expect(sql).toContain("accounting_idempotency_source_uq");
        expect(sql.match(/NUMERIC\(38,18\)/g)).toHaveLength(3);
        expect(sql).not.toMatch(/\b(FLOAT|DOUBLE PRECISION|REAL)\b/i);
    });

    test("persists only POSTED journals and protects immutable history", () => {
        expect(sql).toContain("CHECK (status = 'POSTED')");
        expect(sql).toContain("accounting_journals_immutable");
        expect(sql).toContain("accounting_journal_lines_append_guard");
        expect(sql).toContain("ACCOUNTING_JOURNAL_LINES_CLOSED");
        expect(sql).toContain("accounting_journals_reversal_same_book_fk");
    });

    test("protects the economic identity of ledger accounts after first use", () => {
        expect(sql).toContain("ledger_accounts_identity_guard");
        expect(sql).toContain("corex_guard_ledger_account_identity");
        expect(sql).toContain("ACCOUNTING_LEDGER_ACCOUNT_IDENTITY_IMMUTABLE");
        expect(sql).toContain("ACCOUNTING_LEDGER_ACCOUNT_IN_USE");
        expect(sql).toContain("NEW.denomination_key IS DISTINCT FROM OLD.denomination_key");
    });

    test("defines transactionally linked outbox and explicitly rebuildable projection storage", () => {
        expect(sql).toContain("accounting_outbox_journal_fk");
        expect(sql).toContain("accounting_outbox_journal_event_uq");
        expect(sql).toContain("accounting_outbox_payload_immutable");
        expect(sql).toContain("accounting_balance_projections");
        expect(sql).toContain("Rebuildable cache only");
    });
});

describe("ACCOUNTING-A4 migration structure", () => {
    let sql;
    beforeAll(() => { sql = fs.readFileSync(A4_MIGRATION, "utf8"); });

    test("is additive and creates a durable, account-scoped execution inbox", () => {
        expect(path.basename(A4_MIGRATION)).toBe("038_accounting_execution_inbox.sql");
        expect(sql).toContain("CREATE TABLE IF NOT EXISTS accounting_execution_inbox");
        expect(sql).toContain("UNIQUE (trading_account_id, mode, source_system, source_event_id)");
        expect(sql).toContain("payload_hash CHAR(64)");
        expect(sql).toContain("lease_expires_at TIMESTAMPTZ");
        expect(sql).toContain("posted_journal_id TEXT REFERENCES accounting_journals(journal_id)");
        expect(sql).toContain("accounting_execution_inbox_owner_guard");
        expect(sql).toContain("accounting_execution_inbox_evidence_immutable");
        expect(sql).not.toMatch(/\b(DROP TABLE|TRUNCATE|DELETE FROM|UPDATE trading_accounts)\b/i);
    });

    test("enforces valid mode/source/status and supports retry/lease indexes", () => {
        expect(sql).toContain("mode IN ('LIVE', 'PAPER')");
        expect(sql).toContain("source_system IN ('BROKER', 'PAPER')");
        expect(sql).toContain("status IN ('PENDING', 'PROCESSING', 'POSTED', 'FAILED')");
        expect(sql).toContain("idx_accounting_execution_inbox_pending");
        expect(sql).toContain("idx_accounting_execution_inbox_expired");
        expect(sql).toContain("ledger_books_account_mode_uq");
    });
});

describe("ACCOUNTING-A3 hardening migration structure", () => {
    let sql;
    beforeAll(() => { sql = fs.readFileSync(HARDENING_MIGRATION, "utf8"); });

    test("is migration 039 and is additive/idempotent without touching data", () => {
        expect(path.basename(HARDENING_MIGRATION)).toBe("039_accounting_line_denomination_guard.sql");
        expect(sql).toContain("CREATE OR REPLACE FUNCTION");
        expect(sql).toContain("DROP TRIGGER IF EXISTS");
        expect(sql).toContain("CREATE INDEX IF NOT EXISTS");
        expect(sql).not.toMatch(/\b(DROP TABLE|TRUNCATE|DELETE FROM|UPDATE ledger_|INSERT INTO)\b/i);
        expect(sql).not.toMatch(/\bALTER TABLE\b/i);
    });

    test("binds a line's denomination to its ledger account at the database level", () => {
        expect(sql).toContain("corex_validate_accounting_line_denomination");
        expect(sql).toContain("accounting_journal_lines_denomination_guard");
        expect(sql).toContain("account_currency IS DISTINCT FROM NEW.currency");
        expect(sql).toContain("account_asset_id IS DISTINCT FROM NEW.asset_id");
        expect(sql).toContain("CONSTRAINT = 'accounting_journal_lines_denomination_check'");
        expect(sql).toContain("ERRCODE = '23514'");
    });

    test("adds the projection/replay line index", () => {
        expect(sql).toContain("idx_accounting_journal_lines_book_journal_line");
        expect(sql).toContain("ON accounting_journal_lines(ledger_book_id, journal_id, line_index)");
    });
});
