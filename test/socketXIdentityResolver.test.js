"use strict";

const SocketXIdentityResolver = require("../engine/core/execution/SocketXIdentityResolver");

describe("SocketXIdentityResolver", () => {
    function setup(entryOverrides = {}) {
        const accountRepository = {
            getByAccountId: jest.fn(async (accountId) => accountId === "cx_pap_ok"
                ? { accountId, userId: "u1", type: "paper", status: "active" }
                : null),
        };
        const runtimeRegistry = {
            get: jest.fn((runtimeId) => runtimeId === "u1::Alpha::EURUSD::PAPER"
                ? { runtimeId, userId: "u1", accountId: "cx_pap_ok", mode: "PAPER", broker: {} }
                : null),
        };
        const resolver = new SocketXIdentityResolver({
            accountRepository,
            runtimeRegistry,
            authPrincipalResolver: jest.fn(async () => ({ sub: "u1" })),
        });
        return { resolver, accountRepository, runtimeRegistry };
    }

    test("resolves account and runtime from authenticated principal", async () => {
        const { resolver } = setup();
        await expect(resolver.resolve({
            authToken: "jwt",
            accountId: "cx_pap_ok",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
        })).resolves.toEqual(expect.objectContaining({
            userId: "u1",
            accountId: "cx_pap_ok",
            mode: "PAPER",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
        }));
    });

    test("rejects account not owned by the principal", async () => {
        const { resolver } = setup();
        await expect(resolver.resolve({
            authToken: "jwt",
            accountId: "cx_pap_other",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
        })).rejects.toMatchObject({ reasonCode: "UNAUTHORIZED" });
    });

    test("rejects runtime owned by another principal", async () => {
        const { resolver } = setup();
        resolver.runtimeRegistry.get.mockReturnValue({
            runtimeId: "u2::Alpha::EURUSD::PAPER",
            userId: "u2",
            accountId: "cx_pap_ok",
            mode: "PAPER",
            broker: {},
        });
        await expect(resolver.resolve({
            authToken: "jwt",
            accountId: "cx_pap_ok",
            runtimeId: "u2::Alpha::EURUSD::PAPER",
        })).rejects.toMatchObject({ reasonCode: "UNAUTHORIZED" });
    });

    test("rejects runtime/account mode mismatch", async () => {
        const { resolver } = setup();
        resolver.runtimeRegistry.get.mockReturnValue({
            runtimeId: "u1::Alpha::EURUSD::LIVE",
            userId: "u1",
            accountId: "cx_pap_ok",
            mode: "LIVE",
            broker: {},
        });
        await expect(resolver.resolve({
            authToken: "jwt",
            accountId: "cx_pap_ok",
            runtimeId: "u1::Alpha::EURUSD::LIVE",
        })).rejects.toMatchObject({ reasonCode: "UNAUTHORIZED" });
    });
});
