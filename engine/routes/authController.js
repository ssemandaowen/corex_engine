"use strict";

/**
 * Auth Controller
 *
 * Routes:
 *   POST /api/auth/signin       — returns JWT
 *   POST /api/auth/signout      — revokes the session in corex_sessions
 *   POST /api/auth/register     — creates a new BASIC user (not admin)
 *   POST /api/auth/bootstrap    — creates the first admin (requires ADMIN_SECRET)
 *   GET  /api/auth/me           — returns current user profile
 */

const express = require("express");
const router  = express.Router();
const crypto  = require("crypto");
const db      = require("@core/services/postgres");
const pgStore = require("@core/services/pgStore");
const { hashPassword, verifyPassword, signToken, verifyToken } = require("@core/services/authService");
const authGuard = require("@core/middleware/authGuard");
const wsTicketService = require("@core/services/wsTicketService");

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function sanitizeUser(user) {
    const role = user.role === "basic" ? "user" : user.role;
    return {
        id:          user.id,
        email:       user.email,
        name:        user.name,
        role,
        status:      user.status,
        subscriptionTier: user.subscriptionTier || user.subscription_tier || "developer",
        lastLoginAt: user.lastLoginAt || user.last_login_at || null,
    };
}

function readBearerToken(req) {
    const header = String(req.headers.authorization || "").trim();
    if (!header) return null;
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return null;
    return token.trim();
}

function constantTimeSecretMatch(provided, expected) {
    const left = Buffer.from(String(provided || ""), "utf8");
    const right = Buffer.from(String(expected || ""), "utf8");
    return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function createAuthSession(userId, req) {
    if (!db.hasDbConfig()) {
        if (process.env.NODE_ENV === "production") {
            throw new Error("SESSION_STORE_UNAVAILABLE");
        }
        return null;
    }

    const sessionId = crypto.randomUUID();
    let rows;
    try {
        ({ rows } = await db.query(
            `INSERT INTO corex_sessions (session_id, user_id, ip_address, user_agent)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT DO NOTHING
             RETURNING session_id`,
            [
                sessionId,
                userId,
                req.ip || null,
                String(req.headers["user-agent"] || "").slice(0, 512) || null,
            ]
        ));
    } catch {
        throw new Error("SESSION_STORE_UNAVAILABLE");
    }

    if (!rows?.[0]?.session_id) throw new Error("SESSION_CREATE_FAILED");
    return sessionId;
}

// ─────────────────────────────────────────────────────────────────────────────
// Sign in
// ─────────────────────────────────────────────────────────────────────────────
// Inside your auth router configuration
const handleRegister = async (req, res) => {
    try {
        const email    = String(req.body?.email    || "").trim().toLowerCase();
        const password = String(req.body?.password || "");
        const name     = String(req.body?.name     || "").trim() || email;

        if (!email || !password) {
            return res.status(400).json({ success: false, error: "EMAIL_PASSWORD_REQUIRED" });
        }

        if (password.length < 8) {
            return res.status(400).json({ success: false, error: "PASSWORD_TOO_SHORT" });
        }

        const existing = await pgStore.getAuthUserByEmail(email);
        if (existing) {
            return res.status(409).json({ success: false, error: "EMAIL_EXISTS" });
        }

        const passwordHash = await hashPassword(password);

        // New public registrations are BASIC role — not operator, not admin
        const user = await pgStore.createUser({
            email,
            name,
            passwordHash,
            role:   "basic",
            status: "active",
        });

        const sessionId = await createAuthSession(user.id, req);

        const token = signToken({
            sub: user.id,
            role: user.role,
            email: user.email,
            sessionId,
        });

        return res.json({
            success: true,
            payload: {
                token,
                sessionId,
                authKey: null,
                user: sanitizeUser(user),
            },
        });

    } catch (err) {
        if (err.message === "SESSION_STORE_UNAVAILABLE" || err.message === "SESSION_CREATE_FAILED") {
            return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
        }
        return res.status(500).json({ success: false, error: "REGISTRATION_FAILED" });
    }
};

router.post("/signup", handleRegister);
router.post("/register", handleRegister);

router.post("/signin", async (req, res) => {
    try {
        const email    = String(req.body?.email    || "").trim().toLowerCase();
        const password = String(req.body?.password || "");

        if (!email || !password) {
            return res.status(400).json({ success: false, error: "EMAIL_PASSWORD_REQUIRED" });
        }

        const user = await pgStore.getAuthUserByEmail(email);
        if (!user || user.status !== "active") {
            return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS" });
        }

        const ok = await verifyPassword(password, user.password_hash);
        if (!ok) {
            return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS" });
        }

        // Create a session record for revocation support
        const sessionId = await createAuthSession(user.id, req);

        await pgStore.markLastLogin(user.id).catch(() => {});

        const token = signToken({
            sub:       user.id,
            role:      user.role,
            email:     user.email,
            sessionId,
        });

        return res.json({
            success: true,
            payload: {
                token,
                sessionId,
                user: sanitizeUser(user),
            },
        });

    } catch (err) {
        if (err.message === "SESSION_STORE_UNAVAILABLE" || err.message === "SESSION_CREATE_FAILED") {
            return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
        }
        return res.status(500).json({ success: false, error: "SIGNIN_FAILED" });
    }
});

// Browser WebSocket clients cannot attach an Authorization header. Exchange the
// authenticated REST bearer token for a short-lived, single-use upgrade ticket.
// The original JWT is kept server-side and revalidated when the ticket is consumed.
router.post("/ws-ticket", authGuard, (req, res) => {
    try {
        const token = readBearerToken(req);
        if (!token || !req.user?.sub) {
            return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        }
        const payload = wsTicketService.issue(token);
        return res.status(201).json({ success: true, payload });
    } catch (err) {
        const status = err.message === "WS_TICKET_CAPACITY_EXCEEDED" ? 503 : 500;
        return res.status(status).json({
            success: false,
            error: status === 503 ? "WS_TICKET_CAPACITY_EXCEEDED" : "WS_TICKET_ISSUE_FAILED",
        });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Sign out — revokes the session
// ─────────────────────────────────────────────────────────────────────────────

router.post("/signout", async (req, res) => {
    const token = readBearerToken(req);
    if (!token) return res.json({ success: true });

    let payload;
    try {
        payload = verifyToken(token);
    } catch {
        // Expired or malformed tokens are already unusable; sign-out is idempotent.
        return res.json({ success: true });
    }

    if (!db.hasDbConfig()) {
        if (process.env.NODE_ENV === "production") {
            return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
        }
        return res.json({ success: true });
    }

    if (!payload.sessionId) return res.json({ success: true });

    try {
        await db.query(
            `UPDATE corex_sessions
             SET revoked_at = NOW()
             WHERE session_id = $1 AND user_id = $2`,
            [payload.sessionId, payload.sub]
        );
        return res.json({ success: true });
    } catch {
        return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Register — creates a BASIC user (not admin, not pro)
// ─────────────────────────────────────────────────────────────────────────────

// Registration handled above via handleRegister

// ─────────────────────────────────────────────────────────────────────────────
// Bootstrap — creates the first admin account
// Requires ADMIN_SECRET env var to be set
// ─────────────────────────────────────────────────────────────────────────────

router.post("/bootstrap", async (req, res) => {
    const secret = process.env.ADMIN_SECRET;
    const key = req.headers["x-admin-key"];
    if (!constantTimeSecretMatch(key, secret)) {
        return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    }

    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const name = String(req.body?.name || "Admin").trim();

    if (!email || !password) {
        return res.status(400).json({ success: false, error: "EMAIL_PASSWORD_REQUIRED" });
    }
    if (password.length < 12) {
        return res.status(400).json({ success: false, error: "PASSWORD_TOO_SHORT" });
    }

    try {
        const passwordHash = await hashPassword(password);
        const user = await pgStore.createFirstAdmin({ email, name, passwordHash });
        return res.status(201).json({ success: true, payload: sanitizeUser(user) });
    } catch (err) {
        if (err.message === "FIRST_ADMIN_ALREADY_EXISTS") {
            return res.status(409).json({ success: false, error: "BOOTSTRAP_CLOSED" });
        }
        if (err.message === "EMAIL_EXISTS") {
            return res.status(409).json({ success: false, error: "EMAIL_EXISTS" });
        }
        return res.status(503).json({ success: false, error: "ADMIN_BOOTSTRAP_UNAVAILABLE" });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Current user profile
// ─────────────────────────────────────────────────────────────────────────────

router.get("/me", async (req, res) => {
    try {
        const token = readBearerToken(req);
        if (!token) return res.status(401).json({ success: false, error: "UNAUTHORIZED" });

        const payload = await authGuard.validateTokenForWs(token);
        const user = await pgStore.getUserById(payload.sub);
        if (!user || String(user.status || "").toLowerCase() !== "active") {
            return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
        }

        return res.json({ success: true, payload: sanitizeUser(user) });
    } catch (err) {
        if (err.message === "SESSION_STORE_UNAVAILABLE") {
            return res.status(503).json({ success: false, error: "AUTH_SESSION_STORE_UNAVAILABLE" });
        }
        return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    }
});

module.exports = router;
