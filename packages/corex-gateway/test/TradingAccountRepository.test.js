"use strict";

const mockQuery = jest.fn();
const mockConnect = jest.fn();

jest.mock("pg", () => ({
    Pool: jest.fn(() => ({ query: (...args) => mockQuery(...args), connect: (...args) => mockConnect(...args), end: jest.fn() })),
}));

const { TradingAccountRepository } = require("../src/account/TradingAccountRepository");

describe("TradingAccountRepository", () => {
    beforeEach(() => {
        mockQuery.mockReset();
        mockConnect.mockReset();
    });

    test("listByUser passes query values as a parameter array", async () => {
        mockQuery.mockResolvedValue({ rows: [] });
        const repository = new TradingAccountRepository();

        await expect(repository.listByUser("user-123")).resolves.toEqual([]);
        expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("WHERE user_id = $1"), ["user-123"]);
    });

    test("archived accounts cannot be made the default", async () => {
        mockQuery.mockResolvedValueOnce({ rows: [{
            account_id: "cx_pap_archived", user_id: "user-123", type: "paper",
            label: "Old test account", broker_binding: null, is_default: false, status: "archived",
        }] });
        const repository = new TradingAccountRepository();

        await expect(repository.setDefault("user-123", "cx_pap_archived")).resolves.toMatchObject({
            ok: false, reasonCode: "ACCOUNT_ARCHIVED",
        });
        expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    test("archive refuses accounts with persisted non-terminal runtimes", async () => {
        const client = {
            query: jest.fn(async (sql) => {
                if (sql.includes("SELECT account_id, user_id, type, is_default")) {
                    return { rows: [{ account_id: "cx_pap_active", user_id: "user-123", type: "paper", is_default: true }] };
                }
                if (sql.includes("SELECT runtime_id")) {
                    return { rows: [{ runtime_id: "user-123::Alpha::EURUSD::PAPER" }] };
                }
                return { rows: [] };
            }),
            release: jest.fn(),
        };
        mockConnect.mockResolvedValue(client);
        const repository = new TradingAccountRepository();

        await expect(repository.archive("cx_pap_active")).resolves.toMatchObject({
            ok: false,
            reasonCode: "ACCOUNT_HAS_ACTIVE_RUNTIMES",
            runtimeIds: ["user-123::Alpha::EURUSD::PAPER"],
        });
        expect(client.query).toHaveBeenCalledWith("ROLLBACK");
        expect(client.query.mock.calls.some(([sql]) => sql.includes("UPDATE trading_accounts"))).toBe(false);
        expect(client.release).toHaveBeenCalledTimes(1);
    });

    test("archive proceeds when no persisted non-terminal runtimes remain", async () => {
        const client = {
            query: jest.fn(async (sql) => {
                if (sql.includes("SELECT account_id, user_id, type, is_default")) {
                    return { rows: [{ account_id: "cx_pap_idle", user_id: "user-123", type: "paper", is_default: false }] };
                }
                if (sql.includes("SELECT runtime_id")) return { rows: [] };
                if (sql.includes("UPDATE trading_accounts") && sql.includes("status = 'archived'")) {
                    return { rows: [{ account_id: "cx_pap_idle", user_id: "user-123", type: "paper", label: "Idle", broker_binding: null, is_default: false, status: "archived" }] };
                }
                return { rows: [] };
            }),
            release: jest.fn(),
        };
        mockConnect.mockResolvedValue(client);
        const repository = new TradingAccountRepository();

        await expect(repository.archive("cx_pap_idle")).resolves.toMatchObject({
            ok: true,
            account: { accountId: "cx_pap_idle", status: "archived" },
        });
        expect(client.query).toHaveBeenCalledWith("COMMIT");
        expect(client.release).toHaveBeenCalledTimes(1);
    });

    test("restore reactivates an archived account and assigns it as default when none exists", async () => {
        const client = {
            query: jest.fn(async (sql) => {
                if (sql.includes("FOR UPDATE")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", status: "archived" }] };
                if (sql.includes("SELECT account_id, user_id, type, status FROM trading_accounts WHERE account_id = $1")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", status: "archived" }] };
                if (sql.includes("COUNT(*)")) return { rows: [{ n: 0 }] };
                if (sql.includes("UPDATE trading_accounts SET status = 'active'")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", label: "Restored", broker_binding: null, is_default: false, status: "active" }] };
                if (sql.includes("SELECT account_id FROM trading_accounts WHERE user_id")) return { rows: [] };
                if (sql.includes("UPDATE trading_accounts SET is_default = true")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", label: "Restored", broker_binding: null, is_default: true, status: "active" }] };
                return { rows: [] };
            }),
            release: jest.fn(),
        };
        mockConnect.mockResolvedValue(client);
        const repository = new TradingAccountRepository();
        const result = await repository.restore("cx_pap_archived");
        expect(result).toMatchObject({ ok: true, account: { accountId: "cx_pap_archived", status: "active", isDefault: true } });
        expect(client.query).toHaveBeenCalledWith("COMMIT");
        expect(client.release).toHaveBeenCalledTimes(1);
    });

    test("restore refuses to exceed the active account limit", async () => {
        const client = {
            query: jest.fn(async (sql) => {
                if (sql.includes("FOR UPDATE")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", status: "archived" }] };
                if (sql.includes("SELECT account_id, user_id, type, status FROM trading_accounts WHERE account_id = $1")) return { rows: [{ account_id: "cx_pap_archived", user_id: "user-123", type: "paper", status: "archived" }] };
                if (sql.includes("COUNT(*)")) return { rows: [{ n: 100 }] };
                return { rows: [] };
            }),
            release: jest.fn(),
        };
        mockConnect.mockResolvedValue(client);
        const repository = new TradingAccountRepository();
        await expect(repository.restore("cx_pap_archived")).resolves.toMatchObject({ ok: false, reasonCode: "ACCOUNT_LIMIT_EXCEEDED" });
        expect(client.query).toHaveBeenCalledWith("ROLLBACK");
        expect(client.release).toHaveBeenCalledTimes(1);
    });

    test("create uses parameter arrays for every PostgreSQL statement", async () => {
        const client = {
            query: jest.fn(async (sql, values) => {
                if (sql.includes("COUNT(*)")) return { rows: [{ n: 0 }] };
                if (sql.includes("INSERT INTO trading_accounts")) {
                    return {
                        rows: [{
                            account_id: values[0],
                            user_id: values[1],
                            type: values[2],
                            label: values[3],
                            broker_binding: null,
                            is_default: values[5],
                            status: values[6],
                        }],
                    };
                }
                return { rows: [] };
            }),
            release: jest.fn(),
        };
        mockConnect.mockResolvedValue(client);
        const repository = new TradingAccountRepository();

        const result = await repository.create({ userId: "user-123", type: "paper", label: "Regression" });

        expect(result.ok).toBe(true);
        expect(result.account.type).toBe("paper");
        for (const [, values] of client.query.mock.calls) {
            if (values !== undefined) expect(Array.isArray(values)).toBe(true);
        }
        expect(client.query).toHaveBeenCalledWith(
            expect.stringContaining("INSERT INTO trading_accounts"),
            expect.arrayContaining(["user-123", "paper", "Regression"])
        );
        expect(client.release).toHaveBeenCalledTimes(1);
    });

});