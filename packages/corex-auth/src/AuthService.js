"use strict";

const crypto = require("crypto");

const TOKEN_TTL_SEC = Number(process.env.AUTH_TOKEN_TTL_SEC || 60 * 60 * 24 * 30); // 30 days — stay logged in

function resolveSigningSecret(secret) {
    const value = secret === undefined ? process.env.JWT_SECRET : secret;
    if (typeof value !== "string" || !value.trim()) {
        throw new Error("JWT_SECRET_MISSING");
    }
    return value;
}

function validateProductionSecrets({ jwtSecret, adminSecret, authKeyPepper } = {}) {
    const values = {
        JWT_SECRET: jwtSecret,
        ADMIN_SECRET: adminSecret,
        AUTH_KEY_PEPPER: authKeyPepper
    };
    const issues = [];

    for (const [name, value] of Object.entries(values)) {
        const normalized = typeof value === "string" ? value.trim() : "";
        if (!normalized) {
            issues.push(name);
            continue;
        }
        if (
            normalized !== value ||
            Buffer.byteLength(normalized, "utf8") < 32 ||
            new Set(Array.from(normalized)).size < 12
        ) {
            issues.push(name);
        }
    }

    const configured = Object.entries(values)
        .filter(([, value]) => typeof value === "string" && value.trim())
        .map(([name, value]) => [name, value.trim()]);
    for (let i = 0; i < configured.length; i += 1) {
        for (let j = i + 1; j < configured.length; j += 1) {
            if (configured[i][1] === configured[j][1]) {
                if (!issues.includes(configured[i][0])) issues.push(configured[i][0]);
                if (!issues.includes(configured[j][0])) issues.push(configured[j][0]);
            }
        }
    }

    return issues;
}

function base64UrlEncode(input) {
    return Buffer.from(input)
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
}

function base64UrlDecode(input) {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4;
    const padded = normalized + (pad ? "=".repeat(4 - pad) : "");
    return Buffer.from(padded, "base64").toString("utf8");
}

function signToken(payload, secret, expiresInSec = TOKEN_TTL_SEC) {
    const signingSecret = resolveSigningSecret(secret);
    const header = { alg: "HS256", typ: "JWT" };
    const now = Math.floor(Date.now() / 1000);
    const body = {
        ...payload,
        iat: now,
        exp: now + expiresInSec
    };

    const h = base64UrlEncode(JSON.stringify(header));
    const p = base64UrlEncode(JSON.stringify(body));
    const sig = crypto
        .createHmac("sha256", signingSecret)
        .update(`${h}.${p}`)
        .digest("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

    return `${h}.${p}.${sig}`;
}

function verifyToken(token, secret) {
    if (!token || typeof token !== "string") throw new Error("TOKEN_MISSING");
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("TOKEN_INVALID");

    const [h, p, sig] = parts;
    const signingSecret = resolveSigningSecret(secret);
    let header;
    let payload;
    try {
        header = JSON.parse(base64UrlDecode(h));
        payload = JSON.parse(base64UrlDecode(p));
    } catch {
        throw new Error("TOKEN_INVALID");
    }

    if (header?.alg !== "HS256" || header?.typ !== "JWT") {
        throw new Error("TOKEN_ALGORITHM_INVALID");
    }

    const expected = crypto
        .createHmac("sha256", signingSecret)
        .update(`${h}.${p}`)
        .digest("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

    const providedSignature = Buffer.from(sig, "utf8");
    const expectedSignature = Buffer.from(expected, "utf8");
    if (
        providedSignature.length !== expectedSignature.length ||
        !crypto.timingSafeEqual(providedSignature, expectedSignature)
    ) {
        throw new Error("TOKEN_SIGNATURE_INVALID");
    }

    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) throw new Error("TOKEN_EXPIRED");
    return payload;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
    return new Promise((resolve, reject) => {
        crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
            if (err) return reject(err);
            resolve(`${salt}:${derivedKey.toString("hex")}`);
        });
    });
}

function verifyPassword(password, passwordHash) {
    return new Promise((resolve, reject) => {
        const [salt, expected] = String(passwordHash || "").split(":");
        if (!salt || !expected) return resolve(false);

        crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
            if (err) return reject(err);
            const actual = derivedKey.toString("hex");
            try {
                resolve(crypto.timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex")));
            } catch {
                resolve(false);
            }
        });
    });
}

module.exports = {
    signToken,
    verifyToken,
    hashPassword,
    verifyPassword,
    validateProductionSecrets
};
