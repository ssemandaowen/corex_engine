"use strict";

const crypto = require("crypto");
const { MessageEnvelope, REASON_CODES } = require("./MessageEnvelope");
const { SocketXConnection } = require("./SocketXConnection");
const { parseAccountId } = require("../account/AccountId");
const { Account } = require("../account/Account");

class SocketXServer {
    static _authVerifier = null;

    static setAuthVerifier(verifier) {
        SocketXServer._authVerifier = verifier;
    }

    constructor({ transport, onConnection, onCommand, accountResolver, identityResolver } = {}) {
        this.transport = transport;
        this.onConnection = onConnection || (() => {});
        this.onCommand = typeof onCommand === "function" ? onCommand : null;
        this.accountResolver = accountResolver || null;
        this.identityResolver = identityResolver || null;
        this.connections = new Map();
        this.runtimeIdClaims = new Map();
        this.runtimeIdDedup = new Map();
        this.accountObservers = new Map();
        this._server = null;
    }

    handleConnection(socket) {
        const connectionId = crypto.randomUUID();
        let connection = null;

        const sendEnvelope = (envelope) => {
            const data = JSON.stringify(envelope.toJSON());
            if (typeof socket.send === "function") {
                socket.send(data);
            }
        };

        connection = new SocketXConnection({
            id: connectionId,
            socket,
            runtimeId: null,
            mode: null,
            server: this,
        });

        this.connections.set(connectionId, connection);

        socket.on("message", async (raw) => {
            connection.markActivity();

            const parsed = MessageEnvelope.parse(raw.toString());

            if (!parsed.valid) {
                const reject = MessageEnvelope.reject({
                    runtimeId: "unknown",
                    mode: "paper",
                    originalMessageId: null,
                    reasonCode: "INVALID_ENVELOPE",
                    reasonMessage: parsed.error,
                });
                sendEnvelope(reject);
                return;
            }

            const envelope = parsed.envelope;

            if (!connection.isClaimed) {
                if (envelope.payload.eventType === "HELLO" || envelope.type === "command") {
                    return this._handleHello(connection, envelope, sendEnvelope);
                }
                const reject = MessageEnvelope.reject({
                    runtimeId: envelope.runtimeId || "unknown",
                    mode: envelope.mode || "paper",
                    originalMessageId: envelope.messageId,
                    reasonCode: "UNAUTHORIZED",
                    reasonMessage: "Send HELLO first",
                });
                sendEnvelope(reject);
                return;
            }

            if (envelope.type === "event" && envelope.payload.eventType === "PONG") {
                connection.resetPongCount();
                return;
            }

            const commandAccountId = envelope.scope?.accountId || envelope.payload.accountId;
            const commandRuntimeId = envelope.scope?.runtimeId || envelope.payload.runtimeId || envelope.runtimeId;
            const accountMismatch = commandAccountId && commandAccountId !== connection.accountId;
            const runtimeMismatch = commandRuntimeId !== connection.runtimeId && commandRuntimeId !== connection.accountId;
            if (accountMismatch || runtimeMismatch) {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "UNAUTHORIZED",
                    reasonMessage: "Command identity does not match the authenticated connection",
                });
                sendEnvelope(reject);
                return;
            }

            if (envelope.type !== "command") return;

            const lifecycleAction = String(envelope.payload.action || "").toUpperCase();
            if (lifecycleAction === "CLOSE") {
                this._releaseClaim(connection.id);
                this._removeObserver(connection);
                const ack = MessageEnvelope.ack({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                });
                sendEnvelope(ack);
                connection.destroy();
                this.connections.delete(connection.id);
                return;
            }

            if (lifecycleAction === "PAUSE") {
                connection.isPaused = true;
                const ack = MessageEnvelope.ack({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                });
                sendEnvelope(ack);
                return;
            }

            if (lifecycleAction === "RESUME") {
                connection.isPaused = false;
                const ack = MessageEnvelope.ack({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                });
                sendEnvelope(ack);
                return;
            }

            if (connection.role === "observer") {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "UNAUTHORIZED",
                    reasonMessage: "Observer role cannot submit trading commands",
                });
                sendEnvelope(reject);
                return;
            }

            if (connection.isPaused) {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "CONNECTION_PAUSED",
                    reasonMessage: "Connection is paused — send RESUME before trading commands",
                });
                sendEnvelope(reject);
                return;
            }

            if (this.isDuplicate(connection.runtimeId, envelope.messageId)) {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "DUPLICATE_COMMAND",
                    reasonMessage: "messageId already processed",
                });
                sendEnvelope(reject);
                return;
            }

            if (!connection.checkRateLimit()) {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "RATE_LIMITED",
                    reasonMessage: "Too many commands",
                });
                sendEnvelope(reject);
                return;
            }

            try {
                if (!this.onCommand) {
                    throw Object.assign(new Error("SOCKETX_INBOX_NOT_CONFIGURED"), { reasonCode: "BROKER_ERROR" });
                }
                const submitted = await this.onCommand(connection, envelope);
                const operation = submitted?.operation || submitted;
                this.recordMessageProcessed(connection.runtimeId, envelope.messageId);

                sendEnvelope(MessageEnvelope.ack({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    operationId: operation?.operationId || submitted?.job?.id || null,
                    status: operation?.status || "QUEUED",
                }));
            } catch (err) {
                const reject = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: err?.reasonCode || "BROKER_ERROR",
                    reasonMessage: err?.message || "Command could not be durably accepted",
                });
                sendEnvelope(reject);
            }
        });

        socket.on("close", () => {
            this._releaseClaim(connectionId);
            this._removeObserver(connection);
            if (connection) connection.destroy();
            this.connections.delete(connectionId);
        });

        socket.on("error", () => {
            this._releaseClaim(connectionId);
            this._removeObserver(connection);
            if (connection) connection.destroy();
            this.connections.delete(connectionId);
        });
    }

    async _handleHello(connection, envelope, sendEnvelope) {
        const accountId = envelope.payload.accountId || envelope.scope?.accountId || null;
        const runtimeInEnvelope = envelope.payload.runtimeId || envelope.scope?.runtimeId;
        const requestedRuntimeId = runtimeInEnvelope || (parseAccountId(String(envelope.runtimeId || "")).valid ? null : envelope.runtimeId);
        const role = envelope.payload.role || "controller";
        const mode = (envelope.mode || "paper").toLowerCase();
        const authToken = envelope.payload.authToken || null;

        const roleError = this._validateRole(role);
        if (roleError) {
            const reject = MessageEnvelope.reject({
                runtimeId: accountId || "unknown",
                mode,
                originalMessageId: envelope.messageId,
                reasonCode: "INVALID_ENVELOPE",
                reasonMessage: roleError,
            });
            sendEnvelope(reject);
            this._closeSocket(connection);
            return;
        }

        const parsed = accountId ? parseAccountId(accountId) : { valid: false };
        if (!parsed.valid) {
            const reject = MessageEnvelope.reject({
                runtimeId: accountId || "unknown",
                mode,
                originalMessageId: envelope.messageId,
                reasonCode: "INVALID_ENVELOPE",
                reasonMessage: parsed.reason || "Invalid account ID",
            });
            sendEnvelope(reject);
            this._closeSocket(connection);
            return;
        }

        let accountType = parsed.type;
        let accountUserId = null;
        let authResult = null;
        let resolvedIdentity = null;

        if (this.identityResolver) {
            try {
                resolvedIdentity = await this.identityResolver.resolve({
                    authToken,
                    accountId,
                    runtimeId: requestedRuntimeId,
                });
                if (String(resolvedIdentity?.accountId || "") !== String(accountId)
                    || String(resolvedIdentity?.runtimeId || "") !== String(requestedRuntimeId || "")) {
                    throw Object.assign(new Error("RESOLVED_IDENTITY_MISMATCH"), { reasonCode: "UNAUTHORIZED" });
                }
                accountType = resolvedIdentity.account?.type || accountType;
                accountUserId = resolvedIdentity.userId || null;
            } catch (err) {
                const reject = MessageEnvelope.reject({
                    runtimeId: requestedRuntimeId || accountId || "unknown",
                    mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: err.reasonCode || "UNAUTHORIZED",
                    reasonMessage: err.message,
                });
                sendEnvelope(reject);
                this._closeSocket(connection);
                return;
            }
        } else {
            if (this.accountResolver) {
                const resolved = await this.accountResolver(accountId);
                if (!resolved) {
                    const reject = MessageEnvelope.reject({
                        runtimeId: accountId,
                        mode,
                        originalMessageId: envelope.messageId,
                        reasonCode: "NOT_FOUND",
                        reasonMessage: "Account not found",
                    });
                    sendEnvelope(reject);
                    this._closeSocket(connection);
                    return;
                }
                accountType = resolved.type;
                accountUserId = resolved.userId || null;
            }

            const verification = SocketXServer._verifyToken(authToken);
            authResult = verification && typeof verification.then === "function"
                ? await verification
                : verification;
            if (!authResult.ok) {
                const reject = MessageEnvelope.reject({
                    runtimeId: accountId,
                    mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "UNAUTHORIZED",
                    reasonMessage: `Authentication required: ${authResult.error}`,
                });
                sendEnvelope(reject);
                this._closeSocket(connection);
                return;
            }

            if (accountUserId && accountUserId !== authResult.userId) {
                const reject = MessageEnvelope.reject({
                    runtimeId: requestedRuntimeId || accountId || "unknown",
                    mode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "UNAUTHORIZED",
                    reasonMessage: "Account does not belong to authenticated user",
                });
                sendEnvelope(reject);
                this._closeSocket(connection);
                return;
            }
        }

        const resolvedMode = String(resolvedIdentity?.mode || (accountType === "live" ? "LIVE" : "PAPER")).toLowerCase();

        if (role === "controller") {
            const claimedAccountId = resolvedIdentity?.accountId || accountId;
            if (this.runtimeIdClaims.has(claimedAccountId)) {
                const existingConnId = this.runtimeIdClaims.get(claimedAccountId);
                if (existingConnId !== connection.id && this.connections.has(existingConnId)) {
                    const reject = MessageEnvelope.reject({
                        runtimeId: resolvedIdentity?.runtimeId || requestedRuntimeId || claimedAccountId,
                        mode: resolvedMode,
                        originalMessageId: envelope.messageId,
                        reasonCode: "SESSION_CONFLICT",
                        reasonMessage: "Account already has an active controller",
                    });
                    sendEnvelope(reject);
                    this._closeSocket(connection);
                    return;
                }
            }
            this.runtimeIdClaims.set(claimedAccountId, connection.id);
        } else {
            const observers = this.accountObservers.get(accountId) || new Set();
            const maxObservers = (Account && Account.DEFAULT_LIMITS && Account.DEFAULT_LIMITS.observersPerAccount) || 5;
            if (observers.size >= maxObservers) {
                const reject = MessageEnvelope.reject({
                    runtimeId: accountId,
                    mode: resolvedMode,
                    originalMessageId: envelope.messageId,
                    reasonCode: "RATE_LIMITED",
                    reasonMessage: `Max ${maxObservers} observers per account`,
                });
                sendEnvelope(reject);
                this._closeSocket(connection);
                return;
            }
            observers.add(connection.id);
            this.accountObservers.set(accountId, observers);
        }

        connection.accountId = resolvedIdentity?.accountId || accountId;
        connection.userId = resolvedIdentity?.userId || authResult?.userId || accountUserId;
        connection.runtimeId = resolvedIdentity?.runtimeId || requestedRuntimeId || accountId;
        connection.mode = resolvedMode;
        connection.role = role;
        connection.isClaimed = true;

        connection.startHeartbeat();

        const ack = MessageEnvelope.helloAck({ runtimeId: connection.runtimeId, mode: resolvedMode });
        sendEnvelope(ack);

        const snapshot = MessageEnvelope.snapshot({
            runtimeId: connection.runtimeId,
            mode: resolvedMode,
            positions: [],
            orders: [],
            balance: 0,
        });
        sendEnvelope(snapshot);

        this.onConnection(connection);
    }

    publishOperation(operation = {}) {
        const accountId = String(operation.accountId || "");
        const runtimeId = String(operation.runtimeId || "");
        const messageId = String(operation.messageId || "");
        const result = operation.result && typeof operation.result === "object" ? operation.result : {};
        const status = String(operation.status || operation.operationStatus || "UNKNOWN").toUpperCase();
        const delivered = [];

        for (const connection of this.connections.values()) {
            if (!connection.isClaimed || connection.role === "observer" && !connection.accountId) continue;
            if (accountId && String(connection.accountId || "") !== accountId) continue;
            if (runtimeId && String(connection.runtimeId || "") !== runtimeId) continue;

            let envelope;
            if (status === "REJECTED" || status === "FAILED") {
                envelope = MessageEnvelope.reject({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: messageId,
                    reasonCode: result.reasonCode || operation.reasonCode || operation.error || "BROKER_ERROR",
                    reasonMessage: result.reason || operation.error || status,
                });
            } else if (String(result.status || "").toUpperCase() === "FILLED") {
                envelope = MessageEnvelope.fill({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    originalMessageId: messageId,
                    orderId: result.orderId,
                    positionId: result.orderId,
                    symbol: result.symbol || operation.envelope?.payload?.symbol,
                    side: result.side || operation.envelope?.payload?.action,
                    quantity: result.quantity || operation.envelope?.payload?.quantity,
                    fillPrice: result.avgFillPrice,
                });
            } else {
                envelope = MessageEnvelope.createEvent({
                    runtimeId: connection.runtimeId,
                    mode: connection.mode,
                    eventType: "OPERATION_STATUS",
                    payload: {
                        originalMessageId: messageId,
                        operationId: operation.operationId || null,
                        status,
                        reasonCode: operation.reasonCode || result.reasonCode || null,
                    },
                });
            }

            try {
                connection.socket.send(JSON.stringify(envelope.toJSON()));
                delivered.push(connection.id);
            } catch {
                // A disconnected socket cannot receive the event; durable status remains queryable.
            }
        }

        return delivered;
    }

    _validateRole(role) {
        const validRoles = ["controller", "observer"];
        if (!validRoles.includes(role)) {
            return `role must be one of: ${validRoles.join(", ")}`;
        }
        return null;
    }

    static _verifyToken(authToken) {
        const verifier = SocketXServer._authVerifier;
        if (!verifier) {
            const env = String(process.env.NODE_ENV || "").trim().toLowerCase();
            const isJest = !!process.env.JEST_WORKER_ID;
            const isTest = env === "test" || env === "testing" || isJest;
            if (isTest) {
                console.warn("[SocketXServer] No auth verifier injected — using default fallback. Wire corex-auth verifier at startup in production.");
                return SocketXServer._defaultVerifyToken(authToken);
            }
            throw new Error("SocketXServer: no auth verifier injected. Call SocketXServer.setAuthVerifier(verifier) at startup.");
        }
        return verifier(authToken);
    }

    static _defaultVerifyToken(authToken) {
        if (!authToken || typeof authToken !== "string") {
            return { ok: false, error: "TOKEN_MISSING" };
        }
        try {
            const { verifyToken } = require("../../../corex-auth/src/AuthService");
            const payload = verifyToken(authToken);
            if (!payload || !payload.userId) {
                return { ok: false, error: "TOKEN_NO_USER" };
            }
            return { ok: true, userId: payload.userId };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    }

    _removeObserver(connection) {
        if (connection.role !== "observer" || !connection.accountId) return;
        const observers = this.accountObservers.get(connection.accountId);
        if (observers) {
            observers.delete(connection.id);
            if (observers.size === 0) {
                this.accountObservers.delete(connection.accountId);
            }
        }
    }

    _closeSocket(connection) {
        if (connection.socket && typeof connection.socket.close === "function") {
            try { connection.socket.close(); } catch { }
        }
    }

    _releaseClaim(connectionId) {
        const conn = this.connections.get(connectionId);
        if (conn && conn.accountId) {
            const claimant = this.runtimeIdClaims.get(conn.accountId);
            if (claimant === connectionId) {
                this.runtimeIdClaims.delete(conn.accountId);
            }
        }
    }

    isDuplicate(runtimeId, messageId) {
        const set = this.runtimeIdDedup.get(runtimeId);
        if (!set) return false;
        return set.has(messageId);
    }

    recordMessageProcessed(runtimeId, messageId) {
        let set = this.runtimeIdDedup.get(runtimeId);
        if (!set) {
            set = new Set();
            this.runtimeIdDedup.set(runtimeId, set);
        }
        if (set.size >= 10000) {
            const first = set.values().next().value;
            if (first) set.delete(first);
        }
        set.add(messageId);
    }

    clearDedupForRuntime(runtimeId) {
        this.runtimeIdDedup.delete(runtimeId);
    }

    pruneConnection(connectionId, reason) {
        const conn = this.connections.get(connectionId);
        if (!conn) return;
        this._releaseClaim(connectionId);
        this._removeObserver(conn);
        conn.destroy();
        this.connections.delete(connectionId);
    }

    getConnectionCount() {
        return this.connections.size;
    }

    getClaimedRuntimeIds() {
        return Array.from(this.runtimeIdClaims.keys());
    }

    destroy() {
        for (const [id, conn] of this.connections) {
            this._releaseClaim(id);
            conn.destroy();
        }
        this.connections.clear();
        this.runtimeIdClaims.clear();
        this.runtimeIdDedup.clear();
        this.accountObservers.clear();
    }
}

SocketXServer.REASON_CODES = REASON_CODES;

module.exports = { SocketXServer };
