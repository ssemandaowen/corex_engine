"use strict";

const { createWsUpgradeAuthenticator } = require("../services/wsUpgradeAuthenticator");

describe("wsUpgradeAuthenticator", () => {
    test("consumes a ticket once and revalidates its original JWT", async () => {
        const ticketService = { consume: jest.fn(() => "original-jwt") };
        const validateToken = jest.fn(async () => ({ sub: "user-1", role: "admin" }));
        const authenticate = createWsUpgradeAuthenticator({ ticketService, validateToken });

        const user = await authenticate({
            url: "/ws?ticket=one-time-ticket",
            headers: { host: "localhost:3000" },
        });

        expect(ticketService.consume).toHaveBeenCalledWith("one-time-ticket");
        expect(validateToken).toHaveBeenCalledWith("original-jwt");
        expect(user).toEqual({ sub: "user-1", role: "admin" });
    });

    test("rejects an invalid ticket without falling back to a legacy JWT query", async () => {
        const ticketService = { consume: jest.fn(() => null) };
        const validateToken = jest.fn();
        const authenticate = createWsUpgradeAuthenticator({ ticketService, validateToken });

        const user = await authenticate({
            url: "/ws?ticket=expired&token=legacy-jwt",
            headers: { host: "localhost:3000" },
        });

        expect(user).toBeNull();
        expect(validateToken).not.toHaveBeenCalled();
    });

    test("rejects a ticket when its underlying JWT session has been revoked", async () => {
        const ticketService = { consume: jest.fn(() => "revoked-jwt") };
        const validateToken = jest.fn(async () => { throw new Error("SESSION_REVOKED"); });
        const authenticate = createWsUpgradeAuthenticator({ ticketService, validateToken });

        const user = await authenticate({
            url: "/ws?ticket=single-use-ticket",
            headers: { host: "localhost:3000" },
        });

        expect(user).toBeNull();
        expect(validateToken).toHaveBeenCalledWith("revoked-jwt");
    });

    test("supports the bearer header and temporary legacy query fallback", async () => {
        const ticketService = { consume: jest.fn() };
        const validateToken = jest.fn(async (token) => ({ sub: token }));
        const authenticate = createWsUpgradeAuthenticator({ ticketService, validateToken });

        const headerUser = await authenticate({
            url: "/ws",
            headers: { host: "localhost:3000", authorization: "Bearer header-jwt" },
        });
        const legacyUser = await authenticate({
            url: "/ws?token=legacy-jwt",
            headers: { host: "localhost:3000" },
        });

        expect(headerUser).toEqual({ sub: "header-jwt" });
        expect(legacyUser).toEqual({ sub: "legacy-jwt" });
        expect(validateToken).toHaveBeenNthCalledWith(1, "header-jwt");
        expect(validateToken).toHaveBeenNthCalledWith(2, "legacy-jwt");
    });
});
