"use strict";

const { MarketFeed } = require("@data");

function getMarketStatus({ userId } = {}) {
    const providers = MarketFeed.getProviderStatuses({ userId });
    const metrics = MarketFeed.getMetrics();
    // Global tick counters are not tenant-scoped. For a user-scoped status
    // response, derive symbols only from that user's provider instances.
    const symbols = userId ? [] : (metrics.symbols || []);
    const providerStates = providers.map((provider) =>
        provider.state || (provider.connected ? "CONNECTED" : "DISCONNECTED")
    );
    const state = providerStates.length === 0
        ? "DISABLED"
        : providerStates.every((value) => value === "CONNECTED")
            ? "CONNECTED"
            : providerStates.some((value) => value === "CONNECTING")
                ? "CONNECTING"
                : providerStates.some((value) => value === "RECONNECTING")
                    ? "RECONNECTING"
                    : providerStates.some((value) => value === "CONNECTED")
                        ? "DEGRADED"
                        : providerStates.every((value) => value === "NOT_CONFIGURED" || value === "IDLE")
                            ? "IDLE"
                            : "DISCONNECTED";
    const runtimeStatuses = providers.flatMap((provider) =>
        (provider.runtimes || []).map((runtime) => ({
            ...runtime,
            provider: provider.provider || null,
            connectionState: runtime.connectionState || provider.state ||
                (provider.connected ? "CONNECTED" : "DISCONNECTED"),
            reconnectAttempts: Number(provider.reconnectAttempts || 0),
            nextReconnectAt: Number(provider.nextReconnectAt || 0),
            lastDisconnectAt: Number(provider.lastDisconnectAt || 0),
            lastDisconnectReason: provider.lastDisconnectReason || null,
            lastError: provider.lastError || null,
            lastClose: provider.lastClose || null,
            lastConnectedAt: Number(provider.lastConnectedAt || 0),
            connectionAttempts: Number(provider.connectionAttempts || 0),
            providerSymbols: Array.isArray(provider.symbols) ? provider.symbols : []
        }))
    );
    return {
        provider: providers.map((provider) => provider.provider).filter(Boolean).join(", ") || null,
        state,
        runtimeStatuses,
        connected: providers.length > 0 && providers.every((provider) => provider.connected === true),
        reconnectAttempts: providers.reduce((sum, provider) => sum + Number(provider.reconnectAttempts || 0), 0),
        lastLatency: providers.reduce((max, provider) => Math.max(max, Number(provider.lastLatency || 0)), 0),
        symbols: Array.from(new Set([
            ...symbols.map((entry) => entry.symbol),
            ...providers.flatMap((provider) => provider.symbols || [])
        ])),
        nextReconnectAt: Math.max(0, ...providers.map((provider) => Number(provider.nextReconnectAt || 0))),
        lastDisconnectAt: Math.max(0, ...providers.map((provider) => Number(provider.lastDisconnectAt || 0))),
        lastDisconnectReason: providers.find((provider) => provider.lastDisconnectReason)?.lastDisconnectReason || null,
        lastError: providers.find((provider) => provider.lastError)?.lastError || null,
        lastClose: providers.find((provider) => provider.lastClose)?.lastClose || null,
        lastConnectedAt: Math.max(0, ...providers.map((provider) => Number(provider.lastConnectedAt || 0))),
        connectionAttempts: providers.reduce((sum, provider) => sum + Number(provider.connectionAttempts || 0), 0),
        websocketEnabled: providers.length > 0 && providers.some((provider) => provider.websocketEnabled !== false),
        providers,
        source: providers.length ? "runtime-provider-instances" : "no-active-runtime-provider"
    };
}

function marketConnectivityLabel(status) {
    if (!status?.websocketEnabled) return "DISABLED";
    if (status?.state) return status.state;
    if (status?.connected) return "CONNECTED";
    if (Number(status?.nextReconnectAt || 0) > Date.now()) return "RECONNECTING";
    return "DISCONNECTED";
}

module.exports = { getMarketStatus, marketConnectivityLabel };
