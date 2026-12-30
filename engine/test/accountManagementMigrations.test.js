"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "db", "migrations");
const DELETION_MIGRATION = path.join(ROOT, "040_connection_permanent_deletion.sql");
const ACCOUNT_SETTINGS_MIGRATION = path.join(ROOT, "041_trading_account_settings.sql");

describe("account management migrations", () => {
    test("040 enables transactional permanent deletion while preserving non-secret runtime audit", () => {
        const sql = fs.readFileSync(DELETION_MIGRATION, "utf8");
        expect(path.basename(DELETION_MIGRATION)).toBe("040_connection_permanent_deletion.sql");
        expect(sql.trimStart()).toMatch(/^--[\s\S]*?BEGIN;/);
        expect(sql.trimEnd()).toMatch(/COMMIT;$/);
        expect(sql).toContain("connection_deletion_runtime_audit");
        expect(sql).toContain("REFERENCES trading_accounts(account_id) ON DELETE RESTRICT");
        expect(sql).toContain("corex_guard_connection_settings_version_mutation");
        expect(sql).toContain("corex.allow_connection_settings_version_delete");
        expect(sql).toContain("CONNECTION_SETTINGS_VERSION_IMMUTABLE");
        expect(sql).not.toMatch(/\b(DROP TABLE|TRUNCATE)\b/i);
        const auditDefinition = sql.split("CREATE TABLE IF NOT EXISTS connection_deletion_runtime_audit")[1].split(");")[0];
        expect(auditDefinition).not.toMatch(/credential|secret|token|config_json/i);
    });

    test("041 defines versioned account risk settings and runtime-pinned risk snapshots", () => {
        const sql = fs.readFileSync(ACCOUNT_SETTINGS_MIGRATION, "utf8");
        expect(path.basename(ACCOUNT_SETTINGS_MIGRATION)).toBe("041_trading_account_settings.sql");
        expect(sql).toContain("CREATE TABLE IF NOT EXISTS trading_account_settings");
        expect(sql).toContain("REFERENCES trading_accounts(account_id) ON DELETE RESTRICT");
        expect(sql).toContain("settings_version BIGINT");
        expect(sql).toContain("max_drawdown_pct NUMERIC(5,2)");
        expect(sql).toContain("max_drawdown_pct > 0 AND max_drawdown_pct <= 100");
        expect(sql).toContain("risk_schema_version");
        expect(sql).toContain("risk_settings_version");
        expect(sql).toContain("risk_max_drawdown_pct");
        expect(sql).toContain("risk_initial_allocation NUMERIC(20,8)");
        expect(sql).toContain("risk_initial_allocation > 0");
        expect(sql).toContain("BEGIN;");
        expect(sql.trimEnd()).toMatch(/COMMIT;$/);
    });
});
