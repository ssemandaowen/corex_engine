"use strict";

jest.mock("@core/services/postgres", () => ({
    query: jest.fn(),
    withTransaction: jest.fn()
}));

const db = require("@core/services/postgres");
const tx = { query: jest.fn() };
const store = require("../services/pgStore");

describe("PgStore.createFirstAdmin", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        db.withTransaction.mockImplementation((callback) => callback(tx));
        tx.query
            .mockResolvedValueOnce({ rows: [] }) // advisory lock
            .mockResolvedValueOnce({ rows: [] }) // no existing administrator
            .mockResolvedValueOnce({
                rows: [{
                    id: "admin-1",
                    email: "admin@example.test",
                    name: "CoreX Admin",
                    role: "admin",
                    status: "active",
                    created_at: new Date("2026-12-20T00:00:00Z"),
                    updated_at: new Date("2026-12-20T00:00:00Z")
                }]
            })
            .mockResolvedValueOnce({ rows: [] }); // quota profile
    });

    test("serializes first-admin creation and creates the user plus quota in one transaction", async () => {
        const result = await store.createFirstAdmin({
            email: " ADMIN@example.test ",
            name: "CoreX Admin",
            passwordHash: "salt:hash"
        });

        expect(db.withTransaction).toHaveBeenCalledTimes(1);
        expect(tx.query).toHaveBeenNthCalledWith(
            1,
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            ["corex:first-admin-bootstrap"]
        );
        expect(tx.query).toHaveBeenNthCalledWith(
            2,
            "SELECT id FROM users WHERE LOWER(role) = 'admin' LIMIT 1"
        );
        expect(tx.query.mock.calls[2][0]).toContain("INSERT INTO users");
        expect(tx.query.mock.calls[2][1]).toEqual(
            expect.arrayContaining(["admin@example.test", "CoreX Admin", "salt:hash"])
        );
        expect(tx.query.mock.calls[3][0]).toContain("INSERT INTO quota_profiles");
        expect(result).toMatchObject({
            id: "admin-1",
            email: "admin@example.test",
            role: "admin",
            status: "active"
        });
    });

    test("rejects bootstrap when an administrator already exists before inserting anything", async () => {
        tx.query
            .mockReset()
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [{ id: "existing-admin" }] });

        await expect(store.createFirstAdmin({
            email: "second@example.test",
            name: "Second Admin",
            passwordHash: "salt:hash"
        })).rejects.toThrow("FIRST_ADMIN_ALREADY_EXISTS");

        expect(tx.query).toHaveBeenCalledTimes(2);
    });

    test("rejects a duplicate email without creating the quota profile", async () => {
        tx.query
            .mockReset()
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [] });

        await expect(store.createFirstAdmin({
            email: "existing@example.test",
            name: "Admin",
            passwordHash: "salt:hash"
        })).rejects.toThrow("EMAIL_EXISTS");

        expect(tx.query).toHaveBeenCalledTimes(3);
    });
});
