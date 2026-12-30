"use strict";

/**
 * Socket_X durable inbox + job-queue behaviour against real PostgreSQL.
 *
 * The convergence claim in `plans/tasks/SOCKET-X-FULL-IMPLEMENTATION.md` is that
 * duplicate protection survives a process restart because it lives in
 * `corex_jobs` (advisory lock + persisted `inbox.idempotencyKey`), and that a
 * command whose worker died stays `RECONCILIATION_REQUIRED` instead of being
 * silently re-executed.
 *
 * Unit tests pin the orchestration; this suite pins the actual SQL. It is
 * skipped unless a disposable database is supplied:
 *
 *   COREX_JOB_TEST_DATABASE_URL=postgres://user:pass@host:5432/corex_jobtest \
 *     npx jest test/socketXJobDurability.postgres.test.js --runInBand
 *
 * Never point this at a production database: the suite creates and deletes its
 * own user/job rows.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const connectionString = process.env.COREX_JOB_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;

const TEST_USER = `jobtest_${crypto.randomUUID()}`;
const TEST_EMAIL = `${TEST_USER}@example.invalid`;
const TEST_ACCOUNT = "cx_pap_01HZX89K329RVTNABCDEF1234";
const TEST_RUNTIME = `${TEST_USER}::Alpha::EURUSD::PAPER`;

const JOBS_MIGRATION = path.join(__dirname, "..", "db", "migrations", "013_jobs_queue.sql");

function envelope(messageId) {
    return {
        schemaVersion: "2.0",
        kind: "command",
        operation: "socketx.command",
        messageId,
        correlationId: `corr-${messageId}`,
        runtimeId: TEST_RUNTIME,
        mode: "paper",
        scope: { accountId: TEST_ACCOUNT, runtimeId: TEST_RUNTIME },
        type: "command",
        timestamp: new Date().toISOString(),
        payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
    };
}

describePostgres("Socket_X durable command inbox (real PostgreSQL)", () => {
    let db;
    let jobQueue;
    let SocketXInbox;
    let originalDatabaseUrl;

    beforeAll(async () => {
        originalDatabaseUrl = process.env.DATABASE_URL;
        process.env.DATABASE_URL = connectionString;

        db = require("../engine/services/postgres");
        jobQueue = require("../engine/services/jobQueue");
        ({ SocketXInbox } = require("../packages/corex-gateway/src/socketx/SocketXInbox"));

        // Self-provision from the real migration DDL so the suite also works
        // against an empty disposable database.
        await db.query(
            `CREATE TABLE IF NOT EXISTS users (
               id TEXT PRIMARY KEY,
               email TEXT NOT NULL UNIQUE,
               name TEXT NOT NULL,
               role TEXT NOT NULL DEFAULT 'user',
               status TEXT NOT NULL DEFAULT 'active',
               password_hash TEXT NOT NULL,
               created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
               updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
             )`
        );
        await db.query(fs.readFileSync(JOBS_MIGRATION, "utf8"));
        await db.query(
            `INSERT INTO users (id, email, name, password_hash)
             VALUES ($1, $2, 'Job Durability Test', 'not-a-real-hash')
             ON CONFLICT (id) DO NOTHING`,
            [TEST_USER, TEST_EMAIL]
        );
    });

    afterAll(async () => {
        if (db) {
            try {
                await db.query("DELETE FROM corex_jobs WHERE user_id = $1", [TEST_USER]);
                await db.query("DELETE FROM users WHERE id = $1", [TEST_USER]);
            } catch {
                // best-effort cleanup of a disposable database
            }
            await db.close();
        }
        if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalDatabaseUrl;
    });

    test("a duplicate messageId resolves to the same persisted job after a restart", async () => {
        const messageId = `dup-${crypto.randomUUID()}`;
        const submit = (inbox) => inbox.submit({
            accountId: TEST_ACCOUNT,
            userId: TEST_USER,
            runtimeId: TEST_RUNTIME,
            messageId,
            envelope: envelope(messageId),
        });

        const first = await submit(new SocketXInbox({ jobQueue }));
        expect(first.duplicate).toBe(false);
        expect(first.job.status).toBe("queued");

        // Simulate a process restart: discard the connection pool entirely, then
        // build a fresh inbox against a brand-new connection.
        await db.close();
        const second = await submit(new SocketXInbox({ jobQueue }));

        expect(second.duplicate).toBe(true);
        expect(second.job.id).toBe(first.job.id);
        expect(second.idempotencyKey).toBe(first.idempotencyKey);

        const { rows } = await db.query(
            `SELECT id
               FROM corex_jobs
              WHERE type = 'socketx.command'
                AND user_id = $1
                AND payload #>> ARRAY['inbox', 'idempotencyKey'] = $2`,
            [TEST_USER, first.idempotencyKey]
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].id).toBe(first.job.id);
    });

    test("a stale running socketx command becomes RECONCILIATION_REQUIRED instead of being re-executed", async () => {
        const messageId = `stale-${crypto.randomUUID()}`;
        const inbox = new SocketXInbox({ jobQueue });
        const { job } = await inbox.submit({
            accountId: TEST_ACCOUNT,
            userId: TEST_USER,
            runtimeId: TEST_RUNTIME,
            messageId,
            envelope: envelope(messageId),
        });

        // claimNext is queue-wide, so drain until this job is the one claimed.
        let claimed = null;
        for (let i = 0; i < 25 && !claimed; i++) {
            const next = await jobQueue.claimNext({ workerId: "worker-before-crash", types: ["socketx.command"] });
            if (!next) break;
            if (next.id === job.id) claimed = next;
        }
        expect(claimed).not.toBeNull();
        expect(claimed.status).toBe("running");

        // The worker dies without completing the job; its lock ages out.
        await db.query(
            `UPDATE corex_jobs
                SET locked_at = NOW() - INTERVAL '30 minutes',
                    updated_at = NOW()
              WHERE id = $1`,
            [job.id]
        );

        const reconciled = await jobQueue.requeueStaleRunningJobs({ staleMs: 60_000, limit: 100 });
        expect(reconciled.reconciliationRequired).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    operationId: job.id,
                    operationStatus: "RECONCILIATION_REQUIRED",
                    reasonCode: "SOCKETX_EXECUTION_OUTCOME_UNKNOWN",
                    accountId: TEST_ACCOUNT,
                    userId: TEST_USER,
                    runtimeId: TEST_RUNTIME,
                    messageId,
                }),
            ])
        );

        const row = await jobQueue.getJob({ id: job.id, userId: TEST_USER });
        expect(row.status).toBe("failed");
        expect(row.error).toBe("SOCKETX_EXECUTION_OUTCOME_UNKNOWN");
        expect(row.result).toMatchObject({
            operationStatus: "RECONCILIATION_REQUIRED",
            operationId: job.id,
            messageId,
        });

        // Restart view: the operation is queryable and honest about its state.
        const operation = await new SocketXInbox({ jobQueue }).getOperationStatus({
            accountId: TEST_ACCOUNT,
            userId: TEST_USER,
            messageId,
        });
        expect(operation).toMatchObject({
            operationId: job.id,
            status: "RECONCILIATION_REQUIRED",
            jobStatus: "failed",
            messageId,
        });

        // And it is never handed to a restarted worker.
        const reclaimed = await jobQueue.claimNext({ workerId: "worker-after-restart", types: ["socketx.command"] });
        expect(reclaimed).toBeNull();
    });

    test("concurrent duplicate submissions still persist exactly one job", async () => {
        const messageId = `race-${crypto.randomUUID()}`;
        const submit = () => new SocketXInbox({ jobQueue }).submit({
            accountId: TEST_ACCOUNT,
            userId: TEST_USER,
            runtimeId: TEST_RUNTIME,
            messageId,
            envelope: envelope(messageId),
        });

        const results = await Promise.all([submit(), submit(), submit(), submit()]);
        const ids = new Set(results.map((result) => result.job.id));

        expect(ids.size).toBe(1);
        expect(results.filter((result) => result.duplicate === false)).toHaveLength(1);
    });
});
