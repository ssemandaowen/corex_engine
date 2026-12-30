"use strict";

const fs = require("fs");
const path = require("path");

describe("user-owned plugin installation migrations", () => {
    test("creates durable installation state and backfills existing account-owned connectors", () => {
        const sql = fs.readFileSync(
            path.join(__dirname, "../../db/migrations/042_user_plugin_installations.sql"),
            "utf8"
        );
        expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS user_plugin_installations/i);
        expect(sql).toMatch(/PRIMARY KEY \(user_id, plugin_id\)/i);
        expect(sql).toMatch(/INSERT INTO user_plugin_installations/i);
        expect(sql).toMatch(/FROM trading_accounts a\s+JOIN connections c ON c\.account_id = a\.account_id/i);
        expect(sql).toMatch(/'legacy'\s*,\s*'installed'/i);
        expect(sql).toMatch(/ON CONFLICT \(user_id, plugin_id\) DO NOTHING/i);
    });

    test("adds a durable disabled connection state without allowing revoked resurrection", () => {
        const sql = fs.readFileSync(
            path.join(__dirname, "../../db/migrations/043_connection_disabled_status.sql"),
            "utf8"
        );
        expect(sql).toMatch(/status IN \('active', 'disabled', 'revoked'\)/i);
    });
});
