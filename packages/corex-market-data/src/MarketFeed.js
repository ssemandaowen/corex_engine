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
const { SymbolNormalizer } = require("corex-broker-contract");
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
        this._legacySubscribers = new Map();
        this._runtimeProviders = new Map();
        this._tickHandler = (tick) => this._handleTick(tick);
        this._symbolStats = new Map();
        this._totalTicks = 0;
        this._lastTickAt = 0;
        this._unmatchedTicks = 0;
        this._matchedRuntimeTicks = 0;
        this._processedRuntimeTicks = 0;
        this._failedRuntimeTicks = 0;
        this._runtimeStats = new Map();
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
        bus.on(EVENTS.MARKET.TICK, this._tickHandler);
        log.info("Market feed listener attached");
    }

    stop() {
        if (!this._started) return;
        bus.off(EVENTS.MARKET.TICK, this._tickHandler);
        this._started = false;
        this._startedAt = null;
    }

    async subscribe(runtimeId, symbol, providerContext = null) {
        if (!symbol) return;
        const sym = SymbolNormalizer.normalize(symbol).symbol;

        if (!this._subscribers.has(sym)) this._subscribers.set(sym, new Set());
        this._subscribers.get(sym).add(runtimeId);

        if (providerContext?.provider) {
            const existing = this._runtimeProviders.get(runtimeId);
            if (existing && existing.provider !== providerContext.provider) {
                throw new Error("runtime already owns a different market-data provider");
            }
            this._runtimeProviders.set(runtimeId, {
                provider: providerContext.provider,
                sourceId: providerContext.sourceId || runtimeId
            });
            try {
                await providerContext.provider.connect?.();
                await providerContext.provider.subscribe([sym]);
            } catch (error) {
                this._subscribers.get(sym)?.delete(runtimeId);
                if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
                throw error;
            }
        } else {
            if (!this._legacySubscribers.has(sym)) this._legacySubscribers.set(sym, new Set());
            this._legacySubscribers.get(sym).add(runtimeId);
            try {
                const all = this._allSubscribedSymbols();
                DataProviderFactory.subscribe(all).catch((e) => {
                    log.warn(`[SUBSCRIBE:${sym}] factory subscribe failed: ${e.message}`);
                });
            } catch (e) {
                log.warn(`[SUBSCRIBE:${sym}] subscribe failed: ${e.message}`);
            }
        }

        this.start();
    }

    async unsubscribe(runtimeId, symbol, providerFallback = null) {
        if (!symbol) return;
        const sym = SymbolNormalizer.normalize(symbol).symbol;
        const beforeLegacy = new Set(this._legacySubscribers.keys());
        const set = this._subscribers.get(sym);
        if (set) {
            set.delete(runtimeId);
            if (set.size === 0) this._subscribers.delete(sym);
        }
        this._runtimeStats.delete(runtimeId);

        const runtimeProvider = this._runtimeProviders.get(runtimeId) ||
            (providerFallback ? { provider: providerFallback, sourceId: runtimeId } : null);
        if (runtimeProvider) {
            try {
                await runtimeProvider.provider.unsubscribe?.([sym]);
                await runtimeProvider.provider.cleanup?.();
                this._runtimeProviders.delete(runtimeId);
            } catch (error) {
                if (set) set.add(runtimeId);
                this._subscribers.set(sym, set || new Set([runtimeId]));
                throw error;
            }
            return;
        }

        const legacySet = this._legacySubscribers.get(sym);
        if (legacySet) {
            legacySet.delete(runtimeId);
            if (legacySet.size === 0) this._legacySubscribers.delete(sym);
        }
        const removed = Array.from(beforeLegacy).filter((s) => !this._legacySubscribers.has(s));
        if (removed.length === 0) return;
        try {
            await DataProviderFactory.unsubscribe(removed);
        } catch (e) {
            log.warn(`[UNSUBSCRIBE:${sym}] factory unsubscribe failed: ${e.message}`);
        }
    }

    _allSubscribedSymbols() {
        return Array.from(this._legacySubscribers.keys());
    }

    async _handleTick(tick) {
        if (!tick?.symbol || !Number.isFinite(Number(tick.price))) return;
        const symbol = SymbolNormalizer.normalize(tick.symbol).symbol;
        this._recordTick(symbol);

        const { registry } = this._resolveDeps();
        const sourceId = tick.providerSourceId || null;
        const runtimes = registry.forSymbol(symbol)
            .filter((r) => (r.mode === "PAPER" || r.mode === "LIVE") &&
                (r.dataProviderSourceId || null) === sourceId);

        if (!runtimes.length) {
            this._unmatchedTicks += 1;
            return;
        }

        for (const entry of runtimes) {
            this._matchedRuntimeTicks += 1;
            const stat = this._runtimeStats.get(entry.runtimeId) || {
                receivedTicks: 0, processedTicks: 0, failedTicks: 0, lastTickAt: 0
            };
            stat.receivedTicks += 1;
            stat.lastTickAt = Date.now();
            this._runtimeStats.set(entry.runtimeId, stat);

            try {
                const processed = await this._feedRuntime(entry, tick);
                if (processed !== false) {
                    this._processedRuntimeTicks += 1;
                    stat.processedTicks += 1;
                } else {
                    this._failedRuntimeTicks += 1;
                    stat.failedTicks += 1;
                }
            } catch (e) {
                this._failedRuntimeTicks += 1;
                stat.failedTicks += 1;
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
            lastTickAt: stat.lastAt,
            subscribers: this._subscribers.get(symbol)?.size || 0
        }));
        const runtimes = Array.from(this._runtimeStats.entries()).map(([runtimeId, stat]) => ({
            runtimeId,
            ...stat
        }));

        return {
            startedAt: this._startedAt,
            totalTicks: this._totalTicks,
            lastTickAt: this._lastTickAt,
            symbols,
            delivery: {
                unmatchedTicks: this._unmatchedTicks,
                matchedRuntimeTicks: this._matchedRuntimeTicks,
                processedRuntimeTicks: this._processedRuntimeTicks,
                failedRuntimeTicks: this._failedRuntimeTicks,
                activeSubscriptions: Array.from(this._subscribers.values()).reduce((sum, set) => sum + set.size, 0),
                runtimes
            }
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
        if (!instance || !broker) return false;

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
        let timeoutHandle = null;
        try {
            const STRATEGY_TIMEOUT_MS = Number(process.env.COREX_STRATEGY_TIMEOUT_MS || 2000);
            const timeoutPromise = new Promise((_, reject) => {
                timeoutHandle = setTimeout(() => reject(new Error(
                    `STRATEGY_TIMEOUT: next() did not return within ${STRATEGY_TIMEOUT_MS}ms. ` +
                    `Tick dropped. Check for blocking computation in your strategy.`
                )), STRATEGY_TIMEOUT_MS);
            });
            const strategyResult = await Promise.race([
                Promise.resolve().then(() => instance.onMarketData(packet, context)),
                timeoutPromise
            ]);
            if (timeoutHandle) clearTimeout(timeoutHandle);
            signal = strategyResult;
        } catch (e) {
            if (timeoutHandle) clearTimeout(timeoutHandle);
            log.error(`[STRATEGY:${entry.runtimeId}] onMarketData threw: ${e.message}`);
            try {
                const { onStrategyCrash } = this._resolveDeps();
                if (typeof onStrategyCrash === "function") {
                    onStrategyCrash(entry.runtimeId, e);
                }
            } catch (_) { /* best effort */ }
            return false;
        }

        if (!signal || !signal.intent) return true;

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
        return true;
    }
}

const marketFeed = new MarketFeed();
marketFeed.MarketFeed = MarketFeed;
module.exports = marketFeed;
