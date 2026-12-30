"use strict";

class SocketXIdentityResolver {
    constructor({ accountRepository, runtimeRegistry, authPrincipalResolver } = {}) {
        this.accountRepository = accountRepository;
        this.runtimeRegistry = runtimeRegistry;
        this.authPrincipalResolver = authPrincipalResolver;
    }

    async resolve({ authToken, accountId, runtimeId }) {
        const principal = await this.resolvePrincipal(authToken);
        if (!principal?.userId) {
            const error = new Error("UNAUTHORIZED");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        return this._resolveForPrincipal({ principal, accountId, runtimeId });
    }

    // Job rows are created only after the authenticated Socket_X handshake and
    // inbox submission. Re-check their persisted owner and runtime in the main
    // process without persisting or forwarding a reusable auth token.
    async resolveJob({ userId, accountId, runtimeId }) {
        const owner = String(userId || "").trim();
        if (!owner) {
            const error = new Error("UNAUTHORIZED");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        return this._resolveForPrincipal({
            principal: { userId: owner },
            accountId,
            runtimeId,
        });
    }

    async _resolveForPrincipal({ principal, accountId, runtimeId }) {
        const selectedAccountId = String(accountId || "").trim();
        if (!selectedAccountId) {
            const error = new Error("ACCOUNT_ID_REQUIRED");
            error.reasonCode = "INVALID_ENVELOPE";
            throw error;
        }

        if (!this.accountRepository?.getByAccountId) {
            const error = new Error("ACCOUNT_RESOLVER_NOT_CONFIGURED");
            error.reasonCode = "BROKER_ERROR";
            throw error;
        }

        const account = await this.accountRepository.getByAccountId(selectedAccountId);
        if (!account || String(account.userId) !== String(principal.userId)) {
            const error = new Error("ACCOUNT_NOT_OWNED_BY_PRINCIPAL");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        if (String(account.status || "active").toLowerCase() !== "active") {
            const error = new Error("ACCOUNT_INACTIVE");
            error.reasonCode = "CONNECTION_PAUSED";
            throw error;
        }

        const accountType = String(account.type || "").toLowerCase();
        if (accountType !== "paper" && accountType !== "live") {
            const error = new Error("ACCOUNT_TYPE_UNSUPPORTED");
            error.reasonCode = "INVALID_ENVELOPE";
            throw error;
        }

        const selectedRuntimeId = String(runtimeId || "").trim();
        if (!selectedRuntimeId) {
            const error = new Error("RUNTIME_ID_REQUIRED");
            error.reasonCode = "INVALID_ENVELOPE";
            throw error;
        }

        const entry = this.runtimeRegistry?.get(selectedRuntimeId);
        if (!entry) {
            const error = new Error("RUNTIME_NOT_FOUND");
            error.reasonCode = "RUNTIME_NOT_FOUND";
            throw error;
        }
        if (String(entry.userId) !== String(principal.userId)) {
            const error = new Error("RUNTIME_NOT_OWNED_BY_PRINCIPAL");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        if (!entry.accountId || String(entry.accountId) !== String(account.accountId)) {
            const error = new Error("ACCOUNT_RUNTIME_MISMATCH");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }

        const mode = accountType === "live" ? "LIVE" : "PAPER";
        if (String(entry.mode).toUpperCase() !== mode) {
            const error = new Error("RUNTIME_MODE_MISMATCH");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }

        return {
            principal,
            userId: principal.userId,
            accountId: account.accountId,
            account,
            mode,
            runtimeId: selectedRuntimeId,
            entry,
        };
    }

    async resolvePrincipal(authToken) {
        if (typeof this.authPrincipalResolver !== "function") {
            const error = new Error("AUTH_PRINCIPAL_RESOLVER_NOT_CONFIGURED");
            error.reasonCode = "UNAUTHORIZED";
            throw error;
        }
        const principal = await this.authPrincipalResolver(authToken);
        if (!principal) return null;
        const userId = principal.userId || principal.sub || principal.id || null;
        return userId ? { ...principal, userId: String(userId) } : null;
    }
}

module.exports = SocketXIdentityResolver;
