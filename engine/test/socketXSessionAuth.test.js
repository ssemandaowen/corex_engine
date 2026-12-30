"use strict";

const authGuard = require("@core/middleware/authGuard");
const {
    createSocketXPrincipalResolver,
    createSocketXAuthVerifier
} = require("../services/socketXAuth");

describe("Socket_X session-aware authentication", () => {
    test("maps a normal CoreX sub claim to the Socket_X userId principal", async () => {
        const validateTokenForWs = jest.fn().mockResolvedValue({
            sub: "user-123",
            role: "admin",
            email: "owner@example.test",
            sessionId: "session-123",
            status: "active"
        });
        const resolve = createSocketXPrincipalResolver(validateTokenForWs);

        await expect(resolve("signed-corex-jwt")).resolves.toEqual({
            userId: "user-123",
            role: "admin",
            email: "owner@example.test",
            sessionId: "session-123"
        });
        expect(validateTokenForWs).toHaveBeenCalledWith("signed-corex-jwt");
    });

    test("default resolver delegates to the shared session-aware authGuard validator", async () => {
        const validate = jest.spyOn(authGuard, "validateTokenForWs").mockResolvedValue({
            sub: "user-from-session",
            role: "user",
            sessionId: "session-from-db",
            status: "active"
        });
        const resolve = createSocketXPrincipalResolver();

        await expect(resolve("corex-session-token")).resolves.toMatchObject({
            userId: "user-from-session",
            sessionId: "session-from-db"
        });
        expect(validate).toHaveBeenCalledWith("corex-session-token");
        validate.mockRestore();
    });

    test("does not resolve a principal when the validated token has no user identity", async () => {
        const validateTokenForWs = jest.fn().mockResolvedValue({
            role: "user",
            sessionId: "session-without-sub"
        });
        const resolve = createSocketXPrincipalResolver(validateTokenForWs);

        await expect(resolve("token-without-sub")).resolves.toBeNull();
    });

    test("does not call the session validator for an empty token", async () => {
        const validateTokenForWs = jest.fn();
        const resolve = createSocketXPrincipalResolver(validateTokenForWs);

        await expect(resolve("")).resolves.toBeNull();
        expect(validateTokenForWs).not.toHaveBeenCalled();
    });

    test("propagates revoked, missing and inactive session failures", async () => {
        for (const reason of ["SESSION_REVOKED", "SESSION_NOT_FOUND", "USER_INACTIVE"]) {
            const validateTokenForWs = jest.fn().mockRejectedValue(new Error(reason));
            const resolve = createSocketXPrincipalResolver(validateTokenForWs);
            await expect(resolve("signed-corex-jwt")).rejects.toThrow(reason);
        }
    });

    test("maps session-store outages to a fail-closed transport error", async () => {
        const validateTokenForWs = jest.fn().mockRejectedValue(new Error("SESSION_STORE_UNAVAILABLE"));
        const verify = createSocketXAuthVerifier(validateTokenForWs);

        await expect(verify("signed-corex-jwt")).resolves.toEqual({
            ok: false,
            error: "AUTH_SESSION_STORE_UNAVAILABLE"
        });
    });

    test("maps invalid and revoked tokens to a generic authentication failure", async () => {
        const validateTokenForWs = jest.fn().mockRejectedValue(new Error("SESSION_REVOKED"));
        const verify = createSocketXAuthVerifier(validateTokenForWs);

        await expect(verify("signed-corex-jwt")).resolves.toEqual({
            ok: false,
            error: "TOKEN_INVALID"
        });
    });

    test("returns a normalized user identity for the compatibility verifier", async () => {
        const validateTokenForWs = jest.fn().mockResolvedValue({
            sub: "user-456",
            role: "user",
            status: "active"
        });
        const verify = createSocketXAuthVerifier(validateTokenForWs);

        await expect(verify("signed-corex-jwt")).resolves.toEqual({
            ok: true,
            userId: "user-456"
        });
    });
});
