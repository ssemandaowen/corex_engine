"use strict";

const { signToken, verifyToken, hashPassword, verifyPassword, validateProductionSecrets } = require("../src/AuthService");

describe("AuthService", () => {
    const SECRET = "test-secret-key-for-unit-tests-only";

    describe("signToken / verifyToken", () => {
        test("signs and verifies a valid token", () => {
            const token = signToken({ sub: "user1", role: "admin" }, SECRET, 3600);
            expect(typeof token).toBe("string");
            expect(token.split(".")).toHaveLength(3);

            const payload = verifyToken(token, SECRET);
            expect(payload.sub).toBe("user1");
            expect(payload.role).toBe("admin");
            expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
        });

        test("rejects token signed with wrong secret", () => {
            const token = signToken({ sub: "user1" }, SECRET, 3600);
            expect(() => verifyToken(token, "wrong-secret")).toThrow("TOKEN_SIGNATURE_INVALID");
        });

        test("rejects expired token", () => {
            const token = signToken({ sub: "user1" }, SECRET, -1);
            expect(() => verifyToken(token, SECRET)).toThrow("TOKEN_EXPIRED");
        });

        test("rejects malformed token", () => {
            expect(() => verifyToken("not-a-valid-jwt", SECRET)).toThrow();
        });

        test("rejects empty token", () => {
            expect(() => verifyToken("", SECRET)).toThrow("TOKEN_MISSING");
        });

        test("uses the current JWT_SECRET when no explicit secret is provided", () => {
            const original = process.env.JWT_SECRET;
            try {
                process.env.JWT_SECRET = "default-test-secret";
                const token = signToken({ sub: "user1" });
                const payload = verifyToken(token);
                expect(payload.sub).toBe("user1");
            } finally {
                if (original === undefined) delete process.env.JWT_SECRET;
                else process.env.JWT_SECRET = original;
            }
        });

        test("does not fall back to ADMIN_SECRET or a public hardcoded secret", () => {
            const originalJwt = process.env.JWT_SECRET;
            const originalAdmin = process.env.ADMIN_SECRET;
            try {
                delete process.env.JWT_SECRET;
                process.env.ADMIN_SECRET = "separate-admin-secret";
                expect(() => signToken({ sub: "user1" })).toThrow("JWT_SECRET_MISSING");
            } finally {
                if (originalJwt === undefined) delete process.env.JWT_SECRET;
                else process.env.JWT_SECRET = originalJwt;
                if (originalAdmin === undefined) delete process.env.ADMIN_SECRET;
                else process.env.ADMIN_SECRET = originalAdmin;
            }
        });

        test("rejects tokens declaring an unsupported signing algorithm", () => {
            const token = signToken({ sub: "user1" }, SECRET, 3600);
            const unsupportedHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" }))
                .toString("base64url");
            const [, payload, signature] = token.split(".");
            expect(() => verifyToken(`${unsupportedHeader}.${payload}.${signature}`, SECRET))
                .toThrow("TOKEN_ALGORITHM_INVALID");
        });
    });

    describe("hashPassword / verifyPassword", () => {
        test("hashes password and verifies correct one", async () => {
            const hash = await hashPassword("correct-horse-battery-staple");
            expect(typeof hash).toBe("string");
            expect(hash).toContain(":");

            const ok = await verifyPassword("correct-horse-battery-staple", hash);
            expect(ok).toBe(true);
        });

        test("rejects wrong password", async () => {
            const hash = await hashPassword("correct-horse-battery-staple");
            const ok = await verifyPassword("wrong-password", hash);
            expect(ok).toBe(false);
        });

        test("rejects empty hash", async () => {
            const ok = await verifyPassword("any-password", "");
            expect(ok).toBe(false);
        });

        test("different salts produce different hashes", async () => {
            const hash1 = await hashPassword("same-password");
            const hash2 = await hashPassword("same-password");
            expect(hash1).not.toBe(hash2);

            expect(await verifyPassword("same-password", hash1)).toBe(true);
            expect(await verifyPassword("same-password", hash2)).toBe(true);
        });
    });

    describe("validateProductionSecrets", () => {
        const validSecrets = {
            jwtSecret: "jwt-secret-0123456789-abcdefghijkl",
            adminSecret: "admin-secret-9876543210-zyxwvutsrq",
            authKeyPepper: "pepper-secret-abcdef0123456789-XYZ"
        };

        test("accepts distinct strong secrets", () => {
            expect(validateProductionSecrets(validSecrets)).toEqual([]);
        });

        test("rejects short and low-diversity secrets", () => {
            expect(validateProductionSecrets({
                jwtSecret: "weak",
                adminSecret: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                authKeyPepper: validSecrets.authKeyPepper
            })).toEqual(expect.arrayContaining(["JWT_SECRET", "ADMIN_SECRET"]));
        });

        test("rejects reuse across secret purposes", () => {
            expect(validateProductionSecrets({
                jwtSecret: validSecrets.jwtSecret,
                adminSecret: validSecrets.jwtSecret,
                authKeyPepper: validSecrets.authKeyPepper
            })).toEqual(expect.arrayContaining(["JWT_SECRET", "ADMIN_SECRET"]));
        });

        test("reports missing required secrets", () => {
            expect(validateProductionSecrets({})).toEqual(
                expect.arrayContaining(["JWT_SECRET", "ADMIN_SECRET", "AUTH_KEY_PEPPER"])
            );
        });
    });
});