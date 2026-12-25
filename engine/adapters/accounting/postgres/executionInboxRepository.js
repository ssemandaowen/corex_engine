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
                    SET status = 'FAILED',
                        lease_expires_at = NULL,
                        available_at = NOW(),
                        last_error_code = COALESCE(last_error_code, 'PROCESSING_LEASE_EXPIRED'),
                        last_attempt_at = NOW(),
                        attempt_history = attempt_history || jsonb_build_array(jsonb_build_object(
                            'attempt', attempts, 'at', NOW(), 'errorCode', 'PROCESSING_LEASE_EXPIRED'
                        )),
                        dead_letter_at = CASE WHEN attempts >= max_attempts THEN NOW() ELSE dead_letter_at END,
                        dead_letter_reason = CASE WHEN attempts >= max_attempts
                            THEN COALESCE(dead_letter_reason, 'PROCESSING_LEASE_EXPIRED')
                            ELSE dead_letter_reason END
                  WHERE status = 'PROCESSING' AND lease_expires_at < NOW()`
            );
            const selected = await tx.query(
                `SELECT inbox_id
                   FROM accounting_execution_inbox
                  WHERE status IN ('PENDING', 'FAILED')
                    AND dead_letter_at IS NULL
                    AND attempts < max_attempts
                    AND available_at <= NOW()
                  ORDER BY received_at ASC, inbox_id ASC
                  LIMIT $1
                  FOR UPDATE SKIP LOCKED`,
                [Math.max(1, Math.min(100, Number(limit) || 25))]
            );
            if (!selected.rowCount) return [];
            const ids = selected.rows.map((row) => row.inbox_id);
            const claimed = await tx.query(
                `UPDATE accounting_execution_inbox
                    SET status = 'PROCESSING',
                        attempts = attempts + 1,
                        last_attempt_at = NOW(),
                        lease_expires_at = NOW() + INTERVAL '60 seconds'
                  WHERE inbox_id = ANY($1::text[])
                    AND dead_letter_at IS NULL
                    AND attempts < max_attempts
                  RETURNING inbox_id, payload, attempts, max_attempts`,
                [ids]
            );
            return claimed.rows.map((row) => ({
                inboxId: row.inbox_id,
                payload: row.payload,
                attempts: Number(row.attempts),
                maxAttempts: Number(row.max_attempts),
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
                SET status = 'FAILED',
                    available_at = CASE WHEN attempts >= max_attempts THEN NOW()
                        ELSE NOW() + (LEAST(300, POWER(2, LEAST(attempts, 8)))::text || ' seconds')::interval END,
                    lease_expires_at = NULL,
                    last_error_code = $2::text,
                    last_attempt_at = NOW(),
                    attempt_history = attempt_history || jsonb_build_array(jsonb_build_object(
                        'attempt', attempts, 'at', NOW(), 'errorCode', $2::text
                    )),
                    dead_letter_at = CASE WHEN attempts >= max_attempts THEN NOW() ELSE NULL END,
                    dead_letter_reason = CASE WHEN attempts >= max_attempts THEN $2::text ELSE NULL END
              WHERE inbox_id = $1 AND status = 'PROCESSING'
              RETURNING inbox_id, status, attempts, max_attempts, available_at, dead_letter_at, dead_letter_reason`,
            [inboxId, safeCode]
        );
        return result.rows[0] || null;
    }

    async function requestReplay({ inboxId, requestedBy, reason } = {}) {
        const id = String(inboxId || "").trim();
        const actor = String(requestedBy || "").trim();
        const replayReason = String(reason || "").trim();
        if (!id || !actor || !replayReason || replayReason.length > 500) {
            throw new Error("ACCOUNTING_INBOX_REPLAY_DETAILS_REQUIRED");
        }
        const result = await postgres.query(
            `UPDATE accounting_execution_inbox
                SET status = 'PENDING',
                    attempts = 0,
                    available_at = NOW(),
                    lease_expires_at = NULL,
                    last_error_code = NULL,
                    dead_letter_at = NULL,
                    dead_letter_reason = NULL,
                    replay_count = replay_count + 1,
                    replay_requested_at = NOW(),
                    replay_requested_by = $2,
                    replay_reason = $3
              WHERE inbox_id = $1 AND dead_letter_at IS NOT NULL
              RETURNING inbox_id, status, replay_count, replay_requested_at`,
            [id, actor, replayReason]
        );
        if (!result.rowCount) {
            const error = new Error("ACCOUNTING_INBOX_DEAD_LETTER_NOT_FOUND");
            error.code = "ACCOUNTING_INBOX_DEAD_LETTER_NOT_FOUND";
            throw error;
        }
        return result.rows[0];
    }

    async function getStats() {
        const result = await postgres.query(
            `SELECT status, COUNT(*)::int AS count,
                    COUNT(*) FILTER (WHERE dead_letter_at IS NOT NULL)::int AS dead_letter_count
               FROM accounting_execution_inbox
              GROUP BY status ORDER BY status`
        );
        const stats = result.rows.reduce((value, row) => {
            value[row.status.toLowerCase()] = Number(row.count);
            value.deadLetter += Number(row.dead_letter_count);
            return value;
        }, { pending: 0, processing: 0, posted: 0, failed: 0, deadLetter: 0 });
        return stats;
    }

    return Object.freeze({ enqueue, claimPending, markPosted, markFailed, requestReplay, getStats });
}

module.exports = { createAccountingExecutionInboxRepository, hashPayload };
