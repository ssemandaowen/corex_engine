"use strict";

const { MessageEnvelope } = require("corex-gateway");

describe("SocketX protocol compatibility", () => {
    test("parses and preserves existing 1.0 command envelopes", () => {
        const raw = {
            schemaVersion: "1.0",
            messageId: "m1",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
            mode: "paper",
            type: "command",
            timestamp: new Date().toISOString(),
            payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        };
        const parsed = MessageEnvelope.parse(raw);
        expect(parsed.valid).toBe(true);
        expect(parsed.envelope.schemaVersion).toBe("1.0");
        expect(parsed.envelope.runtimeId).toBe(raw.runtimeId);
    });

    test("accepts 2.0 envelope with correlation and scope metadata", () => {
        const raw = {
            schemaVersion: "2.0",
            kind: "command",
            operation: "broker.order.submit",
            messageId: "m2",
            correlationId: "req-1",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
            mode: "paper",
            scope: { accountId: "cx_pap_ok", runtimeId: "u1::Alpha::EURUSD::PAPER" },
            type: "command",
            timestamp: new Date().toISOString(),
            payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        };
        expect(MessageEnvelope.parse(raw).valid).toBe(true);
    });

    test("rejects unsupported protocol versions", () => {
        const raw = {
            schemaVersion: "9.9",
            messageId: "m3",
            runtimeId: "u1::Alpha::EURUSD::PAPER",
            mode: "paper",
            type: "command",
            timestamp: new Date().toISOString(),
            payload: { action: "BUY", symbol: "EURUSD", quantity: 1 },
        };
        expect(MessageEnvelope.parse(raw).valid).toBe(false);
    });
});
