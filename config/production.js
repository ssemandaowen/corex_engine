"use strict";

const { validateProductionSecrets } = require("../packages/corex-auth/src/AuthService");
const { validateKeyConfig } = require("../packages/corex-auth/src/SecretsVault");

function assertProductionConfig(env = process.env) {
    const isProduction = String(env.NODE_ENV || "").trim().toLowerCase() === "production";
    if (!isProduction) return true;

    const required = ["JWT_SECRET", "ADMIN_SECRET", "COREX_SECRETS_KEY", "AUTH_KEY_PEPPER"];
    const missing = required.filter((key) => !String(env[key] || "").trim());
    if (missing.length) {
        throw new Error(`PROD_CONFIG_MISSING: ${missing.join(", ")}`);
    }

    const weak = validateProductionSecrets({
        jwtSecret: env.JWT_SECRET,
        adminSecret: env.ADMIN_SECRET,
        authKeyPepper: env.AUTH_KEY_PEPPER
    });
    if (weak.length) {
        throw new Error(
            `PROD_CONFIG_WEAK_OR_REUSED: ${weak.join(", ")} must be distinct values with at least 32 bytes and 12 unique characters.`
        );
    }

    validateKeyConfig({
        requireKey: true,
        warn: false,
        currentKey: env.COREX_SECRETS_KEY,
        previousKey: env.COREX_SECRETS_KEY_OLD || ""
    });

    return true;
}

module.exports = { assertProductionConfig };
