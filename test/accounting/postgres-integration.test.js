"use strict";

const crypto = require("crypto");
const { Pool } = require("pg");
const { createAccountingPostgresRepository } = require("../../engine/adapters/accounting/postgres/repository");
const { ERROR_CODES, createPostedJournal } = require("../../packages/corex-accounting");

const connectionString = process.env.COREX_ACCOUNTING_TEST_DATABASE_URL;
const runId = crypto.randomUUID().replace(/-/g, "");
const describePostgres = connectionString ? describe : describe.skip;

describePostgres("ACCOUNTING-A3 real PostgreSQL integration", () => {
    let pool;
    let repository;
    let userId;
    let accountId;
    let bookId;
    const accountsByBook = new Map();

    function uid(prefix) {
        return prefix + "_" + crypto.randomUUID().replace(/-/g, "");
    }

    function journal(options = {}) {
        const targetBookId = options.targetBookId || bookId;
        const targetAccounts = accountsByBook.get(targetBookId);
        const journalId = options.journalId || uid("jrn");
        return createPostedJournal({
            book: {
                bookId: targetBookId,
                userId,
                tradingAccountId: options.targetAccountId || accountId,
                mode: "PAPER",
                reportingCurrency: "USD",
                functionalCurrency: "USD",
            },
            eventType: "DEPOSIT",
            source: { system: "PAPER", eventId: options.sourceEventId || uid("src") },
            eventTime: "2026-12-12T08:00:00.000Z",
            receivedAt: "2026-12-12T08:00:01.000Z",
            idempotencyKey: options.idempotencyKey || uid("idem"),
            lines: [
                { journalLineId: journalId + ".l1", ledgerAccountId: targetAccounts.cash, direction: "DEBIT", amount: options.amount || "125.375", currency: "USD" },
                { journalLineId: journalId + ".l2", ledgerAccountId: targetAccounts.equity, direction: "CREDIT", amount: options.amount || "125.375", currency: "USD" },
            ],
        }, {
            journalId,
            postedAt: "2026-12-12T08:00:02.000Z",
        });
    }

    async function createSecondBook() {
        const secondAccountId = "cx_pap_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
        const secondBookId = uid("book");
        await pool.query(
            "INSERT INTO trading_accounts (account_id, user_id, type, label, status) VALUES ($1, $2, 'paper', 'A3 isolated test account', 'active')",
            [secondAccountId, userId]
        );
        await repository.createBook({ bookId: secondBookId, userId, tradingAccountId: secondAccountId, mode: "PAPER" });
        const secondAccounts = { cash: "cash_" + secondBookId, equity: "equity_" + secondBookId };
        accountsByBook.set(secondBookId, secondAccounts);
        await repository.createChart([
            { ledgerAccountId: secondAccounts.cash, bookId: secondBookId, type: "ASSET", category: "CASH", name: "Cash", currency: "USD" },
            { ledgerAccountId: secondAccounts.equity, bookId: secondBookId, type: "EQUITY", category: "EQUITY", name: "Equity", currency: "USD" },
        ]);
        return { bookId: secondBookId, accountId: secondAccountId };
    }

    beforeAll(async () => {
        const databaseUrl = new URL(connectionString);
        const databaseName = databaseUrl.pathname.replace(/^\//, "");
        if (!["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname)
            || !databaseName.startsWith("corex_accounting_a3_test_")) {
            throw new Error("Refusing PostgreSQL integration tests outside a local disposable A3 test database.");
        }
        pool = new Pool({ connectionString, max: 6 });
        repository = createAccountingPostgresRepository({
            postgres: {
                query: (sql, params) => pool.query(sql, params),
                withTransaction: async (callback) => {
                    const client = await pool.connect();
                    try {
                        await client.query("BEGIN");
                        const result = await callback(client);
                        await client.query("COMMIT");
                        return result;
                    } catch (error) {
                        await client.query("ROLLBACK");
                        throw error;
                    } finally {
                        client.release();
                    }
                },
            },
        });

        userId = uid("a3_user");
        accountId = "cx_pap_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20);
        bookId = uid("a3_book");
        await pool.query(
            "INSERT INTO users (id, email, name, role, status, password_hash) VALUES ($1, $2, 'A3 Integration', 'user', 'active', 'integration-only')",
            [userId, userId + "@test.local"]
        );
        await pool.query(
            "INSERT INTO trading_accounts (account_id, user_id, type, label, status) VALUES ($1, $2, 'paper', 'A3 isolated test account', 'active')",
            [accountId, userId]
        );
        await repository.createBook({ bookId, userId, tradingAccountId: accountId, mode: "PAPER" });
        const primaryAccounts = { cash: "cash_" + bookId, equity: "equity_" + bookId };
        accountsByBook.set(bookId, primaryAccounts);
        await repository.createChart([
            { ledgerAccountId: primaryAccounts.cash, bookId, type: "ASSET", category: "CASH", name: "Cash", currency: "USD" },
            { ledgerAccountId: primaryAccounts.equity, bookId, type: "EQUITY", category: "EQUITY", name: "Equity", currency: "USD" },
        ]);
    });

    afterAll(async () => {
        if (pool) await pool.end();
    });

    test("persists exact NUMERIC strings and one outbox event", async () => {
        const candidate = journal({ amount: "125.375000000000000001" });
        const posted = await repository.insert(candidate);
        expect(posted.duplicate).toBe(false);
        const rows = await pool.query(
            "SELECT l.amount, pg_typeof(l.amount)::text AS amount_type FROM accounting_journal_lines l WHERE l.ledger_book_id = $1 AND l.journal_id = $2 ORDER BY l.line_index",
            [bookId, candidate.journalId]
        );
        expect(rows.rows.map((row) => row.amount)).toEqual(["125.375000000000000001", "125.375000000000000001"]);
        expect(rows.rows.every((row) => row.amount_type === "numeric")).toBe(true);
        const outbox = await pool.query("SELECT COUNT(*)::int AS count FROM accounting_outbox WHERE journal_id = $1", [candidate.journalId]);
        expect(outbox.rows[0].count).toBe(1);
    });

    test("rejects a direct SQL line whose denomination disagrees with its account", async () => {
        await expect(pool.query(
            `INSERT INTO accounting_journal_lines (
                journal_line_id, journal_id, ledger_book_id, ledger_account_id,
                direction, amount, currency, line_index
             ) VALUES ($1,$2,$3,$4,'DEBIT',1,'EUR',0)`,
            [uid("line"), uid("jrn"), bookId, accountsByBook.get(bookId).cash]
        )).rejects.toMatchObject({
            code: "23514",
            constraint: "accounting_journal_lines_denomination_check",
        });
    });

    test("returns the original journal on replay and rejects conflicting content", async () => {
        const candidate = journal({ idempotencyKey: "a3-replay-key-" + runId, sourceEventId: "a3-replay-source-" + runId });
        const first = await repository.insert(candidate);
        const replay = await repository.insert(candidate);
        expect(first.duplicate).toBe(false);
        expect(replay.duplicate).toBe(true);
        expect(replay.journal.journalId).toBe(candidate.journalId);
        const conflict = journal({
            idempotencyKey: "a3-replay-key-" + runId,
            sourceEventId: "a3-replay-source-" + runId,
            amount: "126",
        });
        await expect(repository.insert(conflict)).rejects.toMatchObject({ code: ERROR_CODES.IDEMPOTENCY_CONFLICT });
    });

    test("serializes concurrent identical posts to exactly one journal", async () => {
        const candidate = journal({ idempotencyKey: "a3-concurrent-key-" + runId, sourceEventId: "a3-concurrent-source-" + runId });
        const results = await Promise.all([repository.insert(candidate), repository.insert(candidate)]);
        expect(results.filter((result) => !result.duplicate)).toHaveLength(1);
        expect(results.filter((result) => result.duplicate)).toHaveLength(1);
        const count = await pool.query(
            "SELECT COUNT(*)::int AS count FROM accounting_journals WHERE ledger_book_id = $1 AND idempotency_key = $2",
            [bookId, candidate.idempotencyKey]
        );
        expect(count.rows[0].count).toBe(1);
    });

    test("rolls back every posting row when outbox insertion fails", async () => {
        const candidate = journal({ idempotencyKey: "a3-rollback-key-" + runId, sourceEventId: "a3-rollback-source-" + runId });
        await pool.query(
            "CREATE OR REPLACE FUNCTION public.a3_test_reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'A3_INTEGRATION_OUTBOX_FAILURE'; END; $$"
        );
        await pool.query(
            "CREATE TRIGGER a3_test_reject_outbox BEFORE INSERT ON accounting_outbox FOR EACH ROW EXECUTE FUNCTION public.a3_test_reject_outbox()"
        );
        try {
            await expect(repository.insert(candidate)).rejects.toBeTruthy();
        } finally {
            await pool.query("DROP TRIGGER IF EXISTS a3_test_reject_outbox ON accounting_outbox");
            await pool.query("DROP FUNCTION IF EXISTS public.a3_test_reject_outbox()");
        }
        const persisted = await pool.query(
            "SELECT (SELECT COUNT(*)::int FROM accounting_journals WHERE journal_id = $1) AS journals, (SELECT COUNT(*)::int FROM accounting_journal_lines WHERE journal_id = $1) AS lines, (SELECT COUNT(*)::int FROM accounting_idempotency WHERE journal_id = $1) AS idempotency, (SELECT COUNT(*)::int FROM accounting_outbox WHERE journal_id = $1) AS outbox",
            [candidate.journalId]
        );
        expect(persisted.rows[0]).toEqual({ journals: 0, lines: 0, idempotency: 0, outbox: 0 });
    });

    test("locks economic account identity after first use but permits display-name corrections", async () => {
        const candidate = journal({ idempotencyKey: "a3-identity-key-" + runId, sourceEventId: "a3-identity-source-" + runId });
        await repository.insert(candidate);
        await expect(pool.query(
            "UPDATE ledger_accounts SET currency = 'EUR' WHERE ledger_book_id = $1 AND ledger_account_id = $2",
            [bookId, accountsByBook.get(bookId).cash]
        )).rejects.toMatchObject({ code: "55000" });
        await pool.query(
            "UPDATE ledger_accounts SET name = 'Cash (corrected)' WHERE ledger_book_id = $1 AND ledger_account_id = $2",
            [bookId, accountsByBook.get(bookId).cash]
        );
        const account = await pool.query(
            "SELECT name, currency FROM ledger_accounts WHERE ledger_book_id = $1 AND ledger_account_id = $2",
            [bookId, accountsByBook.get(bookId).cash]
        );
        expect(account.rows[0]).toEqual({ name: "Cash (corrected)", currency: "USD" });

        await expect(pool.query(
            "UPDATE accounting_journals SET event_type = 'ADJUSTMENT' WHERE journal_id = $1",
            [candidate.journalId]
        )).rejects.toMatchObject({ code: "55000" });
        await expect(pool.query(
            "UPDATE accounting_journal_lines SET amount = 999 WHERE journal_id = $1",
            [candidate.journalId]
        )).rejects.toMatchObject({ code: "55000" });
        await expect(pool.query(
            "DELETE FROM accounting_journal_lines WHERE journal_id = $1",
            [candidate.journalId]
        )).rejects.toMatchObject({ code: "55000" });
        await expect(pool.query(
            "DELETE FROM ledger_accounts WHERE ledger_book_id = $1 AND ledger_account_id = $2",
            [bookId, accountsByBook.get(bookId).cash]
        )).rejects.toMatchObject({ code: "55000" });
    });

    test("rebuilds a persisted balance projection from immutable history", async () => {
        const projection = await repository.rebuildProjection(bookId);
        expect(projection.journalCount).toBeGreaterThanOrEqual(1);
        expect(projection.lineCount).toBe(projection.journalCount * 2);
        const persisted = await pool.query(
            "SELECT journal_count, line_count, projection_version FROM accounting_balance_projections WHERE ledger_book_id = $1",
            [bookId]
        );
        expect(Number(persisted.rows[0].journal_count)).toBe(projection.journalCount);
        expect(Number(persisted.rows[0].line_count)).toBe(projection.lineCount);
        expect(Number(persisted.rows[0].projection_version)).toBe(1);
    });

    test("isolates identical source identities across separate books", async () => {
        const second = await createSecondBook();
        const shared = { idempotencyKey: "same-key-different-book-" + runId, sourceEventId: "same-source-different-book-" + runId };
        const firstPost = await repository.insert(journal(shared));
        const secondPost = await repository.insert(journal({
            idempotencyKey: shared.idempotencyKey,
            sourceEventId: shared.sourceEventId,
            targetBookId: second.bookId,
            targetAccountId: second.accountId,
        }));
        expect(firstPost.duplicate).toBe(false);
        expect(secondPost.duplicate).toBe(false);
        expect(firstPost.journal.book.bookId).not.toBe(secondPost.journal.book.bookId);
    });

    test("rejects ambiguous key and source identities", async () => {
        await repository.insert(journal({ idempotencyKey: "a3-ambiguous-key-" + runId, sourceEventId: "a3-ambiguous-source-a-" + runId }));
        await repository.insert(journal({ idempotencyKey: "a3-ambiguous-key-other-" + runId, sourceEventId: "a3-ambiguous-source-b-" + runId }));
        const ambiguous = journal({ idempotencyKey: "a3-ambiguous-key-" + runId, sourceEventId: "a3-ambiguous-source-b-" + runId });
        await expect(repository.insert(ambiguous)).rejects.toMatchObject({ code: ERROR_CODES.IDEMPOTENCY_CONFLICT });
    });
});
