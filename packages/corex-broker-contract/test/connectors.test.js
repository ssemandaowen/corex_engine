"use strict";

const MetaApiConnector = require("../src/connectors/MetaApiConnector");

describe("Connectors", () => {
    describe("MetaApiConnector", () => {
        test("constructor stores config, userId, mode", () => {
            const connector = new MetaApiConnector({ userId: "u1", mode: "LIVE" });
            expect(connector.type).toBe("METAAPI");
            expect(connector.userId).toBe("u1");
            expect(connector.mode).toBe("LIVE");
        });

        test("execution fails closed until a verified transport exists", async () => {
            const connector = new MetaApiConnector({ userId: "u1", mode: "LIVE" });
            await expect(connector.executeOrder({ symbol: "EURUSD", side: "long", quantity: 1, price: 1.1 }))
                .resolves.toMatchObject({ success: false, code: "LIVE_CONNECTOR_NOT_IMPLEMENTED" });
        });

        test("position snapshot is unavailable rather than a fabricated empty account", async () => {
            const connector = new MetaApiConnector();
            await expect(connector.getPositionSnapshot("EURUSD"))
                .rejects.toMatchObject({ code: "LIVE_CONNECTOR_NOT_IMPLEMENTED" });
        });

        test("equity snapshot is unavailable rather than a fabricated zero", async () => {
            const connector = new MetaApiConnector();
            await expect(connector.getEquity())
                .rejects.toMatchObject({ code: "LIVE_CONNECTOR_NOT_IMPLEMENTED" });
        });

        test("liquidation fails closed until a verified transport exists", async () => {
            const connector = new MetaApiConnector();
            await expect(connector.liquidatePosition("EURUSD", "r1"))
                .resolves.toMatchObject({ success: false, code: "LIVE_CONNECTOR_NOT_IMPLEMENTED" });
        });
    });
});
