"use strict";

/**
 * CoreX Auth Guard
 *
 * Single authentication path:
 *   Bearer JWT token (web UI sessions)
 *   → decode JWT → check expiry → check corex_sessions for revocation → attach req.user
 *
 * A revoked JWT (user signed out) returns 401 even if the token is not expired.
 */

const logger     = require("@utils/logger");
const db         = require("@core/services/postgres");
const { verifyToken } = require("@core/services/authService");

// ─────────────────────────────────────────────────────────────────────────────
// Token extraction helpers
// ─────────────────────────────────────────────────────────────────────────────

function readBearerToken(req) {
    const header = req.headers.authorization;
    if (!header || typeof header !== "string") return null;
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return null;
    return token.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// JWT session validation (checks corex_sessions table)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Verify a JWT and check it has not been revoked in corex_sessions.
 * Updates last_seen on valid sessions.
 *
 * @param {string} token
 * @returns {object} payload with { sub, role, email, sessionId }
 * @throws {Error} if token is invalid, expired, or session is revoked
 */
async function verifyJwtWithSession(token) {
    const payload = verifyToken(token);
    const hasSessionStore = db.hasDbConfig();

    // Token-only authentication is a development-only fallback for sessions
    // that were deliberately issued without a database session record.
    if (!hasSessionStore) {
        if (payload.sessionId || process.env.NODE_ENV === "production") {
            throw new Error("SESSION_STORE_UNAVAILABLE");
        }
        return payload;
    }

    if (!payload.sessionId) {
        throw new Error("SESSION_NOT_FOUND");
    }

    let session;
    try {
        const { rows } = await db.query(
            `SELECT s.id, s.revoked_at, u.role, u.email, u.status
             FROM corex_sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.session_id = $1 AND s.user_id = $2
             LIMIT 1`,
            [payload.sessionId, payload.sub]
        );
        session = rows[0] || null;
    } catch (err) {
        logger.error(`[authGuard] Session store unavailable: ${err.message}`);
        throw new Error("SESSION_STORE_UNAVAILABLE");
    }

    if (!session) throw new Error("SESSION_NOT_FOUND");
    if (session.revoked_at) throw new Error("SESSION_REVOKED");
    if (String(session.status || "").toLowerCase() !== "active") {
        throw new Error("USER_INACTIVE");
    }

    // Refresh authorization claims from the current user row, not stale JWT claims.
    db.query(
        `UPDATE corex_sessions SET last_seen = NOW()
         WHERE session_id = $1 AND user_id = $2`,
        [payload.sessionId, payload.sub]
    ).catch(() => {});

    return {
        ...payload,
        role: session.role,
        email: session.email,
        status: session.status
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main middleware
// ─────────────────────────────────────────────────────────────────────────────

async function authGuard(req, res, next) {
    const token = readBearerToken(req);
    if (token) {
        try {
            const payload = await verifyJwtWithSession(token);
            req.user = {
                sub:       payload.sub,
                role:      payload.role,
                email:     payload.email,
                sessionId: payload.sessionId,
            };
            return next();
        } catch (err) {
            const msg = err.message || "";
            if (msg === "SESSION_REVOKED" || msg === "SESSION_NOT_FOUND" || msg === "USER_INACTIVE") {
                logger.warn(`[authGuard] Invalid or inactive session attempt from ${req.ip}`);
                return res.status(401).json({ success: false, error: "SESSION_REVOKED" });
            }
            if (msg === "SESSION_STORE_UNAVAILABLE") {
                return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
            }
        }
    }

    logger.warn(`[authGuard] Unauthorized access attempt from ${req.ip} ${req.method} ${req.path}`);
    return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
}

/**
 * Extract and validate token without Express req/res (used by WS upgrade handler).
 * @param {string} token - raw JWT string
 * @returns {object} user payload
 * @throws if invalid/expired/revoked
 */
async function validateTokenForWs(token) {
    if (!token) throw new Error("NO_TOKEN");
    return verifyJwtWithSession(token);
}

module.exports = authGuard;
module.exports.validateTokenForWs = validateTokenForWs;