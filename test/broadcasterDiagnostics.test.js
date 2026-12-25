"use strict";

jest.mock("@core/core/engine", () => ({ getFeedMetrics: () => ({}) }));
jest.mock("@core/strategyLoader", () => ({ getAllStrategies: () => [] }));
jest.mock("corex-broker-contract", () => ({
    mt5Bridge: {
        getStatus: () => ({}),
        getAccountSnapshot: () => null,
        getPositions: () => [],
    },
}));

const WebSocket = require("ws");
const broadcaster = require("../engine/services/broadcaster");

describe("WebSocket delivery diagnostics", () => {
    let originalWss;

    beforeEach(() => {
        originalWss = broadcaster.wss;
    });

    afterEach(() => {
        broadcaster.wss = originalWss;
    });

    test("message sequence increases monotonically", () => {
        const first = JSON.parse(broadcaster._stringifyWsMessage("TEST", {}));
        const second = JSON.parse(broadcaster._stringifyWsMessage("TEST", {}));
        expect(second.meta.sequence).toBeGreaterThan(first.meta.sequence);
        expect(first.meta.eventId).toBeTruthy();
        expect(second.meta.ts).toBeTruthy();
    });

    test("reports only the authenticated user's live WebSocket diagnostics", () => {
        const ws = {
            userId: "tenant-a",
            readyState: WebSocket.OPEN,
            connectedAt: 100,
            lastPongAt: 200,
            lastEventAt: 250,
            lastEventSequence: 17,
            lastDropReason: null,
            bufferedAmount: 128,
        };
        broadcaster.wss = { clients: new Set([ws]) };

        expect(broadcaster.getClientDiagnosticsForUser("tenant-a")).toMatchObject({
            connected: true,
            sessions: [{
                connected: true,
                connectedAt: 100,
                lastPongAt: 200,
                lastEventAt: 250,
                lastEventSequence: 17,
                bufferedAmount: 128,
            }],
        });
        expect(broadcaster.getClientDiagnosticsForUser("tenant-b")).toMatchObject({
            connected: false,
            sessions: [],
            lastDisconnect: null,
        });
    });

    test("records a structured drop and close reason for backpressure termination", () => {
        const ws = {
            userId: "tenant-a",
            readyState: WebSocket.OPEN,
            bufferedAmount: 8 * 1024 * 1024,
            _bufferMisses: 2,
            terminate: jest.fn(),
        };
        broadcaster._safeSend(ws, "{}");
        expect(ws.lastDropReason).toBe("BACKPRESSURE_BUFFER_LIMIT");
        expect(ws.lastCloseReason).toBe("BACKPRESSURE_LIMIT");
        expect(ws.terminate).toHaveBeenCalledTimes(1);
    });

    test("records event sequence and last-event time after a successful send", () => {
        const ws = {
            userId: "tenant-a",
            readyState: WebSocket.OPEN,
            bufferedAmount: 0,
            send: jest.fn(),
        };
        const message = broadcaster._stringifyWsMessage("TEST", {});
        const parsed = JSON.parse(message);
        expect(broadcaster._safeSend(ws, message)).toBe(true);
        expect(ws.lastEventSequence).toBe(parsed.meta.sequence);
        expect(ws.lastEventAt).toBeGreaterThan(0);
    });
});
