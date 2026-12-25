"use strict";

const crypto = require("crypto");
const db = require("../../../services/postgres");
const {
    ERROR_CODES,
    assertPostedJournal,
    createChartOfAccounts,
    createLedgerBook,
    deriveEconomicContentHash,
    projectBalances,
    applyJournalToProjection,
    deriveLotsFromJournals,
} = require("../../../../packages/corex-accounting");
const { mapJournal, mapLedgerAccount } = require("./mapping");
const {
    PERSISTENCE_ERROR_CODES,
    AccountingPersistenceError,
    isRetryableTransactionError,
    idempotencyConflict,
    translatePersistenceError,
} = require("./errors");

const OUTBOX_EVENT = "ACCOUNTING_JOURNAL_POSTED_V1";
const MAX_TRANSACTION_ATTEMPTS = 3;
const REPLAY_CONSTRAINTS = Object.freeze([
    "accounting_journals_book_key_uq",
    "accounting_journals_source_event_uq",
    "accounting_journals_book_identity_uq",
    "accounting_journals_idempotency_identity_uq",
    "accounting_idempotency_book_key_pk",
    "accounting_idempotency_source_uq",
    "accounting_idempotency_journal_uq",
]);

function isReplayConstraint(error) {
    return Boolean(error && error.code === "23505" && REPLAY_CONSTRAINTS.includes(error.constraint));
}

function isUniqueViolation(error) {
    if (!error || typeof error !== "object") return false;
    if (error.code === "23505") return true;
    if (error.code === PERSISTENCE_ERROR_CODES.CONFLICT
        || error.code === PERSISTENCE_ERROR_CODES.DUPLICATE_IDEMPOTENCY_KEY
        || error.code === PERSISTENCE_ERROR_CODES.DUPLICATE_SOURCE_EVENT) return true;
    return Boolean(error.cause && error.cause.code === "23505");
}

function currencyOrNull(value) {
    return value === null || value === undefined ? null : String(value).trimEnd();
}

function assertPersistedBookMatches(persistedBook, journalBook) {
    const mismatches = [];
    if (persistedBook.user_id !== journalBook.userId) mismatches.push("userId");
    if ((persistedBook.trading_account_id || null) !== (journalBook.tradingAccountId || null)) mismatches.push("tradingAccountId");
    if (persistedBook.mode !== journalBook.mode) mismatches.push("mode");
    if ((persistedBook.backtest_run_id || null) !== (journalBook.backtestRunId || null)) mismatches.push("backtestRunId");
    if (currencyOrNull(persistedBook.reporting_currency) !== journalBook.reportingCurrency) mismatches.push("reportingCurrency");
    if (currencyOrNull(persistedBook.functional_currency) !== journalBook.functionalCurrency) mismatches.push("functionalCurrency");

    if (mismatches.length) {
        throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.BOOK_SCOPE_MISMATCH,
            "Journal book identity does not match the persisted ledger book.", {
                bookId: journalBook.bookId,
                mismatchedFields: mismatches,
            });
    }
}

async function loadBookForPosting(queryable, bookId) {
    const result = await queryable.query(
        `SELECT ledger_book_id, user_id, trading_account_id, mode, backtest_run_id,
                reporting_currency, functional_currency
           FROM ledger_books
          WHERE ledger_book_id = $1
          FOR UPDATE`,
        [bookId]
    );
    if (result.rowCount === 0) {
        throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND,
            "Cannot post to a missing ledger book.", { bookId });
    }
    return result.rows[0];
}

function normalizeBookRow(row) {
    return createLedgerBook({
        bookId: row.ledger_book_id,
        userId: row.user_id,
        tradingAccountId: row.trading_account_id,
        mode: row.mode,
        backtestRunId: row.backtest_run_id,
        reportingCurrency: String(row.reporting_currency).trimEnd(),
        functionalCurrency: String(row.functional_currency).trimEnd(),
    });
}

function headerSelect(where, limit = true) {
    return `SELECT j.*, b.user_id, b.backtest_run_id, b.reporting_currency,
                   b.functional_currency, i.content_hash
              FROM accounting_journals j
              JOIN ledger_books b ON b.ledger_book_id = j.ledger_book_id
              LEFT JOIN accounting_idempotency i
                ON i.ledger_book_id = j.ledger_book_id
               AND i.journal_id = j.journal_id
             WHERE ${where}${limit ? " LIMIT 1" : ""}`;
}

async function mapHeaderAndLines(queryable, header) {
    const result = await queryable.query(
        `SELECT journal_line_id, ledger_book_id, journal_id, ledger_account_id,
                direction, amount, currency, asset_id, quantity, unit_price,
                lot_id, instrument_id, position_id, position_side, quote_currency,
                fee_category, tax_category, description, line_index
           FROM accounting_journal_lines
          WHERE ledger_book_id = $1 AND journal_id = $2
          ORDER BY line_index ASC`,
        [header.ledger_book_id, header.journal_id]
    );
    return mapJournal(header, result.rows);
}

function buildOutboxPayload(journal) {
    return {
        schemaVersion: 1,
        eventType: OUTBOX_EVENT,
        journalId: journal.journalId,
        ledgerBookId: journal.book.bookId,
        mode: journal.book.mode,
        tradingAccountId: journal.book.tradingAccountId,
        event: journal.eventType,
        source: {
            system: journal.source.system,
            eventId: journal.source.eventId,
            connectionId: journal.source.connectionId || null,
            settingsVersion: journal.source.settingsVersion === undefined ? null : journal.source.settingsVersion,
        },
        eventTime: journal.eventTime,
        postedAt: journal.postedAt,
        lines: journal.lines.map((line) => ({
            journalLineId: line.journalLineId,
            ledgerAccountId: line.ledgerAccountId,
            direction: line.direction,
            amount: line.amount,
            currency: line.currency,
            assetId: line.assetId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            feeCategory: line.feeCategory,
            taxCategory: line.taxCategory,
        })),
    };
}

function makeOutboxId(bookId, journalId) {
    const hash = crypto.createHash("sha256")
        .update(`${bookId}\u0000${journalId}\u0000${OUTBOX_EVENT}`, "utf8")
        .digest("hex");
    return `acc_evt_${hash}`;
}

function createAccountingPostgresRepository(options = {}) {
    const postgres = options.postgres || db;

    async function findByIdempotencyKey(bookId, idempotencyKey) {
        if (typeof bookId !== "string" || bookId.trim().length === 0) {
            throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                "An explicit ledger book identity is required for idempotency lookup.", { bookId });
        }
        if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
            throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                "An idempotency key is required for idempotency lookup.", { bookId });
        }
        const result = await postgres.query(
            headerSelect("j.ledger_book_id = $1 AND j.idempotency_key = $2"),
            [bookId, idempotencyKey]
        );
        if (result.rowCount === 0) return null;
        return mapHeaderAndLines(postgres, result.rows[0]);
    }

    async function findCandidate(queryable, journal) {
        const result = await queryable.query(
            headerSelect(`j.ledger_book_id = $1 AND (
                j.idempotency_key = $2 OR
                (j.source_system = $3 AND j.source_event_id = $4)
            ) ORDER BY j.journal_id ASC`, false),
            [journal.book.bookId, journal.idempotencyKey, journal.source.system, journal.source.eventId]
        );
        if (result.rowCount === 0) return null;

        // The idempotency key and source-event identity are independent unique
        // constraints. They must resolve to the same journal, never whichever
        // row PostgreSQL happens to return first.
        const candidates = new Map();
        for (const row of result.rows) candidates.set(row.journal_id, row);
        if (candidates.size !== 1) {
            throw idempotencyConflict(
                "Idempotency key and source-event identity resolve to different persisted journals.",
                {
                    bookId: journal.book.bookId,
                    idempotencyKey: journal.idempotencyKey,
                    sourceSystem: journal.source.system,
                    sourceEventId: journal.source.eventId,
                    candidateJournalIds: Array.from(candidates.keys()),
                }
            );
        }

        const row = candidates.values().next().value;
        return {
            journal: await mapHeaderAndLines(queryable, row),
            contentHash: row.content_hash,
        };
    }

    async function resolvePersistedCandidate(queryable, journal) {
        const candidate = await findCandidate(queryable, journal);
        if (!candidate) return null;
        if (!candidate.contentHash || candidate.contentHash !== deriveEconomicContentHash(journal)) {
            throw idempotencyConflict("Idempotency key or source event identifies different economic content.", {
                bookId: journal.book.bookId,
                idempotencyKey: journal.idempotencyKey,
                sourceSystem: journal.source.system,
                sourceEventId: journal.source.eventId,
            });
        }
        return { journal: candidate.journal, duplicate: true };
    }

    async function createBook(input) {
        const book = createLedgerBook(input);
        try {
            await postgres.query(
                `INSERT INTO ledger_books (
                    ledger_book_id, user_id, trading_account_id, mode, backtest_run_id,
                    reporting_currency, functional_currency, schema_version
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,1)`,
                [book.bookId, book.userId, book.tradingAccountId, book.mode, book.backtestRunId,
                    book.reportingCurrency, book.functionalCurrency]
            );
            return book;
        } catch (error) {
            throw translatePersistenceError(error);
        }
    }

    async function findBookByTradingAccount(tradingAccountId, mode) {
        const result = await postgres.query(
            `SELECT ledger_book_id, user_id, trading_account_id, mode, backtest_run_id,
                    reporting_currency, functional_currency
               FROM ledger_books
              WHERE trading_account_id = $1 AND mode = $2
              LIMIT 1`,
            [tradingAccountId, String(mode || "").toUpperCase()]
        );
        return result.rowCount ? normalizeBookRow(result.rows[0]) : null;
    }

    async function findBookByBacktestRun(backtestRunId) {
        const runId = String(backtestRunId || "").trim();
        if (!runId) return null;
        const result = await postgres.query(
            `SELECT ledger_book_id, user_id, trading_account_id, mode, backtest_run_id,
                    reporting_currency, functional_currency
               FROM ledger_books
              WHERE backtest_run_id = $1 AND mode = 'BACKTEST'
              LIMIT 1`,
            [runId]
        );
        return result.rowCount ? normalizeBookRow(result.rows[0]) : null;
    }

    async function getBacktestSnapshot({ userId, backtestRunId } = {}) {
        const runId = String(backtestRunId || "").trim();
        const ownerId = String(userId || "").trim();
        if (!runId || !ownerId) return null;
        const result = await postgres.query(
            `SELECT b.ledger_book_id, b.user_id, b.trading_account_id, b.mode,
                    b.backtest_run_id, b.reporting_currency, b.functional_currency,
                    p.balances, p.projection_version, p.last_posted_at,
                    COALESCE((
                        SELECT jsonb_agg(jsonb_build_object(
                            'ledger_account_id', a.ledger_account_id,
                            'ledger_book_id', a.ledger_book_id,
                            'account_type', a.account_type,
                            'category', a.category,
                            'name', a.name,
                            'currency', a.currency,
                            'asset_id', a.asset_id,
                            'instrument_id', a.instrument_id,
                            'normal_side', a.normal_side,
                            'denomination_key', a.denomination_key
                        ) ORDER BY a.ledger_account_id)
                        FROM ledger_accounts a
                        WHERE a.ledger_book_id = b.ledger_book_id
                    ), '[]'::jsonb) AS chart
               FROM ledger_books b
               LEFT JOIN accounting_balance_projections p
                 ON p.ledger_book_id = b.ledger_book_id
              WHERE b.backtest_run_id = $1
                AND b.mode = 'BACKTEST'
                AND b.user_id = $2
              LIMIT 1`,
            [runId, ownerId]
        );
        if (!result.rowCount) return null;
        const row = result.rows[0];
        return {
            book: normalizeBookRow(row),
            projection: row.balances || null,
            projectionVersion: row.projection_version == null ? null : Number(row.projection_version),
            lastPostedAt: row.last_posted_at || null,
            chart: (Array.isArray(row.chart) ? row.chart : []).map(mapLedgerAccount),
        };
    }

    async function getBookSnapshot({ tradingAccountId, mode, userId } = {}) {
        const normalizedMode = String(mode || "").toUpperCase();
        const result = await postgres.query(
            `SELECT b.ledger_book_id, b.user_id, b.trading_account_id, b.mode,
                    b.backtest_run_id, b.reporting_currency, b.functional_currency,
                    p.balances, p.projection_version, p.last_posted_at,
                    COALESCE((
                        SELECT jsonb_agg(jsonb_build_object(
                            'ledger_account_id', a.ledger_account_id,
                            'ledger_book_id', a.ledger_book_id,
                            'account_type', a.account_type,
                            'category', a.category,
                            'name', a.name,
                            'currency', a.currency,
                            'asset_id', a.asset_id,
                            'instrument_id', a.instrument_id,
                            'normal_side', a.normal_side,
                            'denomination_key', a.denomination_key
                        ) ORDER BY a.ledger_account_id)
                        FROM ledger_accounts a
                        WHERE a.ledger_book_id = b.ledger_book_id
                    ), '[]'::jsonb) AS chart
               FROM ledger_books b
               LEFT JOIN accounting_balance_projections p
                 ON p.ledger_book_id = b.ledger_book_id
              WHERE b.trading_account_id = $1
                AND b.mode = $2
                AND b.user_id = $3
              LIMIT 1`,
            [tradingAccountId, normalizedMode, userId]
        );
        if (!result.rowCount) return null;

        const row = result.rows[0];
        const chartRows = Array.isArray(row.chart) ? row.chart : [];
        return {
            book: normalizeBookRow(row),
            projection: row.balances || null,
            projectionVersion: row.projection_version == null ? null : Number(row.projection_version),
            lastPostedAt: row.last_posted_at || null,
            chart: chartRows.map(mapLedgerAccount),
        };
    }

    async function ensureBook(input) {
        const mode = String(input.mode || "").toUpperCase();
        const reportingCurrency = String(input.reportingCurrency || "USD").toUpperCase();
        const functionalCurrency = String(input.functionalCurrency || input.reportingCurrency || "USD").toUpperCase();
        const existing = mode === "BACKTEST"
            ? await findBookByBacktestRun(input.backtestRunId)
            : await findBookByTradingAccount(input.tradingAccountId, mode);
        if (existing) {
            if (existing.userId !== input.userId
                || existing.reportingCurrency !== reportingCurrency
                || existing.functionalCurrency !== functionalCurrency) {
                throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                    "Existing ledger book identity/configuration conflicts with the requested account scope.", {
                        tradingAccountId: input.tradingAccountId,
                        mode,
                        ledgerBookId: existing.bookId,
                    });
            }
            return existing;
        }
        try {
            return await createBook(input);
        } catch (error) {
            const uniqueViolation = isUniqueViolation(error);
            if (uniqueViolation) {
                const raced = mode === "BACKTEST"
                    ? await findBookByBacktestRun(input.backtestRunId)
                    : await findBookByTradingAccount(input.tradingAccountId, mode);
                if (raced && raced.userId === input.userId
                    && raced.reportingCurrency === reportingCurrency
                    && raced.functionalCurrency === functionalCurrency) return raced;
            }
            throw error;
        }
    }

    async function ensureChart(input) {
        const accounts = createChartOfAccounts(input);
        const bookId = accounts[0].bookId;
        try {
            await postgres.withTransaction(async (tx) => {
                const book = await tx.query(
                    "SELECT ledger_book_id FROM ledger_books WHERE ledger_book_id = $1 FOR UPDATE",
                    [bookId]
                );
                if (book.rowCount === 0) {
                    throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND,
                        "Cannot ensure a chart for a missing ledger book.", { bookId });
                }
                for (const account of accounts) {
                    await tx.query(
                        `INSERT INTO ledger_accounts (
                            ledger_account_id, ledger_book_id, account_type, category,
                            name, currency, asset_id, instrument_id, normal_side, denomination_key
                         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                         ON CONFLICT (ledger_book_id, ledger_account_id) DO NOTHING`,
                        [account.ledgerAccountId, account.bookId, account.type, account.category,
                            account.name, account.currency, account.assetId, account.instrumentId,
                            account.normalSide, account.denominationKey]
                    );
                    const persisted = await tx.query(
                        `SELECT account_type, category, currency, asset_id, instrument_id,
                                normal_side, denomination_key
                           FROM ledger_accounts
                          WHERE ledger_book_id = $1 AND ledger_account_id = $2`,
                        [bookId, account.ledgerAccountId]
                    );
                    const row = persisted.rows[0];
                    if (!row || row.account_type !== account.type || row.category !== account.category
                        || (row.currency === null ? null : String(row.currency).trimEnd()) !== account.currency
                        || (row.asset_id || null) !== account.assetId
                        || (row.instrument_id || null) !== account.instrumentId
                        || row.normal_side !== account.normalSide
                        || row.denomination_key !== account.denominationKey) {
                        throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                            "An existing ledger account conflicts with the required economic identity.", {
                                bookId,
                                ledgerAccountId: account.ledgerAccountId,
                            });
                    }
                }
            });
            return accounts;
        } catch (error) {
            if (error instanceof AccountingPersistenceError) throw error;
            throw translatePersistenceError(error);
        }
    }

    async function createChart(input) {
        const accounts = createChartOfAccounts(input);
        const bookId = accounts[0].bookId;
        try {
            await postgres.withTransaction(async (tx) => {
                const book = await tx.query(
                    "SELECT ledger_book_id FROM ledger_books WHERE ledger_book_id = $1 FOR UPDATE",
                    [bookId]
                );
                if (book.rowCount === 0) {
                    throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND,
                        "Cannot create a chart for a missing ledger book.", { bookId });
                }
                for (const account of accounts) {
                    await tx.query(
                        `INSERT INTO ledger_accounts (
                            ledger_account_id, ledger_book_id, account_type, category,
                            name, currency, asset_id, instrument_id, normal_side, denomination_key
                         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                        [account.ledgerAccountId, account.bookId, account.type, account.category,
                            account.name, account.currency, account.assetId, account.instrumentId,
                            account.normalSide, account.denominationKey]
                    );
                }
            });
            return accounts;
        } catch (error) {
            if (error instanceof AccountingPersistenceError) throw error;
            throw translatePersistenceError(error);
        }
    }

    async function insert(journal) {
        assertPostedJournal(journal);
        const expectedHash = deriveEconomicContentHash(journal);
        let attempt = 0;

        for (;;) {
            try {
                return await postgres.withTransaction(async (tx) => {
                    // Lock the book for the whole posting. All writers use the
                    // same lock order, so concurrent deliveries for one book are
                    // serialized by PostgreSQL, not by process-local state.
                    const book = await loadBookForPosting(tx, journal.book.bookId);
                    assertPersistedBookMatches(book, journal.book);

                    const existing = await resolvePersistedCandidate(tx, journal);
                    if (existing) return existing;

                    const accountIds = Array.from(new Set(journal.lines.map((line) => line.ledgerAccountId)));
                    const accounts = await tx.query(
                        `SELECT ledger_account_id, currency, asset_id, denomination_key
                           FROM ledger_accounts
                          WHERE ledger_book_id = $1 AND ledger_account_id = ANY($2::text[])
                          FOR SHARE`,
                        [journal.book.bookId, accountIds]
                    );
                    const accountsById = new Map(accounts.rows.map((row) => [row.ledger_account_id, row]));
                    const missing = accountIds.filter((accountId) => !accountsById.has(accountId));
                    if (missing.length) {
                        const otherBook = await tx.query(
                            `SELECT ledger_account_id, ledger_book_id
                               FROM ledger_accounts
                              WHERE ledger_account_id = ANY($1::text[])
                                AND ledger_book_id <> $2`,
                            [missing, journal.book.bookId]
                        );
                        if (otherBook.rowCount) {
                            throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.ACCOUNT_BOOK_MISMATCH,
                                "Journal line references a ledger account owned by a different book.", {
                                    bookId: journal.book.bookId,
                                    ledgerAccountIds: missing,
                                    actualBookIds: Array.from(new Set(otherBook.rows.map((row) => row.ledger_book_id))),
                                });
                        }
                        throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.ACCOUNT_NOT_FOUND,
                            "Journal line references a missing ledger account.", {
                                bookId: journal.book.bookId,
                                ledgerAccountIds: missing,
                            });
                    }

                    for (const line of journal.lines) {
                        const account = accountsById.get(line.ledgerAccountId);
                        const accountCurrency = currencyOrNull(account.currency);
                        if (line.currency !== accountCurrency || line.assetId !== (account.asset_id || null)) {
                            throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DENOMINATION_MISMATCH,
                                "Journal line denomination does not match the persisted ledger account.", {
                                    bookId: journal.book.bookId,
                                    ledgerAccountId: line.ledgerAccountId,
                                    accountCurrency,
                                    accountAssetId: account.asset_id || null,
                                    lineCurrency: line.currency,
                                    lineAssetId: line.assetId,
                                });
                        }
                    }

                    // The composite journal FK is deferred. Insert lines first so
                    // the trigger rejects any attempt to append to an existing POSTED header.
                    for (let index = 0; index < journal.lines.length; index += 1) {
                        const line = journal.lines[index];
                        await tx.query(
                            `INSERT INTO accounting_journal_lines (
                                journal_line_id, journal_id, ledger_book_id, ledger_account_id,
                                direction, amount, currency, asset_id, quantity, unit_price,
                                lot_id, instrument_id, position_id, position_side, quote_currency,
                                fee_category, tax_category, description, line_index
                             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
                            [line.journalLineId, journal.journalId, journal.book.bookId,
                                line.ledgerAccountId, line.direction, line.amount, line.currency,
                                line.assetId, line.quantity, line.unitPrice, line.lotId,
                                line.instrumentId, line.positionId, line.positionSide, line.quoteCurrency,
                                line.feeCategory, line.taxCategory, line.description, index]
                        );
                    }

                    await tx.query(
                        `INSERT INTO accounting_journals (
                            journal_id, ledger_book_id, trading_account_id, mode, event_type,
                            status, idempotency_key, source_system, source_event_id,
                            source_connection_id, source_settings_version, order_id, execution_id,
                            settlement_id, reversal_of, event_time, received_at, posted_at,
                            schema_version, trace_id, correlation_id
                         ) VALUES ($1,$2,$3,$4,$5,'POSTED',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
                        [journal.journalId, journal.book.bookId, journal.book.tradingAccountId,
                            journal.book.mode, journal.eventType, journal.idempotencyKey,
                            journal.source.system, journal.source.eventId, journal.source.connectionId,
                            journal.source.settingsVersion, journal.orderId, journal.executionId,
                            journal.settlementId, journal.reversalOf, journal.eventTime,
                            journal.receivedAt, journal.postedAt, journal.schemaVersion,
                            journal.traceId, journal.correlationId]
                    );

                    await tx.query(
                        `INSERT INTO accounting_idempotency (
                            ledger_book_id, idempotency_key, source_system, source_event_id,
                            journal_id, event_type, content_hash
                         ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                        [journal.book.bookId, journal.idempotencyKey, journal.source.system,
                            journal.source.eventId, journal.journalId, journal.eventType, expectedHash]
                    );

                    await tx.query(
                        `INSERT INTO accounting_outbox (
                            outbox_id, ledger_book_id, journal_id, event_type, payload
                         ) VALUES ($1,$2,$3,$4,$5::jsonb)`,
                        [makeOutboxId(journal.book.bookId, journal.journalId), journal.book.bookId,
                            journal.journalId, OUTBOX_EVENT, JSON.stringify(buildOutboxPayload(journal))]
                    );

                    // The journal, idempotency row, outbox event and
                    // rebuildable projection commit as one unit. The book row
                    // is already locked above, so concurrent fills cannot lose
                    // projection increments across workers/processes.
                    const chartResult = await tx.query(
                        `SELECT ledger_account_id, ledger_book_id, account_type, category, name,
                                currency, asset_id, instrument_id, normal_side, denomination_key
                           FROM ledger_accounts
                          WHERE ledger_book_id = $1
                          ORDER BY ledger_account_id`,
                        [journal.book.bookId]
                    );
                    const projectionResult = await tx.query(
                        `SELECT balances
                           FROM accounting_balance_projections
                          WHERE ledger_book_id = $1
                          FOR UPDATE`,
                        [journal.book.bookId]
                    );
                    const projection = applyJournalToProjection({
                        projection: projectionResult.rows?.[0]?.balances || null,
                        bookId: journal.book.bookId,
                        chart: chartResult.rows.map(mapLedgerAccount),
                        journal,
                    });
                    await tx.query(
                        `INSERT INTO accounting_balance_projections (
                            ledger_book_id, schema_version, journal_count, line_count,
                            balances, last_posted_at, projection_version
                         ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,1)
                         ON CONFLICT (ledger_book_id) DO UPDATE SET
                            schema_version = EXCLUDED.schema_version,
                            journal_count = EXCLUDED.journal_count,
                            line_count = EXCLUDED.line_count,
                            balances = EXCLUDED.balances,
                            last_posted_at = EXCLUDED.last_posted_at,
                            projection_version = accounting_balance_projections.projection_version + 1,
                            rebuilt_at = NOW()`,
                        [journal.book.bookId, projection.schemaVersion, projection.journalCount,
                            projection.lineCount, JSON.stringify(projection), journal.postedAt]
                    );

                    return { journal, duplicate: false };
                });
            } catch (error) {
                if (error instanceof AccountingPersistenceError) throw error;
                if (error && error.code === ERROR_CODES.IDEMPOTENCY_CONFLICT) throw error;

                if (isRetryableTransactionError(error) && attempt + 1 < MAX_TRANSACTION_ATTEMPTS) {
                    attempt += 1;
                    continue;
                }

                if (isReplayConstraint(error)) {
                    try {
                        const persisted = await resolvePersistedCandidate(postgres, journal);
                        if (persisted) return persisted;
                    } catch (resolutionError) {
                        if (resolutionError instanceof AccountingPersistenceError
                            || (resolutionError && resolutionError.code === ERROR_CODES.IDEMPOTENCY_CONFLICT)) {
                            throw resolutionError;
                        }
                        throw translatePersistenceError(resolutionError);
                    }
                }

                throw translatePersistenceError(error);
            }
        }
    }

    async function listCashMovementsForBook({ bookId, limit = 50 } = {}) {
        const resolvedBookId = String(bookId || "").trim();
        const safeLimit = Number(limit);
        if (!resolvedBookId) return [];
        if (!Number.isInteger(safeLimit) || safeLimit < 1 || safeLimit > 100) {
            throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                "Cash movement history limit must be an integer between 1 and 100.", { limit });
        }
        const headers = await postgres.query(
            headerSelect(
                "j.ledger_book_id = $1 AND j.event_type IN ('DEPOSIT', 'WITHDRAWAL') ORDER BY j.posted_at DESC, j.journal_id DESC",
                false
            ) + " LIMIT $2",
            [resolvedBookId, safeLimit]
        );
        if (!headers.rows?.length) return [];
        const journalIds = headers.rows.map((row) => row.journal_id);
        const lineResult = await postgres.query(
            `SELECT journal_line_id, ledger_book_id, journal_id, ledger_account_id,
                    direction, amount, currency, asset_id, quantity, unit_price,
                    lot_id, instrument_id, position_id, position_side, quote_currency,
                    fee_category, tax_category, description, line_index
               FROM accounting_journal_lines
              WHERE ledger_book_id = $1 AND journal_id = ANY($2::text[])
              ORDER BY journal_id, line_index`,
            [resolvedBookId, journalIds]
        );
        const linesByJournal = new Map();
        for (const line of lineResult.rows) {
            if (!linesByJournal.has(line.journal_id)) linesByJournal.set(line.journal_id, []);
            linesByJournal.get(line.journal_id).push(line);
        }
        return headers.rows.map((header) =>
            mapJournal(header, linesByJournal.get(header.journal_id) || []));
    }

    async function getLotsForBook({ bookId, inventoryAccountId } = {}) {
        const resolvedBookId = String(bookId || "").trim();
        const resolvedInventoryAccountId = String(inventoryAccountId || "").trim();
        if (!resolvedBookId || !resolvedInventoryAccountId) return [];
        const headers = await postgres.query(
            headerSelect("j.ledger_book_id = $1 ORDER BY j.posted_at ASC, j.journal_id ASC", false),
            [resolvedBookId]
        );
        const lineResult = await postgres.query(
            `SELECT journal_line_id, ledger_book_id, journal_id, ledger_account_id,
                    direction, amount, currency, asset_id, quantity, unit_price,
                    lot_id, instrument_id, position_id, position_side, quote_currency,
                    fee_category, tax_category, description, line_index
               FROM accounting_journal_lines
              WHERE ledger_book_id = $1
              ORDER BY journal_id, line_index`,
            [resolvedBookId]
        );
        const linesByJournal = new Map();
        for (const line of lineResult.rows) {
            if (!linesByJournal.has(line.journal_id)) linesByJournal.set(line.journal_id, []);
            linesByJournal.get(line.journal_id).push(line);
        }
        const journals = headers.rows.map((header) => mapJournal(header, linesByJournal.get(header.journal_id) || []));
        return deriveLotsFromJournals({ journals, inventoryAccountId: resolvedInventoryAccountId });
    }

    async function upsertPriceObservation({ bookId, instrumentId, price, currency, instrumentMetadata = {}, observedAt, receivedAt, source, status = "FRESH" } = {}) {
        const id = "acc_px_" + crypto.createHash("sha256")
            .update(String(bookId) + "|" + String(instrumentId)).digest("hex");
        const result = await postgres.query(
            `INSERT INTO accounting_valuation_observations (
                observation_id, ledger_book_id, instrument_id, price, quote_currency,
                instrument_metadata, observed_at, received_at, source, status
             ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)
             ON CONFLICT (ledger_book_id, instrument_id) DO UPDATE SET
                price = EXCLUDED.price,
                quote_currency = EXCLUDED.quote_currency,
                instrument_metadata = EXCLUDED.instrument_metadata,
                observed_at = EXCLUDED.observed_at,
                received_at = EXCLUDED.received_at,
                source = EXCLUDED.source,
                status = EXCLUDED.status
             RETURNING observation_id, ledger_book_id, instrument_id, price::text,
                       quote_currency, instrument_metadata, observed_at, source, status`,
            [id, bookId, instrumentId, String(price), String(currency).toUpperCase(),
                JSON.stringify(instrumentMetadata || {}), observedAt, receivedAt || new Date(), source, status]
        );
        const row = result.rows[0];
        return {
            instrumentId: row.instrument_id,
            price: row.price,
            currency: String(row.quote_currency).trim(),
            instrumentMetadata: row.instrument_metadata || {},
            observedAt: new Date(row.observed_at).toISOString(),
            source: row.source,
            status: row.status,
        };
    }

    async function getPriceObservations({ bookId } = {}) {
        const result = await postgres.query(
            `SELECT instrument_id, price::text, quote_currency, instrument_metadata,
                    observed_at, source, status
               FROM accounting_valuation_observations
              WHERE ledger_book_id = $1
              ORDER BY instrument_id`,
            [bookId]
        );
        return result.rows.map((row) => ({
            instrumentId: row.instrument_id,
            price: row.price,
            currency: String(row.quote_currency).trim(),
            instrumentMetadata: row.instrument_metadata || {},
            observedAt: new Date(row.observed_at).toISOString(),
            source: row.source,
            status: row.status,
        }));
    }

    async function upsertFxRateObservation({ bookId, baseCurrency, quoteCurrency, rate, observedAt, receivedAt, source, status = "FRESH" } = {}) {
        const base = String(baseCurrency || "").toUpperCase();
        const quote = String(quoteCurrency || "").toUpperCase();
        const id = "acc_fx_" + crypto.createHash("sha256")
            .update(String(bookId) + "|" + base + "|" + quote).digest("hex");
        const result = await postgres.query(
            `INSERT INTO accounting_fx_rate_observations (
                observation_id, ledger_book_id, base_currency, quote_currency,
                rate, observed_at, received_at, source, status
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (ledger_book_id, base_currency, quote_currency) DO UPDATE SET
                rate = EXCLUDED.rate,
                observed_at = EXCLUDED.observed_at,
                received_at = EXCLUDED.received_at,
                source = EXCLUDED.source,
                status = EXCLUDED.status
             RETURNING base_currency, quote_currency, rate::text, observed_at, source, status`,
            [id, bookId, base, quote, String(rate), observedAt, receivedAt || new Date(), source, status]
        );
        const row = result.rows[0];
        return {
            baseCurrency: String(row.base_currency).trim(),
            quoteCurrency: String(row.quote_currency).trim(),
            rate: row.rate,
            observedAt: new Date(row.observed_at).toISOString(),
            source: row.source,
            status: row.status,
        };
    }

    async function getFxRateObservations({ bookId } = {}) {
        const result = await postgres.query(
            `SELECT base_currency, quote_currency, rate::text, observed_at, source, status
               FROM accounting_fx_rate_observations
              WHERE ledger_book_id = $1
              ORDER BY base_currency, quote_currency`,
            [bookId]
        );
        return result.rows.map((row) => ({
            baseCurrency: String(row.base_currency).trim(),
            quoteCurrency: String(row.quote_currency).trim(),
            rate: row.rate,
            observedAt: new Date(row.observed_at).toISOString(),
            source: row.source,
            status: row.status,
        }));
    }

    async function rebuildProjection(bookId) {
        try {
            return await postgres.withTransaction(async (tx) => {
                const bookResult = await tx.query(
                    `SELECT ledger_book_id FROM ledger_books WHERE ledger_book_id = $1 FOR UPDATE`,
                    [bookId]
                );
                if (bookResult.rowCount === 0) {
                    throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.BOOK_NOT_FOUND,
                        "Cannot rebuild a projection for a missing ledger book.", { bookId });
                }

                const accountResult = await tx.query(
                    `SELECT ledger_account_id, ledger_book_id, account_type, category, name,
                            currency, asset_id, instrument_id, normal_side, denomination_key
                       FROM ledger_accounts WHERE ledger_book_id = $1
                      ORDER BY ledger_account_id`,
                    [bookId]
                );
                const chart = accountResult.rows.map(mapLedgerAccount);
                if (chart.length === 0) {
                    throw new AccountingPersistenceError(PERSISTENCE_ERROR_CODES.DATA_INVALID,
                        "Cannot rebuild a projection without a ledger chart.", { bookId });
                }

                const headers = await tx.query(
                    headerSelect("j.ledger_book_id = $1 ORDER BY j.posted_at ASC, j.journal_id ASC", false),
                    [bookId]
                );
                const lineResult = await tx.query(
                    `SELECT journal_line_id, ledger_book_id, journal_id, ledger_account_id,
                            direction, amount, currency, asset_id, quantity, unit_price,
                            lot_id, instrument_id, position_id, position_side, quote_currency,
                            fee_category, tax_category, description, line_index
                       FROM accounting_journal_lines WHERE ledger_book_id = $1
                      ORDER BY journal_id, line_index`,
                    [bookId]
                );
                const linesByJournal = new Map();
                for (const line of lineResult.rows) {
                    if (!linesByJournal.has(line.journal_id)) linesByJournal.set(line.journal_id, []);
                    linesByJournal.get(line.journal_id).push(line);
                }
                const journals = headers.rows.map((header) =>
                    mapJournal(header, linesByJournal.get(header.journal_id) || []));
                const projection = projectBalances({ bookId, chart, journals });
                const lastPostedAt = headers.rows.length
                    ? headers.rows[headers.rows.length - 1].posted_at
                    : null;

                await tx.query(
                    `INSERT INTO accounting_balance_projections (
                        ledger_book_id, schema_version, journal_count, line_count,
                        balances, last_posted_at, projection_version
                     ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,1)
                     ON CONFLICT (ledger_book_id) DO UPDATE SET
                        schema_version = EXCLUDED.schema_version,
                        journal_count = EXCLUDED.journal_count,
                        line_count = EXCLUDED.line_count,
                        balances = EXCLUDED.balances,
                        last_posted_at = EXCLUDED.last_posted_at,
                        projection_version = accounting_balance_projections.projection_version + 1,
                        rebuilt_at = NOW()`,
                    [bookId, projection.schemaVersion, projection.journalCount, projection.lineCount,
                        JSON.stringify(projection), lastPostedAt]
                );
                return projection;
            });
        } catch (error) {
            if (error instanceof AccountingPersistenceError) throw error;
            throw translatePersistenceError(error);
        }
    }

    return Object.freeze({
        createBook,
        ensureBook,
        findBookByTradingAccount,
        findBookByBacktestRun,
        getBookSnapshot,
        getBacktestSnapshot,
        createChart,
        ensureChart,
        findByIdempotencyKey,
        insert,
        listCashMovementsForBook,
        getLotsForBook,
        upsertPriceObservation,
        getPriceObservations,
        upsertFxRateObservation,
        getFxRateObservations,
        rebuildProjection,
    });
}

module.exports = {
    OUTBOX_EVENT,
    createAccountingPostgresRepository,
};
