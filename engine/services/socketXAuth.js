"use strict";

const authGuard = require("@core/middleware/authGuard");

function createSocketXPrincipalResolver(validateTokenForWs = authGuard.validateTokenForWs) {
    if (typeof validateTokenForWs !== "function") {
        throw new Error("SOCKETX_SESSION_VALIDATOR_REQUIRED");
    }

    return async function resolveSocketXPrincipal(token) {
        if (typeof token !== "string" || !token.trim()) return null;

        // CoreX JWTs use the 'sub' claim; Socket_X principals use userId. The
        // shared validator also checks persisted session revocation and status.
        const payload = await validateTokenForWs(token);
        const userId = payload?.userId || payload?.sub || payload?.id || null;
        if (!userId) return null;

        return {
            userId: String(userId),
            role: payload.role || "user",
            email: payload.email || null,
            sessionId: payload.sessionId || null
        };
    };
}

function createSocketXAuthVerifier(validateTokenForWs = authGuard.validateTokenForWs) {
    const resolvePrincipal = createSocketXPrincipalResolver(validateTokenForWs);

    return async function verifySocketXToken(token) {
        try {
            const principal = await resolvePrincipal(token);
            if (!principal) return { ok: false, error: "TOKEN_NO_USER" };
            return { ok: true, userId: principal.userId };
        } catch (error) {
            if (error?.message === "SESSION_STORE_UNAVAILABLE") {
                return { ok: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" };
            }
            return { ok: false, error: "TOKEN_INVALID" };
        }
    };
}

module.exports = {
    createSocketXPrincipalResolver,
    createSocketXAuthVerifier
};
