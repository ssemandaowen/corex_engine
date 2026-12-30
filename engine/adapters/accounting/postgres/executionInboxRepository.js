"use strict";

const crypto = require("crypto");
const defaultPostgres = require("../../../services/postgres");

function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === "object") {
        return Object.keys(value).sort().reduce((result, key) => {
            result[key] = stableValue(value[key]);
            return result;
        }, {});
    }
    return value;
}

function stableJson(value) {
    return JSON.stringify(stableValue(value));
}

function hashPayload(payload) {
    // Receipt and fallback event timestamps are ingestion metadata, not part of
    // the source fill's immutable economic identity. A redelivery must hash the
    // same even when it arrives in a later process/clock tick.
    const sourceEvent = { ...payload };
    delete sourceEvent.receivedAt;
    delete sourceEvent.eventTime;
    return crypto.createHash("sha256").update(stableJson(sourceEvent), "utf8").digest("hex");
}

function createAccountingExecutionInboxRepository(options = {}) {
    const postgres = options.postgres || defaultPostgres;
    const maxAttempts = Number(options.maxAttempts ?? 8);
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
        throw new TypeError("ACCOUNTING_INBOX_MAX_ATTEMPTS_INVALID");
    }

    async function enqueue(event) {
        const payloadHash = hashPayload(event);
        const inboxId = "acc_in_" + crypto.createHash("sha256")
            .update([event.tradingAccountId, event.mode, event.sourceSystem, event.sourceEventId].join("\u0000"))
            .digest("hex");
        await postgres.query(
            `INSERT INTO accounting_execution_inbox (
                inbox_id, user_id, trading_account_id, mode, source_system,
                source_event_id, payload, payload_hash
             ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
             ON CONFLICT (trading_account_id, mode, source_system, source_event_id) DO NOTHING`,
            [inboxId, event.userId, event.tradingAccountId, event.mode, event.sourceSystem,
                event.sourceEventId, JSON.stringify(event), payloadHash]
        );
        const result = await postgres.query(
            `SELECT inbox_id, payload_hash, status, posted_journal_id, attempts
               FROM accounting_execution_inbox
              WHERE trading_account_id = $1 AND mode = $2
                AND source_system = $3 AND source_event_id = $4`,
            [event.tradingAccountId, event.mode, event.sourceSystem, event.sourceEventId]
        );
        const row = result.rows[0];
        if (!row) throw new Error("ACCOUNTING_INBOX_ENQUEUE_FAILED");
        if (row.payload_hash !== payloadHash) {
            const error = new Error("ACCOUNTING_EXECUTION_EVENT_CONFLICT");
            error.code = "ACCOUNTING_EXECUTION_EVENT_CONFLICT";
            throw error;
        }
        return row;
    }

    async function claimPending(limit = 25) {
        return postgres.withTransaction(async (tx) => {
            await tx.query(
                `UPDATE accounting_execution_inbox
                    SET status = CASE WHEN attempts >= $1 THEN 'BLOCKED' ELSE 'FAILED' END,
                        lease_expires_at = NULL, available_at = NOW(),
                        last_error_code = COALESCE(last_error_code, 'PROCESSING_LEASE_EXPIRED')
                  WHERE status = 'PROCESSING' AND lease_expires_at < NOW()`,
                [maxAttempts]
            );
            const selected = await tx.query(
                `SELECT candidate.inbox_id
                   FROM accounting_execution_inbox candidate
                  WHERE candidate.status IN ('PENDING', 'FAILED')
                    AND candidate.available_at <= NOW()
                    AND NOT EXISTS (
                        SELECT 1
                          FROM accounting_execution_inbox earlier
                         WHERE earlier.trading_account_id = candidate.trading_account_id
                           AND earlier.mode = candidate.mode
                           AND earlier.status <> 'POSTED'
                           AND (earlier.received_at < candidate.received_at OR
                                (earlier.received_at = candidate.received_at AND earlier.inbox_id < candidate.inbox_id))
                    )
                  ORDER BY candidate.received_at ASC, candidate.inbox_id ASC
                  LIMIT $1
                  FOR UPDATE OF candidate SKIP LOCKED`,
                [Math.max(1, Math.min(100, Number(limit) || 25))]
            );
            if (!selected.rowCount) return [];
            const ids = selected.rows.map((row) => row.inbox_id);
            const claimed = await tx.query(
                `UPDATE accounting_execution_inbox
                    SET status = 'PROCESSING', attempts = attempts + 1,
                        lease_expires_at = NOW() + INTERVAL '60 seconds'
                  WHERE inbox_id = ANY($1::text[])
                  RETURNING inbox_id, payload, attempts`,
                [ids]
            );
            return claimed.rows.map((row) => ({
                inboxId: row.inbox_id,
                payload: row.payload,
                attempts: Number(row.attempts),
            }));
        });
    }

    async function markPosted(inboxId, journalId) {
        const result = await postgres.query(
            `UPDATE accounting_execution_inbox
                SET status = 'POSTED', posted_journal_id = $2,
                    processed_at = NOW(), lease_expires_at = NULL, last_error_code = NULL
              WHERE inbox_id = $1 AND status IN ('PROCESSING', 'POSTED')
              RETURNING inbox_id, status, posted_journal_id`,
            [inboxId, journalId]
        );
        if (!result.rowCount) throw new Error("ACCOUNTING_INBOX_POST_ACK_FAILED");
        return result.rows[0];
    }

    async function markFailed(inboxId, errorCode) {
        const safeCode = String(errorCode || "ACCOUNTING_POST_FAILED").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 120);
        const result = await postgres.query(
            `UPDATE accounting_execution_inbox
                SET status = CASE WHEN attempts >= $3 THEN 'BLOCKED' ELSE 'FAILED' END,
                    available_at = CASE WHEN attempts >= $3 THEN NOW() ELSE NOW() +
                        (LEAST(300, POWER(2, LEAST(attempts, 8)))::text || ' seconds')::interval END,
                    lease_expires_at = NULL, last_error_code = $2
              WHERE inbox_id = $1 AND status = 'PROCESSING'
              RETURNING inbox_id, status, attempts, available_at`,
            [inboxId, safeCode, maxAttempts]
        );
        return result.rows[0] || null;
    }

    async function getStats() {
        const result = await postgres.query(
            `SELECT status, COUNT(*)::int AS count
               FROM accounting_execution_inbox
              GROUP BY status ORDER BY status`
        );
        return result.rows.reduce((stats, row) => {
            stats[row.status.toLowerCase()] = Number(row.count);
            return stats;
        }, { pending: 0, processing: 0, posted: 0, failed: 0, blocked: 0 });
    }

    return Object.freeze({ enqueue, claimPending, markPosted, markFailed, getStats });
}

module.exports = { createAccountingExecutionInboxRepository, hashPayload };
