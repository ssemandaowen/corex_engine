"use strict";

/**
 * Socket_X WebSocket transport (engine-owned).
 *
 * The gateway package owns the protocol, connection state and identity rules;
 * this module owns only the wire. It is deliberately a `noServer` WebSocket
 * server so that `engine/server.js` stays the single upgrade dispatcher, the
 * same way `/ws` is handled.
 *
 * The protocol server is resolved lazily per connection because the HTTP server
 * listens before the Socket_X composition is necessarily started. A connection
 * that arrives before the execution chain exists is closed rather than dropped
 * silently, so a client sees a deterministic failure instead of a hang.
 */

const WebSocket = require("ws");
const logger = require("@utils/logger");

const log = logger.createModuleLogger("SOCKETX_TRANSPORT", { category: "server", ui: true });

// Protocol invariant: envelopes are small control messages. This bounds memory
// from a single malicious frame; it is not a tunable operational setting.
const MAX_PAYLOAD_BYTES = 256 * 1024;
const NOT_READY_CLOSE_CODE = 1011;

class SocketXTransport {
    constructor() {
        this.wss = null;
        this.getServer = null;
    }

    initServer({ getServer } = {}) {
        if (this.wss) return this.wss;
        if (typeof getServer !== "function") {
            throw new Error("SOCKETX_TRANSPORT_SERVER_PROVIDER_REQUIRED");
        }

        this.getServer = getServer;
        this.wss = new WebSocket.Server({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
        this.wss.on("connection", (ws, request) => this._handleConnection(ws, request));
        return this.wss;
    }

    isMounted() {
        return Boolean(this.wss);
    }

    /**
     * Hand an HTTP upgrade to the Socket_X protocol server.
     * @returns {boolean} false when the transport is not mounted, so the caller
     *                    can fall through to its own rejection path.
     */
    handleUpgrade(request, socket, head) {
        if (!this.wss) return false;
        this.wss.handleUpgrade(request, socket, head, (ws) => {
            this.wss.emit("connection", ws, request);
        });
        return true;
    }

    _handleConnection(ws, request) {
        const socketXServer = typeof this.getServer === "function" ? this.getServer() : null;
        if (!socketXServer) {
            log.warn("[SOCKETX] Connection rejected: execution chain not started");
            try { ws.close(NOT_READY_CLOSE_CODE, "SOCKETX_NOT_READY"); } catch { /* best effort */ }
            return;
        }

        try {
            socketXServer.handleConnection(ws, request);
        } catch (err) {
            log.error(`[SOCKETX] Connection setup failed: ${err?.message || err}`);
            try { ws.close(NOT_READY_CLOSE_CODE, "SOCKETX_SETUP_FAILED"); } catch { /* best effort */ }
        }
    }

    close() {
        if (!this.wss) return;
        for (const client of this.wss.clients) {
            try { client.terminate(); } catch { /* best effort */ }
        }
        try { this.wss.close(); } catch { /* best effort */ }
        this.wss = null;
        this.getServer = null;
    }
}

module.exports = new SocketXTransport();
module.exports.SocketXTransport = SocketXTransport;
module.exports.MAX_PAYLOAD_BYTES = MAX_PAYLOAD_BYTES;
