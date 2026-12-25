"use strict";

const { createAccountingExecutionInboxRepository, hashPayload } = require("../../engine/adapters/accounting/postgres/executionInboxRepository");

function event(overrides = {}) {
    return {
        userId: "user-test",
        tradingAccountId: "cx_pap_test",
        mode: "PAPER",
        sourceSystem: "PAPER",
        sourceEventId: "fill-1",
        quantity: "1",
        price: "1.1",
        receivedAt: "2026-12-24T09:00:00.000Z",
        eventTime: "2026-12-24T08:59:59.000Z",
        ...overrides,
    };
}

describe("accounting execution inbox retry and dead-letter contract", () => {
    test("payload identity excludes ingestion timestamps but includes economic changes", () => {
        expect(hashPayload(event())).toBe(hashPayload(event({
            receivedAt: "2026-12-24T10:00:00.000Z",
            eventTime: "2026-12-24T09:59:59.000Z",
        })));
        expect(hashPayload(event())).not.toBe(hashPayload(event({ price: "1.2" })));
    });

    test("claims only retryable rows and increments attempts with a lease", async () => {
        const calls = [];
        const postgres = {
            withTransaction: jest.fn(async (fn) => fn({
                query: jest.fn(async (sql, params) => {
                    calls.push({ sql, params });
                    if (sql.includes("SELECT inbox_id")) return { rowCount: 1, rows: [{ inbox_id: "inbox-1" }] };
                    if (sql.includes("RETURNING inbox_id, payload, attempts, max_attempts")) {
                        return { rowCount: 1, rows: [{ inbox_id: "inbox-1", payload: event(), attempts: 2, max_attempts: 5 }] };
                    }
                    return { rowCount: 0, rows: [] };
                }),
            })),
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres });
        const claimed = await inbox.claimPending(10);
        expect(claimed).toMatchObject([{ inboxId: "inbox-1", attempts: 2, maxAttempts: 5 }]);
        expect(calls[1].sql).toContain("dead_letter_at IS NULL");
        expect(calls[1].sql).toContain("attempts < max_attempts");
        expect(calls[2].sql).toContain("attempts = attempts + 1");
        expect(calls[2].sql).toContain("lease_expires_at");
    });

    test("records failed attempts and marks the final permitted attempt dead-lettered", async () => {
        let statement = "";
        const postgres = {
            query: jest.fn(async (sql) => {
                statement = sql;
                return {
                    rowCount: 1,
                    rows: [{
                        inbox_id: "inbox-1",
                        status: "FAILED",
                        attempts: 5,
                        max_attempts: 5,
                        dead_letter_at: "2026-12-24T09:00:00.000Z",
                        dead_letter_reason: "BROKER_REJECTED",
                    }],
                };
            }),
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres });
        const failed = await inbox.markFailed("inbox-1", "BROKER_REJECTED");
        expect(failed).toMatchObject({ status: "FAILED", attempts: 5, max_attempts: 5 });
        expect(statement).toContain("attempt_history = attempt_history || jsonb_build_array");
        expect(statement).toContain("dead_letter_at = CASE WHEN attempts >= max_attempts");
    });

    test("admin replay resets the retry window but preserves the audit history", async () => {
        let statement = "";
        const postgres = {
            query: jest.fn(async (sql) => {
                statement = sql;
                return { rowCount: 1, rows: [{ inbox_id: "inbox-1", status: "PENDING", replay_count: 1 }] };
            }),
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres });
        const replay = await inbox.requestReplay({
            inboxId: "inbox-1",
            requestedBy: "admin-user",
            reason: "Corrected instrument metadata",
        });
        expect(replay).toMatchObject({ inbox_id: "inbox-1", status: "PENDING", replay_count: 1 });
        expect(statement).toContain("attempts = 0");
        expect(statement).toContain("replay_count = replay_count + 1");
        expect(statement).toContain("replay_requested_by = $2");
        expect(statement).toContain("WHERE inbox_id = $1 AND dead_letter_at IS NOT NULL");
    });

    test("reports dead-letter rows separately from retryable failures", async () => {
        const postgres = {
            query: jest.fn(async () => ({
                rows: [
                    { status: "FAILED", count: 4, dead_letter_count: 2 },
                    { status: "PENDING", count: 3, dead_letter_count: 0 },
                ],
            })),
        };
        const inbox = createAccountingExecutionInboxRepository({ postgres });
        expect(await inbox.getStats()).toEqual({
            pending: 3, processing: 0, posted: 0, failed: 4, deadLetter: 2,
        });
    });
});