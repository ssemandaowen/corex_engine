"use strict";

const crypto = require("crypto");
const { Pool } = require("pg");
const { createAccountingPostgresRepository } = require("../../engine/adapters/accounting/postgres/repository");
const { createAccountingExecutionInboxRepository } = require("../../engine/adapters/accounting/postgres/executionInboxRepository");
const { createAccountingExecutionAdapter } = require("../../engine/adapters/accounting/execution/adapter");

const connectionString = process.env.COREX_ACCOUNTING_TEST_DATABASE_URL;
const runId = crypto.randomUUID().replace(/-/g, "");
const describePostgres = connectionString ? describe : describe.skip;

describePostgres("ACCOUNTING-A4 real PostgreSQL execution ingestion", () => {
    let pool;
    let repository;
    let inbox;
    let adapter;
    let userId;
    let paperAccountId;
    let liveAccountId;

    function makeFill(overrides = {}) {
        return {
            userId,
            accountId: paperAccountId,
            tradingAccountId: paperAccountId,
            runtimeId: "a4-paper-runtime",
            mode: "PAPER",
            environment: "PAPER",
            symbol: "EURUSD",
            side: "BUY",
            quantity: "1000.00000000",
            price: "1.08500000",
            commission: "0.25",
            executionId: "paper-execution-" + runId,
            orderId: "paper-order-" + runId,
            initialCash: "10000.00",
            accountCurrency: "USD",
            timestamp: "2026-12-12T08:00:00.000Z",
            ...overrides,
        };
    }

    beforeAll(async () => {
        const url = new URL(connectionString);
        const databaseName = url.pathname.replace(/^\//, "");
        if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
            || !databaseName.startsWith("corex_accounting_a4_test_")) {
            throw new Error("Refusing A4 PostgreSQL integration outside a local disposable A4 test database.");
        }
        pool = new Pool({ connectionString, max: 8 });
        const postgres = {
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
        };
        repository = createAccountingPostgresRepository({ postgres });
        inbox = createAccountingExecutionInboxRepository({ postgres });
        adapter = createAccountingExecutionAdapter({
            repository,
            inbox,
            autoDrainOnEnqueue: false,
            clock: () => new Date("2026-12-12T08:01:00.000Z"),
            logger: { info() {}, warn() {}, error() {} },
        });

        userId = "a4_test_" + runId;
        paperAccountId = "cx_pap_" + runId.slice(0, 24);
        liveAccountId = "cx_liv_" + runId.slice(0, 24);
        await pool.query(
            "INSERT INTO users (id, email, name, role, status, password_hash) VALUES ($1, $2, 'A4 Integration', 'user', 'active', 'integration-only')",
            [userId, userId + "@test.local"]
        );
        await pool.query(
            "INSERT INTO trading_accounts (account_id, user_id, type, label, status) VALUES ($1, $2, 'paper', 'A4 paper test', 'active')",
            [paperAccountId, userId]
        );
        await pool.query(
            "INSERT INTO trading_accounts (account_id, user_id, type, label, status) VALUES ($1, $2, 'live', 'A4 live test', 'active')",
            [liveAccountId, userId]
        );
    });

    afterAll(async () => {
        adapter?.stop();
        if (pool) await pool.end();
    });

    test("durably queues, posts and acknowledges a PAPER fill exactly once", async () => {
        const event = makeFill();
        const accepted = await adapter.handleFill(event);
        expect(accepted.accepted).toBe(true);

        const queued = await pool.query(
            "SELECT status, attempts, source_event_id FROM accounting_execution_inbox WHERE inbox_id = $1",
            [accepted.inboxId]
        );
        expect(queued.rows[0]).toMatchObject({
            status: "PENDING",
            attempts: 0,
            source_event_id: event.executionId,
        });

        const drained = await adapter.drainPending(10);
        expect(drained.processed).toBeGreaterThanOrEqual(1);

        const inboxRow = await pool.query(
            "SELECT status, posted_journal_id, attempts FROM accounting_execution_inbox WHERE inbox_id = $1",
            [accepted.inboxId]
        );
        expect(inboxRow.rows[0].status).toBe("POSTED");
        expect(inboxRow.rows[0].posted_journal_id).toBeTruthy();
        expect(Number(inboxRow.rows[0].attempts)).toBe(1);

        const journals = await pool.query(
            "SELECT event_type, source_system, source_event_id FROM accounting_journals WHERE trading_account_id = $1 ORDER BY event_type",
            [paperAccountId]
        );
        expect(journals.rows).toHaveLength(2);
        expect(journals.rows.map((row) => row.event_type).sort()).toEqual(["OPENING_BALANCE", "TRADE_FILL"]);
        expect(journals.rows.find((row) => row.event_type === "TRADE_FILL")).toMatchObject({
            source_system: "PAPER",
            source_event_id: event.executionId,
        });

        const unvalued = await adapter.getAccountSnapshot({
            userId,
            tradingAccountId: paperAccountId,
            mode: "PAPER",
            leverage: "100",
        });
        expect(unvalued.balance).toBe("8914.75");
        expect(unvalued.equity).toBeNull();
        expect(unvalued.valuationStatus).toBe("MISSING");

        const valued = await adapter.updatePriceObservation({
            userId,
            tradingAccountId: paperAccountId,
            mode: "PAPER",
            instrumentId: "fx:EURUSD",
            price: "1.085",
            currency: "USD",
            observedAt: "2026-12-12T08:02:00.000Z",
            source: "a4-integration-feed",
            leverage: "100",
        });
        expect(valued.positions.EURUSD).toMatchObject({
            side: "long",
            quantity: "1000",
            marketValue: "1085",
        });
        expect(valued.equity).toBe("9999.75");
        expect(valued.usedMargin).toBe("10.85");
        expect(valued.valuationStatus).toBe("FRESH");
    });

    test("duplicate delivery returns the same inbox row; conflicting content is rejected", async () => {
        const event = makeFill({
            executionId: "paper-replay-" + runId,
            orderId: "paper-replay-order-" + runId,
        });
        const first = await adapter.handleFill(event);
        const replay = await adapter.handleFill(event);
        expect(replay.inboxId).toBe(first.inboxId);

        await expect(adapter.handleFill({ ...event, price: "1.08600000" }))
            .rejects.toMatchObject({ code: "ACCOUNTING_EXECUTION_EVENT_CONFLICT" });

        await adapter.drainPending(10);
        const count = await pool.query(
            "SELECT COUNT(*)::int AS count FROM accounting_journals WHERE trading_account_id = $1 AND execution_id = $2",
            [paperAccountId, event.executionId]
        );
        expect(count.rows[0].count).toBe(1);
    });

    test("recovers an inbox acknowledgement failure without duplicating a committed journal", async () => {
        const flakyInbox = {
            ...inbox,
            markPosted: jest.fn()
                .mockRejectedValueOnce(new Error("SIMULATED_INBOX_ACK_FAILURE"))
                .mockImplementation((...args) => inbox.markPosted(...args)),
        };
        const retryAdapter = createAccountingExecutionAdapter({
            repository,
            inbox: flakyInbox,
            autoDrainOnEnqueue: false,
            clock: () => new Date("2026-12-12T08:01:00.000Z"),
        });
        const event = makeFill({
            executionId: "paper-ack-retry-" + runId,
            orderId: "paper-ack-retry-order-" + runId,
        });
        const accepted = await retryAdapter.handleFill(event);
        const firstAttempt = await retryAdapter.drainPending(10);
        expect(firstAttempt.results.some((item) => item.status === "FAILED_RETRYABLE")).toBe(true);

        const journalBeforeRetry = await pool.query(
            "SELECT COUNT(*)::int AS count FROM accounting_journals WHERE trading_account_id = $1 AND execution_id = $2",
            [paperAccountId, event.executionId]
        );
        expect(journalBeforeRetry.rows[0].count).toBe(1);

        await pool.query("UPDATE accounting_execution_inbox SET available_at = NOW() WHERE inbox_id = $1", [accepted.inboxId]);
        await retryAdapter.drainPending(10);
        const inboxRow = await pool.query("SELECT status FROM accounting_execution_inbox WHERE inbox_id = $1", [accepted.inboxId]);
        expect(inboxRow.rows[0].status).toBe("POSTED");
        const journalAfterRetry = await pool.query(
            "SELECT COUNT(*)::int AS count FROM accounting_journals WHERE trading_account_id = $1 AND execution_id = $2",
            [paperAccountId, event.executionId]
        );
        expect(journalAfterRetry.rows[0].count).toBe(1);
    });

    test("inbox rejects cross-user account claims and preserves immutable source evidence", async () => {
        await expect(adapter.handleFill(makeFill({
            userId: userId + "_not_owner",
            executionId: "paper-wrong-owner-" + runId,
            orderId: "paper-wrong-owner-order-" + runId,
        }))).rejects.toMatchObject({ code: "23514" });

        const accepted = await adapter.handleFill(makeFill({
            executionId: "paper-immutable-evidence-" + runId,
            orderId: "paper-immutable-order-" + runId,
        }));
        await expect(pool.query(
            "UPDATE accounting_execution_inbox SET payload = payload || jsonb_build_object('price', '9.99') WHERE inbox_id = $1",
            [accepted.inboxId]
        )).rejects.toMatchObject({ code: "23514" });
    });

    test("concurrent workers claim disjoint inbox rows with SKIP LOCKED", async () => {
        await adapter.handleFill(makeFill({
            executionId: "paper-claim-a-" + runId,
            orderId: "paper-claim-order-a-" + runId,
        }));
        await adapter.handleFill(makeFill({
            executionId: "paper-claim-b-" + runId,
            orderId: "paper-claim-order-b-" + runId,
        }));

        const [first, second] = await Promise.all([
            inbox.claimPending(1),
            inbox.claimPending(1),
        ]);
        expect(first).toHaveLength(1);
        expect(second).toHaveLength(1);
        expect(first[0].inboxId).not.toBe(second[0].inboxId);
        await Promise.all([
            inbox.markFailed(first[0].inboxId, "INTEGRATION_TEST_RELEASE"),
            inbox.markFailed(second[0].inboxId, "INTEGRATION_TEST_RELEASE"),
        ]);
    });

    test("blocks an account queue after bounded retries and holds later fills", async () => {
        const retryAccountId = "cx_pap_" + crypto.randomUUID().replace(/-/g, "").slice(0, 24);
        await pool.query(
            "INSERT INTO trading_accounts (account_id, user_id, type, label, status) VALUES ($1, $2, 'paper', 'A5 retry test', 'active')",
            [retryAccountId, userId]
        );
        const retryFill = (overrides = {}) => makeFill({ accountId: retryAccountId, tradingAccountId: retryAccountId, ...overrides });
        const limitedInbox = createAccountingExecutionInboxRepository({ postgres: {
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
        }, maxAttempts: 2 });
        const limitedAdapter = createAccountingExecutionAdapter({
            repository,
            inbox: limitedInbox,
            autoDrainOnEnqueue: false,
            clock: () => new Date("2026-12-12T08:01:00.000Z"),
        });
        const blocked = await limitedAdapter.handleFill(retryFill({
            symbol: "XAUUSD",
            executionId: "paper-blocked-" + runId,
            orderId: "paper-blocked-order-" + runId,
        }));
        await limitedAdapter.drainPending(1);
        await pool.query("UPDATE accounting_execution_inbox SET available_at = NOW() WHERE inbox_id = $1", [blocked.inboxId]);
        const finalAttempt = await limitedAdapter.drainPending(1);
        expect(finalAttempt.results[0].status).toBe("BLOCKED");

        const blockedRow = await pool.query(
            "SELECT status, attempts FROM accounting_execution_inbox WHERE inbox_id = $1",
            [blocked.inboxId]
        );
        expect(blockedRow.rows[0].status).toBe("BLOCKED");
        expect(Number(blockedRow.rows[0].attempts)).toBe(2);

        const later = await limitedAdapter.handleFill(retryFill({
            executionId: "paper-after-blocked-" + runId,
            orderId: "paper-after-blocked-order-" + runId,
        }));
        expect(await limitedInbox.claimPending(10)).toEqual([]);
        expect(later.status).toBe("PENDING");
    });

    test("failed instrument resolution retains the event with retry metadata", async () => {
        const event = makeFill({
            symbol: "XAUUSD",
            executionId: "paper-unresolved-" + runId,
            orderId: "paper-unresolved-order-" + runId,
        });
        const accepted = await adapter.handleFill(event);
        const result = await adapter.drainPending(10);
        expect(result.processed).toBeGreaterThanOrEqual(1);

        const row = await pool.query(
            "SELECT status, attempts, last_error_code FROM accounting_execution_inbox WHERE inbox_id = $1",
            [accepted.inboxId]
        );
        expect(row.rows[0].status).toBe("FAILED");
        expect(Number(row.rows[0].attempts)).toBe(1);
        expect(row.rows[0].last_error_code).toBe("ACCOUNTING_INSTRUMENT_METADATA_REQUIRED");
    });

    test("LIVE fills post without fabricating an opening balance", async () => {
        const event = makeFill({
            accountId: liveAccountId,
            tradingAccountId: liveAccountId,
            mode: "LIVE",
            environment: "LIVE",
            executionId: "broker-execution-" + runId,
            orderId: "broker-order-" + runId,
            initialCash: null,
            commission: "0",
            commissionCurrency: null,
        });
        const accepted = await adapter.handleFill(event);
        await adapter.drainPending(10);

        const row = await pool.query(
            "SELECT mode, event_type, source_system FROM accounting_journals WHERE trading_account_id = $1",
            [liveAccountId]
        );
        expect(row.rows).toHaveLength(1);
        expect(row.rows[0]).toEqual({ mode: "LIVE", event_type: "TRADE_FILL", source_system: "BROKER" });

        const inboxRow = await pool.query("SELECT status FROM accounting_execution_inbox WHERE inbox_id = $1", [accepted.inboxId]);
        expect(inboxRow.rows[0].status).toBe("POSTED");
    });

    test("same source identity is isolated by trading account and mode", async () => {
        const event = makeFill({
            executionId: "paper-shared-source-" + runId,
            orderId: "paper-shared-order-" + runId,
        });
        const first = await adapter.handleFill(event);
        const second = await adapter.handleFill({
            ...event,
            accountId: liveAccountId,
            tradingAccountId: liveAccountId,
            mode: "LIVE",
            environment: "LIVE",
            commission: "0",
            initialCash: null,
            executionId: event.executionId,
        });
        expect(first.inboxId).not.toBe(second.inboxId);
    });
});
