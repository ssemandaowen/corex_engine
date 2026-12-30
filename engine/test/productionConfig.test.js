"use strict";

const { assertProductionConfig } = require("../../config/production");

describe("production authentication secret policy", () => {
    const valid = {
        NODE_ENV: "production",
        JWT_SECRET: "jwt-secret-0123456789-abcdefghijkl",
        ADMIN_SECRET: "admin-secret-9876543210-zyxwvutsrq",
        COREX_SECRETS_KEY: "42".repeat(32),
        AUTH_KEY_PEPPER: "pepper-secret-abcdef0123456789-XYZ"
    };

    test("does not impose production secret requirements in development", () => {
        expect(assertProductionConfig({ NODE_ENV: "development" })).toBe(true);
    });

    test("rejects missing production secrets without exposing values", () => {
        expect(() => assertProductionConfig({ NODE_ENV: "production" }))
            .toThrow("PROD_CONFIG_MISSING: JWT_SECRET, ADMIN_SECRET, COREX_SECRETS_KEY, AUTH_KEY_PEPPER");
    });

    test("accepts distinct strong production auth secrets", () => {
        expect(assertProductionConfig(valid)).toBe(true);
    });

    test("rejects weak or reused production auth secrets", () => {
        const config = {
            ...valid,
            JWT_SECRET: "short",
            ADMIN_SECRET: "short"
        };
        let error;
        try {
            assertProductionConfig(config);
        } catch (err) {
            error = err;
        }
        expect(error).toBeDefined();
        expect(error.message).toContain("PROD_CONFIG_WEAK_OR_REUSED");
        expect(error.message).toContain("JWT_SECRET");
        expect(error.message).toContain("ADMIN_SECRET");
        expect(error.message).not.toContain(config.JWT_SECRET);
    });

    test("rejects missing admin secret independently of JWT secret", () => {
        const config = { ...valid, ADMIN_SECRET: "" };
        expect(() => assertProductionConfig(config)).toThrow("PROD_CONFIG_MISSING: ADMIN_SECRET");
    });

    test("rejects a malformed non-empty SecretsVault key", () => {
        const config = { ...valid, COREX_SECRETS_KEY: "not-a-valid-key" };
        expect(() => assertProductionConfig(config)).toThrow("COREX_SECRETS_KEY is malformed");
    });
});
