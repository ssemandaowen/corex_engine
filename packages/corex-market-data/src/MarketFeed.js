"use strict";

/**
 * CoreX Market Feed (extracted from engine/core/runtime/MarketFeed.js)
 *
 * Bridge between external market data ticks (via event bus) and active
 * PAPER/LIVE runtimes in RuntimeRegistry.
 *
 * Rewired: subscription management now goes through DataProviderFactory
 * instead of calling the legacy TwelveData singleton's updateSymbols() directly.
 *
 * Flow:
 *   Data provider tick (EVENTS.MARKET.TICK: {symbol, time, price})
 *     -> for each active runtime trading that symbol:
 *          - feed broker._lastPrice (via onTick)
 *          - instance.onMarketData(tick, {source:"tick"}) -> signal | null
 *          - if signal: broker.handle(signal)
 *
 * Dependencies (RuntimeRegistry, crash handler) are injected by engine/ at
 * startup via MarketFeed.setDeps() — the package never reaches back into
 * engine/. See engine/core/engine.js _wireMarketFeed().
 */

const DataProviderFactory = require("./DataProviderFactory");
const { bus, EVENTS } = require("@events/bus");
const logger = require("@utils/logger");

const log = logger.createModuleLogger("MARKET_FEED");

class MarketFeed {
    constructor() {
        this._deps = null;
        this._depsInjected = false;
        this._started = false;
        this._startedAt = null;
        this._subscribers = new Map();
        this._providersByRuntime = new Map();
        this._symbolStats = new Map();
        this._totalTicks = 0;
        this._lastTickAt = 0;
    }

    setDeps({ registry, onStrategyCrash }) {
        this._deps = { registry, onStrategyCrash };
        this._depsInjected = true;
    }

    _resolveDeps() {
        if (this._deps) return this._deps;
        const env = String(process.env.NODE_ENV || "").trim().toLowerCase();
        const isJest = !!process.env.JEST_WORKER_ID;
        const isTest = env === "test" || env === "testing" || isJest;
        if (isTest) {
            console.warn("[MarketFeed] no deps injected — using no-op fallback. Wire registry + onStrategyCrash at startup in production.");
            return { registry: { forSymbol: () => [], get: () => null }, onStrategyCrash: () => {} };
        }
        throw new Error("MarketFeed: no deps injected. Call marketFeed.setDeps({ registry, onStrategyCrash }) at startup.");
    }

    start() {
        if (this._started) return;
        this._started = true;
        this._startedAt = Date.now();
        bus.on(EVENTS.MARKET.TICK, (tick) => this._handleTick(tick));
        log.info("Market feed listener attached");
    }

    async subscribe(runtimeId, symbol, { provider, sourceId } = {}) {
        if (!symbol) return;
        const sym = String(symbol).toUpperCase();
        const { registry } = this._resolveDeps();
        const entry = registry.get(runtimeId);
        const runtimeProvider = provider || entry?.dataProvider || null;

        if (!this._subscribers.has(sym)) {
            this._subscribers.set(sym, new Set());
        }
        this._subscribers.get(sym).add(runtimeId);
        this.start();

        if (runtimeProvider) {
            if (sourceId && runtimeProvider._sourceId && runtimeProvider._sourceId !== sourceId) {
                this._subscribers.get(sym)?.delete(runtimeId);
                if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
                throw new Error("DATA_PROVIDER_SOURCE_ID_MISMATCH");
            }
            try {
                if (!this._providersByRuntime.has(runtimeId)) {
                    this._providersByRuntime.set(runtimeId, runtimeProvider);
                    if (typeof runtimeProvider.connect !== "function") {
                        throw new Error("DATA_PROVIDER_CONNECT_REQUIRED");
                    }
                    await runtimeProvider.connect();
                }
                if (typeof runtimeProvider.subscribe !== "function") {
                    throw new Error("DATA_PROVIDER_SUBSCRIBE_REQUIRED");
                }
                await runtimeProvider.subscribe([sym]);
            } catch (error) {
                this._providersByRuntime.delete(runtimeId);
                this._subscribers.get(sym)?.delete(runtimeId);
                if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
                throw error;
            }
        } else {
            if (entry?.dataProviderSourceId) {
                this._subscribers.get(sym)?.delete(runtimeId);
                if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
                throw new Error("RUNTIME_DATA_PROVIDER_REQUIRED");
            }
            const all = Array.from(new Set([...this._allSubscribedSymbols()]));
            await DataProviderFactory.subscribe(all);
        }

    }

    async unsubscribe(runtimeId, symbol, provider = null) {
        if (!symbol) return;
        const sym = String(symbol).toUpperCase();
        const runtimeProvider = provider || this._providersByRuntime.get(runtimeId);

        if (runtimeProvider) {
            if (typeof runtimeProvider.unsubscribe !== "function") {
                throw new Error("DATA_PROVIDER_UNSUBSCRIBE_REQUIRED");
            }
            await runtimeProvider.unsubscribe([sym]);
            this._providersByRuntime.delete(runtimeId);
        } else {
            const { registry } = this._resolveDeps();
            const entry = registry.get(runtimeId);
            if (entry?.dataProviderSourceId) {
                throw new Error("RUNTIME_DATA_PROVIDER_REQUIRED");
            }
        }

        const set = this._subscribers.get(sym);
        if (set) {
            set.delete(runtimeId);
            if (set.size === 0) {
                this._subscribers.delete(sym);
                if (!runtimeProvider) await DataProviderFactory.unsubscribe([sym]);
            }
        }
    }

    _allSubscribedSymbols() {
        return Array.from(this._subscribers.keys());
    }

    async _handleTick(tick) {
        if (!tick?.symbol || !Number.isFinite(Number(tick.price))) return;
        const symbol = String(tick.symbol).toUpperCase();
        this._recordTick(symbol);

        const { registry } = this._resolveDeps();
        const runtimes = registry.forSymbol(symbol)
            .filter((r) => r.mode === "PAPER" || r.mode === "LIVE")
            .filter((r) => r.dataProviderSourceId
                ? r.dataProviderSourceId === tick.sourceId
                : !tick.sourceId);

        if (!runtimes.length) return;

        for (const entry of runtimes) {
            try {
                await this._feedRuntime(entry, tick);
            } catch (e) {
                log.error(`[TICK:${entry.runtimeId}] processing failed: ${e.message}`);
            }
        }
    }

    _recordTick(symbol) {
        this._totalTicks += 1;
        this._lastTickAt = Date.now();
        const stat = this._symbolStats.get(symbol) || { count: 0, lastAt: 0 };
        stat.count += 1;
        stat.lastAt = this._lastTickAt;
        this._symbolStats.set(symbol, stat);
    }

    getMetrics() {
        const symbols = Array.from(this._symbolStats.entries()).map(([symbol, stat]) => ({
            symbol,
            count: stat.count,
            lastTickAt: stat.lastAt
        }));

        return {
            startedAt: this._startedAt,
            totalTicks: this._totalTicks,
            lastTickAt: this._lastTickAt,
            symbols
        };
    }

    async feedBar(runtimeId, bar) {
        const { registry } = this._resolveDeps();
        const entry = registry.get(runtimeId);
        if (!entry) return;
        await this._feedRuntime(entry, {
            symbol: bar.symbol,
            time: bar.time,
            price: bar.close,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume
        }, { source: "bar" });
    }

    async _feedRuntime(entry, tick, context = { source: "tick" }) {
        const { instance, broker } = entry;
        if (!instance || !broker) return;

        if (typeof broker.onTick === "function") {
            try { await broker.onTick(tick); } catch (_) { /* best effort */ }
        }

        if (typeof broker.getPositionSnapshot === "function" &&
            typeof instance._syncPositionSnapshot === "function") {
            instance._syncPositionSnapshot(broker.getPositionSnapshot());
        }

        const packet = {
            symbol: tick.symbol,
            time: Number(tick.time) || Date.now(),
            price: Number(tick.price),
            open: Number(tick.open ?? tick.price),
            high: Number(tick.high ?? tick.price),
            low: Number(tick.low ?? tick.price),
            close: Number(tick.close ?? tick.price),
            volume: Number(tick.volume || 0)
        };

        let signal = null;
        try {
            const STRATEGY_TIMEOUT_MS = Number(process.env.COREX_STRATEGY_TIMEOUT_MS || 2000);
            const strategyResult = await Promise.race([
                Promise.resolve().then(() => instance.onMarketData(packet, context)),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error(
                        `STRATEGY_TIMEOUT: next() did not return within ${STRATEGY_TIMEOUT_MS}ms. ` +
                        `Tick dropped. Check for blocking computation in your strategy.`
                    )), STRATEGY_TIMEOUT_MS)
                )
            ]);
            signal = strategyResult;
        } catch (e) {
            log.error(`[STRATEGY:${entry.runtimeId}] onMarketData threw: ${e.message}`);
            try {
                const { onStrategyCrash } = this._resolveDeps();
                if (typeof onStrategyCrash === "function") {
                    onStrategyCrash(entry.runtimeId, e);
                }
            } catch (_) { /* best effort */ }
            return;
        }

        if (!signal || !signal.intent) return;

        try {
            const result = await broker.handle(signal);

            if (typeof broker.getPositionSnapshot === "function" &&
                typeof instance._syncPositionSnapshot === "function") {
                instance._syncPositionSnapshot(broker.getPositionSnapshot());
            }

            bus.emit(EVENTS.STRATEGY.SIGNAL_EXECUTED, {
                runtimeId: entry.runtimeId,
                strategyName: entry.strategyName,
                userId: entry.userId,
                symbol: signal.symbol,
                intent: signal.intent,
                side: signal.side,
                quantity: signal.quantity,
                price: packet.price,
                time: packet.time,
                status: result?.status
            }, { userId: entry.userId, ts: Date.now() });
        } catch (e) {
            log.error(`[ORDER:${entry.runtimeId}] execution failed: ${e.message}`);
        }
    }
}

module.exports = new MarketFeed();
