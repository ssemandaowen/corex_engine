"use strict";

const crypto = require("crypto");

const TICKET_TTL_MS = 30_000;
const MAX_PENDING_TICKETS = 10_000;
const tickets = new Map();

function purgeExpired(now = Date.now()) {
    for (const [ticket, entry] of tickets) {
        if (entry.expiresAt <= now) tickets.delete(ticket);
    }
}

function issue(token, now = Date.now()) {
    const value = String(token || "").trim();
    if (!value) throw new Error("WS_TICKET_TOKEN_REQUIRED");

    purgeExpired(now);
    if (tickets.size >= MAX_PENDING_TICKETS) {
        throw new Error("WS_TICKET_CAPACITY_EXCEEDED");
    }

    const ticket = crypto.randomBytes(32).toString("base64url");
    const expiresAt = now + TICKET_TTL_MS;
    tickets.set(ticket, { token: value, expiresAt });
    return { ticket, expiresAt };
}

function consume(ticket, now = Date.now()) {
    const key = String(ticket || "").trim();
    if (!key) return null;

    const entry = tickets.get(key);
    if (!entry) return null;

    // Delete before returning so concurrent/replayed upgrades cannot reuse it.
    tickets.delete(key);
    if (entry.expiresAt <= now) return null;

    return entry.token;
}

module.exports = {
    issue,
    consume,
    purgeExpired,
    TICKET_TTL_MS,
};
