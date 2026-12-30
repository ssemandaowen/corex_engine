"use strict";

/**
 * Socket_X execution composition (main process).
 *
 * Owns the one production path from an authenticated Socket_X command to the
 * ExecutionAuthority:
 *
 *   SocketXServer.onCommand -> SocketXInbox (durable corex_jobs row)
 *   -> job worker (separate process) -> IPC -> SocketXCommandExecutor
 *   -> ExecutionAuthority -> RuntimeRegistry broker
 *
 * The transport itself stays unmounted in `engine/server.js`; this service only
 * builds the chain so it can be verified as one boundary. `getServer()` is the
 * seam that a later, separately approved change will mount.
 */

const { SocketXServer, SocketXInbox } = require("../../packages/corex-gateway/index.js");
const SocketXIdentityResolver = require("@core/core/execution/SocketXIdentityResolver");
const { SocketXCommandExecutor } = require("@core/core/execution/SocketXCommandExecutor");
const { createSocketXPrincipalResolver } = require("@core/services/socketXAuth");

class SocketXExecutionService {
    constructor() {
        this.started = false;
        this.socketXServer = null;
        this.inbox = null;
        this.executor = null;
        this.identityResolver = null;
        this.jobWorkerSupervisor = null;
    }

    start({
        jobWorkerSupervisor,
        jobQueue,
        executionAuthority,
        runtimeRegistry,
        accountRepository,
        authPrincipalResolver,
    } = {}) {
        if (this.started) return this;
        if (!jobWorkerSupervisor) throw new Error("SOCKETX_JOB_WORKER_SUPERVISOR_REQUIRED");
        if (!jobQueue) throw new Error("SOCKETX_JOB_QUEUE_REQUIRED");
        if (!executionAuthority) throw new Error("SOCKETX_EXECUTION_AUTHORITY_REQUIRED");
        if (!runtimeRegistry) throw new Error("SOCKETX_RUNTIME_REGISTRY_REQUIRED");
        if (!accountRepository?.getByAccountId) throw new Error("SOCKETX_ACCOUNT_REPOSITORY_REQUIRED");

        this.jobWorkerSupervisor = jobWorkerSupervisor;
        this.identityResolver = new SocketXIdentityResolver({
            accountRepository,
            runtimeRegistry,
            authPrincipalResolver: authPrincipalResolver || createSocketXPrincipalResolver(),
        });
        this.inbox = new SocketXInbox({ jobQueue });

        this.socketXServer = new SocketXServer({
            identityResolver: this.identityResolver,
            accountResolver: (accountId) => accountRepository.getByAccountId(accountId),
            onCommand: (connection, envelope) => this._onCommand(connection, envelope),
        });

        this.executor = new SocketXCommandExecutor({
            identityResolver: this.identityResolver,
            executionAuthority,
            publishOperation: (operation) => this.socketXServer?.publishOperation(operation),
        });

        jobWorkerSupervisor.setSocketXExecutionHandler((command) => this.executor.execute(command));
        jobWorkerSupervisor.setSocketXTerminalHandler((operation) => this.socketXServer?.publishOperation(operation));
        this.started = true;
        return this;
    }

    async _onCommand(connection, envelope) {
        if (!connection?.isClaimed) {
            const error = new Error("UNAUTHORIZED");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        const command = typeof envelope?.toJSON === "function" ? envelope.toJSON() : envelope;
        return this.inbox.submit({
            accountId: connection.accountId,
            userId: connection.userId,
            runtimeId: connection.runtimeId,
            messageId: command?.messageId,
            envelope: command,
        });
    }

    stop() {
        if (!this.started) return;
        try { this.jobWorkerSupervisor?.setSocketXExecutionHandler(null); } catch { /* best effort */ }
        try { this.jobWorkerSupervisor?.setSocketXTerminalHandler(null); } catch { /* best effort */ }
        this.socketXServer?.destroy();
        this.started = false;
        this.executor = null;
        this.inbox = null;
        this.identityResolver = null;
        this.socketXServer = null;
        this.jobWorkerSupervisor = null;
    }

    getServer() {
        return this.socketXServer;
    }

    getInbox() {
        return this.inbox;
    }
}

module.exports = new SocketXExecutionService();
module.exports.SocketXExecutionService = SocketXExecutionService;
