"use strict";

require("dotenv").config({ path: require("path").resolve(__dirname, "../../../../.env") });

const { Pool } = require("pg");
const { Account } = require("./Account");
const { generateAccountId } = require("./AccountId");

const DEFAULT_LIMITS = { ...Account.DEFAULT_LIMITS };

class TradingAccountRepository {
    constructor({ pool, limits = {} } = {}) {
        this._pool = pool || _createPool();
        this._limits = { ...DEFAULT_LIMITS, ...limits };
    }

    async create({ userId, type, label, brokerBinding = null }) {
        const validationErrors = Account.validate({ userId, type, label, brokerBinding });
        if (validationErrors.length > 0) {
            return { ok: false, error: validationErrors[0], reasonCode: "VALIDATION_ERROR" };
        }

        const limit = type === "live" ? this._limits.live : this._limits.paper;
        const accountId = generateAccountId(type);
        const status = "active";
        const sql = `
            INSERT INTO trading_accounts (account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
            RETURNING account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at
        `;
        const brokerBindingJson = brokerBinding ? JSON.stringify(brokerBinding) : null;
        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`trading-account:${userId}:${type}`]);
            const count = await this._countByUserAndType(userId, type, client);
            if (count >= limit) {
                await client.query("ROLLBACK");
                return {
                    ok: false,
                    error: `Account limit reached: max ${limit} ${type} accounts per user`,
                    reasonCode: "ACCOUNT_LIMIT_EXCEEDED",
                };
            }
            const { rows } = await client.query(sql, [
                accountId, userId, type, label || null, brokerBindingJson, count === 0, status
            ]);
            await client.query("COMMIT");
            return { ok: true, account: _rowToAccount(rows[0]) };
        } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
        } finally {
            client.release();
        }
    }

    async listByUser(userId) {
        const sql = `
            SELECT account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at
            FROM trading_accounts
            WHERE user_id = $1
            ORDER BY created_at DESC
        `;
        const { rows } = await this._pool.query(sql, [userId]);
        return rows.map(_rowToAccount);
    }

    async getByAccountId(accountId) {
        const sql = `
            SELECT account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at
            FROM trading_accounts
            WHERE account_id = $1
        `;
        const { rows } = await this._pool.query(sql, [accountId]);
        if (rows.length === 0) return null;
        return _rowToAccount(rows[0]);
    }

    async getDefaultForUser(userId, accountType) {
        if (!accountType || !["paper", "live"].includes(accountType)) {
            throw new Error("accountType is required and must be one of: paper, live");
        }
        const sql = `
            SELECT account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at
            FROM trading_accounts
            WHERE user_id = $1 AND type = $2 AND is_default = true
            LIMIT 1
        `;
        const { rows } = await this._pool.query(sql, [userId, accountType]);
        if (rows.length === 0) return null;
        return _rowToAccount(rows[0]);
    }

    async setDefault(userId, accountId) {
        const target = await this.getByAccountId(accountId);
        if (!target || target.userId !== userId) {
            return { ok: false, error: "Account not found", reasonCode: "NOT_FOUND" };
        }
        if (target.status !== "active") {
            return { ok: false, error: "Archived accounts cannot be set as default", reasonCode: "ACCOUNT_ARCHIVED" };
        }

        await this._pool.query(
            `UPDATE trading_accounts SET is_default = false, updated_at = NOW() WHERE user_id = $1 AND type = $2`,
            [userId, target.type]
        );
        const { rows } = await this._pool.query(
            `UPDATE trading_accounts SET is_default = true, updated_at = NOW() WHERE account_id = $1
             RETURNING account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at`,
            [accountId]
        );
        return { ok: true, account: _rowToAccount(rows[0]) };
    }

    async archive(accountId) {
        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            const current = await client.query(
                `SELECT account_id, user_id, type, is_default FROM trading_accounts
                 WHERE account_id = $1 FOR UPDATE`,
                [accountId]
            );
            if (!current.rows.length) {
                await client.query("ROLLBACK");
                return { ok: false, error: "Account not found", reasonCode: "NOT_FOUND" };
            }
            const previous = current.rows[0];
            // The route-level RuntimeRegistry check only sees this process. The
            // database is authoritative across restarts: never archive an
            // account that still owns a persisted non-terminal runtime.
            const runtimeResult = await client.query(
                `SELECT runtime_id
                 FROM strategy_runtimes
                 WHERE account_id = $1
                   AND UPPER(COALESCE(actual_state, '')) NOT IN ('STOPPED', 'DISABLED', 'FAILED', 'ERROR')
                 FOR UPDATE`,
                [accountId]
            );
            const activeRuntimeIds = (runtimeResult.rows || []).map((row) => row.runtime_id).filter(Boolean);
            if (activeRuntimeIds.length) {
                await client.query("ROLLBACK");
                return {
                    ok: false,
                    error: "Account has active runtimes",
                    reasonCode: "ACCOUNT_HAS_ACTIVE_RUNTIMES",
                    runtimeIds: activeRuntimeIds,
                };
            }
            const { rows } = await client.query(
                `UPDATE trading_accounts
                 SET status = 'archived', is_default = false, updated_at = NOW()
                 WHERE account_id = $1
                 RETURNING account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at`,
                [accountId]
            );
            const archived = rows[0];
            if (previous.is_default) {
                const next = await client.query(
                    `SELECT account_id FROM trading_accounts
                     WHERE user_id = $1 AND type = $2 AND status = 'active'
                     ORDER BY created_at ASC, account_id ASC LIMIT 1`,
                    [archived.user_id, archived.type]
                );
                if (next.rows[0]) {
                    await client.query(
                        "UPDATE trading_accounts SET is_default = true, updated_at = NOW() WHERE account_id = $1",
                        [next.rows[0].account_id]
                    );
                }
            }
            await client.query("COMMIT");
            return { ok: true, account: _rowToAccount(archived) };
        } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
        } finally {
            client.release();
        }
    }

    async restore(accountId) {
        const client = await this._pool.connect();
        try {
            await client.query("BEGIN");
            const initial = await client.query(
                `SELECT account_id, user_id, type, status FROM trading_accounts WHERE account_id = $1`,
                [accountId]
            );
            if (!initial.rows.length) {
                await client.query("ROLLBACK");
                return { ok: false, error: "Account not found", reasonCode: "NOT_FOUND" };
            }
            const identity = initial.rows[0];
            await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`trading-account:${identity.user_id}:${identity.type}`]);
            const current = await client.query(
                `SELECT account_id, user_id, type, status FROM trading_accounts WHERE account_id = $1 FOR UPDATE`,
                [accountId]
            );
            if (!current.rows.length) {
                await client.query("ROLLBACK");
                return { ok: false, error: "Account not found", reasonCode: "NOT_FOUND" };
            }
            const previous = current.rows[0];
            if (previous.status === "active") {
                const existing = await client.query(
                    `SELECT account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at FROM trading_accounts WHERE account_id = $1`,
                    [accountId]
                );
                await client.query("COMMIT");
                return { ok: true, account: _rowToAccount(existing.rows[0]), unchanged: true };
            }
            const count = await this._countByUserAndType(previous.user_id, previous.type, client);
            const limit = previous.type === "live" ? this._limits.live : this._limits.paper;
            if (count >= limit) {
                await client.query("ROLLBACK");
                return { ok: false, error: `Account limit reached: max ${limit} ${previous.type} accounts per user`, reasonCode: "ACCOUNT_LIMIT_EXCEEDED" };
            }
            const { rows } = await client.query(
                `UPDATE trading_accounts SET status = 'active', updated_at = NOW() WHERE account_id = $1
                 RETURNING account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at`,
                [accountId]
            );
            let restored = rows[0];
            const defaultAccount = await client.query(
                `SELECT account_id FROM trading_accounts WHERE user_id = $1 AND type = $2 AND status = 'active' AND is_default = true LIMIT 1`,
                [restored.user_id, restored.type]
            );
            if (!defaultAccount.rows.length) {
                const promoted = await client.query(
                    `UPDATE trading_accounts SET is_default = true, updated_at = NOW() WHERE account_id = $1
                     RETURNING account_id, user_id, type, label, broker_binding, is_default, status, created_at, updated_at`,
                    [accountId]
                );
                restored = promoted.rows[0];
            }
            await client.query("COMMIT");
            return { ok: true, account: _rowToAccount(restored) };
        } catch (err) {
            await client.query("ROLLBACK").catch(() => {});
            throw err;
        } finally {
            client.release();
        }
    }

    async countByType(userId, type) {
        return this._countByUserAndType(userId, type);
    }

    async _countByUserAndType(userId, type, executor = this._pool) {
        const sql = `SELECT COUNT(*)::int AS n FROM trading_accounts WHERE user_id = $1 AND type = $2 AND status = 'active'`;
        const { rows } = await executor.query(sql, [userId, type]);
        return Number(rows[0]?.n || 0);
    }

    async close() {
        if (this._pool) await this._pool.end();
    }
}

function _rowToAccount(row) {
    return new Account({
        accountId: row.account_id,
        userId: row.user_id,
        type: row.type,
        label: row.label,
        brokerBinding: row.broker_binding || null,
        isDefault: row.is_default,
        status: row.status,
    });
}

function _createPool() {
    return new Pool({
        host: process.env.PGHOST,
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        database: process.env.PGDATABASE,
        max: 5,
    });
}

module.exports = { TradingAccountRepository };
