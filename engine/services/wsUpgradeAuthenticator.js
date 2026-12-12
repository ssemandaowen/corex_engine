"use strict";

function createWsUpgradeAuthenticator({ ticketService, validateToken }) {
    if (!ticketService || typeof ticketService.consume !== "function") {
        throw new TypeError("ticketService.consume is required");
    }
    if (typeof validateToken !== "function") {
        throw new TypeError("validateToken is required");
    }

    return async function authenticateUpgrade(request) {
        const url = new URL(request.url, `http://${request.headers?.host || "localhost"}`);
        const ticket = String(url.searchParams.get("ticket") || "").trim();

        if (ticket) {
            const token = ticketService.consume(ticket);
            if (!token) return null;
            try {
                return await validateToken(token);
            } catch {
                return null;
            }
        }

        const authHeader = String(request.headers?.authorization || "");
        const [scheme, headerToken] = authHeader.split(" ");
        const bearer = (scheme === "Bearer" && headerToken)
            ? headerToken
            : String(url.searchParams.get("token") || "").trim(); // Legacy client compatibility only.
        if (!bearer) return null;

        try {
            return await validateToken(bearer);
        } catch {
            return null;
        }
    };
}

module.exports = { createWsUpgradeAuthenticator };
