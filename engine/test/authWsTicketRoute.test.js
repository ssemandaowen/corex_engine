"use strict";

jest.mock("@core/services/postgres", () => ({ query: jest.fn(), hasDbConfig: jest.fn(() => false) }));
jest.mock("@core/services/pgStore", () => ({}));
jest.mock("@core/services/authService", () => ({
    hashPassword: jest.fn(),
    verifyPassword: jest.fn(),
    signToken: jest.fn(),
    verifyToken: jest.fn(),
}));

const mockAuthGuard = jest.fn((req, res, next) => next());
mockAuthGuard.validateTokenForWs = jest.fn();
jest.mock("@core/middleware/authGuard", () => mockAuthGuard);

const authController = require("../routes/authController");
const wsTicketService = require("../services/wsTicketService");

const ticketRoute = authController.stack.find(
    (layer) => layer.route && layer.route.path === "/ws-ticket" && layer.route.methods.post
);

function makeResponse() {
    let statusCode = 200;
    let body = null;
    return {
        status(code) { statusCode = code; return this; },
        json(value) { body = value; return this; },
        result() { return { statusCode, body }; },
    };
}

describe("POST /api/auth/ws-ticket", () => {
    test("is protected by authGuard and returns a single-use ticket", () => {
        expect(ticketRoute).toBeDefined();
        expect(ticketRoute.route.stack[0].handle).toBe(mockAuthGuard);

        const req = {
            headers: { authorization: "Bearer session-jwt" },
            user: { sub: "user-1" },
        };
        const res = makeResponse();
        ticketRoute.route.stack[1].handle(req, res);

        const result = res.result();
        expect(result.statusCode).toBe(201);
        expect(result.body.success).toBe(true);
        expect(result.body.payload.expiresAt).toBeGreaterThan(Date.now());
        expect(wsTicketService.consume(result.body.payload.ticket)).toBe("session-jwt");
        expect(wsTicketService.consume(result.body.payload.ticket)).toBeNull();
    });

    test("rejects a missing bearer token", () => {
        const req = { headers: {}, user: { sub: "user-1" } };
        const res = makeResponse();
        ticketRoute.route.stack[1].handle(req, res);

        expect(res.result().statusCode).toBe(401);
        expect(res.result().body.error).toBe("UNAUTHORIZED");
    });
});
