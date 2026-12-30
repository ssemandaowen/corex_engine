"use strict";

const { createAccountingExecutionInboxRepository } = require("../../engine/adapters/accounting/postgres/executionInboxRepository");

describe("accounting execution inbox retry fencing", () => {
    test("validates a bounded positive retry limit", () => {
        expect(() => createAccountingExecutionInboxRepository({ postgres: {}, maxAttempts: 0 }))
            .toThrow("ACCOUNTING_INBOX_MAX_ATTEMPTS_INVALID");
        expect(() => createAccountingExecutionInboxRepository({ postgres: {}, maxAttempts: 101 }))
            .toThrow("ACCOUNTING_INBOX_MAX_ATTEMPTS_INVALID");
    });

    test("claims only the oldest unresolved fill per account and fences expired leases", async () => {
        const statements = [];
        const tx = {
            query: jest.fn(async (sql, params) => {
                statements.push({ sql, params });
                if (sql.includes("SELECT candidate.inbox_id")) {
                    return { rowCount: 1, rows: [{ inbox_id: "inbox-first" }] };
                }
                if (sql.includes("RETURNING inbox_id, payload, attempts")) {
                    return { rowCount: 1, rows: [{ inbox_id: "inbox-first", payload: { executionId: "fill-1" }, attempts: 2 }] };
                }
                return { rowCount: 0, rows: [] };
            })
        };
        const postgres = {
            withTransaction: (callback) => callback(tx),
            query: jest.fn()
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres, maxAttempts: 8 });

        const claimed = await inbox.claimPending(10);

        expect(claimed).toEqual([{ inboxId: "inbox-first", payload: { executionId: "fill-1" }, attempts: 2 }]);
        expect(statements[0].sql).toContain("CASE WHEN attempts >= $1 THEN 'BLOCKED'");
        expect(statements[0].params).toEqual([8]);
        expect(statements[1].sql).toContain("NOT EXISTS");
        expect(statements[1].sql).toContain("earlier.status <> 'POSTED'");
        expect(statements[1].sql).toContain("FOR UPDATE OF candidate SKIP LOCKED");
    });

    test("moves an exhausted fill to BLOCKED instead of retrying forever", async () => {
        const postgres = {
            query: jest.fn(async () => ({
                rowCount: 1,
                rows: [{ inbox_id: "inbox-1", status: "BLOCKED", attempts: 8, available_at: new Date() }]
            }))
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres, maxAttempts: 8 });

        const result = await inbox.markFailed("inbox-1", "POST_FAILED");

        expect(result.status).toBe("BLOCKED");
        expect(postgres.query.mock.calls[0][0]).toContain("CASE WHEN attempts >= $3 THEN 'BLOCKED'");
        expect(postgres.query.mock.calls[0][1]).toEqual(["inbox-1", "POST_FAILED", 8]);
    });

    test("reports blocked inbox entries in operational statistics", async () => {
        const postgres = {
            query: jest.fn(async () => ({
                rows: [{ status: "BLOCKED", count: 2 }, { status: "POSTED", count: 4 }]
            }))
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres });

        await expect(inbox.getStats()).resolves.toEqual({
            pending: 0, processing: 0, posted: 4, failed: 0, blocked: 2
        });
    });
});
