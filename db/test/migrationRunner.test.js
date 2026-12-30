"use strict";

jest.mock("@core/services/postgres", () => ({
    query: jest.fn(),
    withTransaction: jest.fn()
}));
jest.mock("@core/services/authService", () => ({
    hashPassword: jest.fn()
}));
jest.mock("@utils/logger", () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
}));

const fs = require("fs");
const path = require("path");
const db = require("@core/services/postgres");
const migrationSql = require("../migrationSql");
const migrator = require("../migrate");

describe("migration SQL safety", () => {
    test("discovers numbered and timestamped migrations but excludes verification and non-SQL files", () => {
        expect(migrationSql.listMigrationFiles([
            "README.txt",
            "029_verify.sql",
            "20260613_drop_orphaned_backtest_table.sql",
            "043_connection_disabled_status.sql",
            "notes.sql",
            "044_bad-name!.sql"
        ])).toEqual([
            "043_connection_disabled_status.sql",
            "20260613_drop_orphaned_backtest_table.sql"
        ]);
    });

    test("does not treat a comment-only migration as executable SQL", () => {
        expect(migrationSql.normalizeMigrationSql("-- documentation only\n/* still documentation */")).toBe("");
    });

    test("removes only top-level transaction controls and preserves SQL literals and dollar blocks", () => {
        const source = `
-- BEGIN in a comment is not a transaction command
BEGIN;
CREATE TABLE example (value TEXT DEFAULT 'BEGIN; COMMIT;');
INSERT INTO example(value) VALUES (E'escaped\\'; COMMIT; still string');
DO $body$
BEGIN
    RAISE NOTICE 'COMMIT;';
END
$body$;
COMMIT TRANSACTION;
`;
        const normalized = migrationSql.normalizeMigrationSql(source);
        const statements = migrationSql.splitSqlStatements(normalized);

        expect(statements.some((statement) => migrationSql.isTransactionControlStatement(statement))).toBe(false);
        expect(normalized).toContain("'BEGIN; COMMIT;'");
        expect(normalized).toContain("E'escaped\\'; COMMIT; still string'");
        expect(normalized).toContain("DO $body$");
        expect(normalized).toContain("RAISE NOTICE 'COMMIT;'");
    });

    test("preserves transaction-like words inside comments and procedural bodies", () => {
        const source = `
/* BEGIN; /* nested comment */ still comment */
DO $$
BEGIN
    PERFORM 'COMMIT;';
END
$$;
`;
        const normalized = migrationSql.normalizeMigrationSql(source);
        expect(normalized).toContain("DO $$");
        expect(normalized).toContain("BEGIN");
        expect(normalized).toContain("PERFORM 'COMMIT;'");
    });

    test("strips transaction controls after nested leading comments", () => {
        expect(migrationSql.normalizeMigrationSql(
            "/* outer /* nested */ remainder */ BEGIN; SELECT 1; COMMIT;"
        )).toBe("SELECT 1;");
    });

    test("rejects statements that PostgreSQL cannot execute inside the runner transaction", () => {
        expect(() => migrationSql.normalizeMigrationSql(
            "CREATE INDEX CONCURRENTLY idx_example ON example(id);"
        )).toThrow("MIGRATION_NON_TRANSACTIONAL_STATEMENT");
        expect(() => migrationSql.normalizeMigrationSql(
            "/* CREATE INDEX CONCURRENTLY is not active */ SELECT 1;"
        )).not.toThrow();
        expect(() => migrationSql.normalizeMigrationSql(
            "/* outer /* nested */ comment */ CREATE INDEX CONCURRENTLY idx_example ON example(id);"
        )).toThrow("MIGRATION_NON_TRANSACTIONAL_STATEMENT");
    });
});

describe("applyMigrations", () => {
    let tx;
    let readdirSpy;
    let readFileSpy;

    beforeEach(() => {
        jest.clearAllMocks();
        tx = { query: jest.fn() };
        db.query.mockResolvedValue({ rows: [], rowCount: 0 });
        db.withTransaction.mockImplementation(async (callback) => callback(tx));
        readdirSpy = jest.spyOn(fs, "readdirSync").mockReturnValue([
            "001_corex_init.sql",
            "029_verify.sql",
            "README.txt",
            "20260613_drop_orphaned_backtest_table.sql"
        ]);
        readFileSpy = jest.spyOn(fs, "readFileSync").mockImplementation((filePath) => {
            const name = path.basename(String(filePath));
            if (name === "001_corex_init.sql") return "BEGIN; CREATE TABLE a(id INT); COMMIT;";
            if (name === "20260613_drop_orphaned_backtest_table.sql") return "CREATE TABLE b(id INT);";
            throw new Error(`Unexpected migration read: ${name}`);
        });
        tx.query.mockImplementation(async (sql) => {
            if (String(sql).includes("SELECT 1 FROM public.schema_migrations")) {
                return { rows: [], rowCount: 0 };
            }
            return { rows: [], rowCount: 1 };
        });
    });

    afterEach(() => {
        readdirSpy.mockRestore();
        readFileSpy.mockRestore();
    });

    test("locks before checking the ledger and records each migration in the same transaction", async () => {
        await migrator.applyMigrations();

        expect(db.query).toHaveBeenCalledTimes(1);
        expect(db.withTransaction).toHaveBeenCalledTimes(2);
        expect(tx.query).toHaveBeenNthCalledWith(
            1,
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            ["corex:schema-migrations"]
        );
        expect(tx.query).toHaveBeenNthCalledWith(
            2,
            "SELECT 1 FROM public.schema_migrations WHERE version = $1",
            ["001_corex_init"]
        );
        expect(tx.query).toHaveBeenNthCalledWith(3, "CREATE TABLE a(id INT);");
        expect(tx.query).toHaveBeenNthCalledWith(
            4,
            "INSERT INTO public.schema_migrations (version) VALUES ($1)",
            ["001_corex_init"]
        );
        expect(tx.query.mock.calls.some(([sql]) => String(sql).includes("029_verify"))).toBe(false);
        expect(readFileSpy.mock.calls.some(([filePath]) => String(filePath).includes("029_verify.sql"))).toBe(false);
    });

    test("rechecks the ledger under the lock and skips an already-applied migration", async () => {
        tx.query.mockImplementation(async (sql) => {
            if (String(sql).includes("SELECT 1 FROM public.schema_migrations")) {
                return { rows: [{ "?column?": 1 }], rowCount: 1 };
            }
            return { rows: [], rowCount: 1 };
        });

        await migrator.applyMigrations();

        expect(db.withTransaction).toHaveBeenCalledTimes(2);
        expect(tx.query).toHaveBeenCalledTimes(4);
        expect(tx.query.mock.calls.filter(([sql]) => String(sql).startsWith("INSERT INTO public.schema_migrations"))).toHaveLength(0);
    });

    test("does not start a transaction for an unsupported non-transactional migration", async () => {
        readFileSpy.mockImplementation(() => "CREATE INDEX CONCURRENTLY idx_example ON example(id);");

        await expect(migrator.applyMigrations()).rejects.toThrow("MIGRATION_NON_TRANSACTIONAL_STATEMENT");
        expect(db.withTransaction).not.toHaveBeenCalled();
    });
});
