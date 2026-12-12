"use strict";

const wsTicketService = require("../services/wsTicketService");

describe("wsTicketService", () => {
    test("issues a random ticket and permits exactly one successful consume", () => {
        const now = 1_900_000_000_000;
        const first = wsTicketService.issue("signed-jwt-one", now);
        const second = wsTicketService.issue("signed-jwt-two", now);

        expect(first.ticket).toMatch(/^[A-Za-z0-9_-]{40,}$/);
        expect(first.ticket).not.toBe(second.ticket);
        expect(first.expiresAt).toBe(now + wsTicketService.TICKET_TTL_MS);
        expect(wsTicketService.consume(first.ticket, now)).toBe("signed-jwt-one");
        expect(wsTicketService.consume(first.ticket, now)).toBeNull();
    });

    test("rejects expired tickets and consumes them permanently", () => {
        const now = 1_900_000_100_000;
        const issued = wsTicketService.issue("signed-jwt-expired", now);

        expect(wsTicketService.consume(issued.ticket, issued.expiresAt)).toBeNull();
        expect(wsTicketService.consume(issued.ticket, issued.expiresAt)).toBeNull();
    });

    test("requires a non-empty bearer token", () => {
        expect(() => wsTicketService.issue("  ")).toThrow("WS_TICKET_TOKEN_REQUIRED");
    });
});
