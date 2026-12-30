"use strict";

/**
 * CoreX Market Feed (extracted from engine/core/runtime/MarketFeed.js)
 *
 * Bridge between external market data ticks (via event bus) and active
 * PAPER/LIVE runtimes in RuntimeRegistry.
 *
 * Each runtime owns a provider instance created from its pinned account connection.
 * There is no process-wide active-provider subscription fallback.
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

const { SymbolNormalizer } = require("corex-broker-contract");
const { bus, EVENTS } = require("@events/bus");
const logger = require("@utils/logger");
const stateManager = require("@utils/stateController");

const log = logger.createModuleLogger("MARKET_FEED");

class MarketFeed {
    constructor() {
        this._deps = null;
        this._depsInjected = false;
        this._started = false;
        this._startedAt = null;
        this._subscribers = new Map();
        this._runtimeProviders = new Map();
        this._providerOwners = new WeakMap();
        this._tickHandler = (tick) => this._handleTick(tick);
        this._fillHandler = (fill) => this._handleBrokerFill(fill);
        this._symbolStats = new Map();
        this._totalTicks = 0;
        this._lastTickAt = 0;
        this._unmatchedTicks = 0;
        this._matchedRuntimeTicks = 0;
        this._processedRuntimeTicks = 0;
        this._failedRuntimeTicks = 0;
        this._runtimeStats = new Map();
        this._runtimeCandleTimes = new Map();
        this._runtimeCandleTimers = new Map();
        this._runtimeStaleTimers = new Map();
        this._staleRuntimeIds = new Set();
        this._dispatchQueues = new Map();
        this._dispatchDepths = new Map();
        this._dispatchedFills = new Map();
    }

    setDeps({ registry, onStrategyCrash, executionAuthority }) {
        this._deps = { registry, onStrategyCrash, executionAuthority: executionAuthority || null };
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
        bus.on(EVENTS.ORDER.FILLED, this._fillHandler);
        log.info("Market feed listener attached");
    }

    stop() {
        if (!this._started) return;
        bus.off(EVENTS.MARKET.TICK, this._tickHandler);
        bus.off(EVENTS.ORDER.FILLED, this._fillHandler);
        for (const scheduled of this._runtimeCandleTimers.values()) clearTimeout(scheduled.timer);
        this._runtimeCandleTimers.clear();
        for (const timer of this._runtimeStaleTimers.values()) clearTimeout(timer);
        this._runtimeStaleTimers.clear();
        this._staleRuntimeIds.clear();
        this._started = false;
        this._startedAt = null;
    }

    async subscribe(runtimeId, symbol, providerContext = null) {
        if (!symbol) return;
        const sym = SymbolNormalizer.normalize(symbol).symbol;

        if (providerContext?.provider) {
            const provider = providerContext.provider;
            if ((typeof provider !== "object" && typeof provider !== "function") || provider === null) {
                throw new TypeError("runtime market-data provider must be an object");
            }
            const owner = this._providerOwners.get(provider);
            if (owner && owner !== runtimeId) {
                throw new Error("market-data provider instance is already owned by another runtime");
            }
            const existing = this._runtimeProviders.get(runtimeId);
            if (existing && existing.provider !== provider) {
                throw new Error("runtime already owns a different market-data provider");
            }
        }

        if (!this._subscribers.has(sym)) this._subscribers.set(sym, new Set());
        this._subscribers.get(sym).add(runtimeId);

        if (providerContext?.provider) {
            this._runtimeProviders.set(runtimeId, {
                provider: providerContext.provider,
                sourceId: providerContext.sourceId || runtimeId
            });
            this._providerOwners.set(providerContext.provider, runtimeId);
            try {
                await providerContext.provider.connect?.();
                await providerContext.provider.subscribe([sym]);
            } catch (error) {
                this._subscribers.get(sym)?.delete(runtimeId);
                if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
                this._runtimeProviders.delete(runtimeId);
                this._providerOwners.delete(provider);
                throw error;
            }
        } else {
            this._subscribers.get(sym)?.delete(runtimeId);
            if (this._subscribers.get(sym)?.size === 0) this._subscribers.delete(sym);
            throw new Error("runtime market-data provider context is required; global provider fallback is retired");
        }

        this.start();
    }

    async unsubscribe(runtimeId, symbol, providerFallback = null) {
        if (!symbol) return;
        const sym = SymbolNormalizer.normalize(symbol).symbol;
        const set = this._subscribers.get(sym);
        if (set) {
            set.delete(runtimeId);
            if (set.size === 0) this._subscribers.delete(sym);
        }
        this._runtimeStats.delete(runtimeId);
        this._runtimeCandleTimes.delete(runtimeId);
        const scheduledCandleClose = this._runtimeCandleTimers.get(runtimeId);
        if (scheduledCandleClose) clearTimeout(scheduledCandleClose.timer);
        this._runtimeCandleTimers.delete(runtimeId);
        const staleTimer = this._runtimeStaleTimers.get(runtimeId);
        if (staleTimer) clearTimeout(staleTimer);
        this._runtimeStaleTimers.delete(runtimeId);
        this._staleRuntimeIds.delete(runtimeId);
        this._dispatchedFills.delete(runtimeId);

        const runtimeProvider = this._runtimeProviders.get(runtimeId) ||
            (providerFallback ? { provider: providerFallback, sourceId: runtimeId } : null);
        if (!runtimeProvider) return;
        try {
            await runtimeProvider.provider.unsubscribe?.([sym]);
            const stillSubscribed = Array.from(this._subscribers.values()).some((subscribers) => subscribers.has(runtimeId));
            if (!stillSubscribed) {
                await runtimeProvider.provider.cleanup?.();
                this._runtimeProviders.delete(runtimeId);
                this._providerOwners.delete(runtimeProvider.provider);
            }
        } catch (error) {
            if (set) set.add(runtimeId);
            this._subscribers.set(sym, set || new Set([runtimeId]));
            throw error;
        }
    }

    async _handleTick(tick) {
        if (!tick?.symbol || !Number.isFinite(Number(tick.price))) return;
        const symbol = SymbolNormalizer.normalize(tick.symbol).symbol;
        this._recordTick(symbol);

        const { registry } = this._resolveDeps();
        const sourceId = tick.providerSourceId || null;
        const runtimes = registry.forSymbol(symbol)
            .filter((r) => (r.mode === "PAPER" || r.mode === "LIVE") &&
                r.actualState === "ACTIVE" &&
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
            this._markFeedRecovered(entry, tick);
            this._scheduleStaleFeedCheck(entry);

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

    _staleFeedTimeoutMs(entry) {
        const tfMs = Number(entry?.instance?.tfMs);
        const scaled = Number.isFinite(tfMs) && tfMs > 0
            ? tfMs * MarketFeed.STALE_FEED_MULTIPLIER
            : MarketFeed.STALE_FEED_MIN_TIMEOUT_MS;
        return Math.max(
            MarketFeed.STALE_FEED_MIN_TIMEOUT_MS,
            Math.min(MarketFeed.STALE_FEED_MAX_TIMEOUT_MS, scaled)
        );
    }

    _scheduleStaleFeedCheck(entry) {
        const runtimeId = entry?.runtimeId;
        if (!runtimeId) return;
        const lifecycleState = stateManager.getStatus(runtimeId);
        if (lifecycleState !== "ACTIVE" && lifecycleState !== "DEGRADED") return;
        const stat = this._runtimeStats.get(runtimeId) || {
            receivedTicks: 0, processedTicks: 0, failedTicks: 0, lastTickAt: Date.now()
        };
        if (!stat.lastTickAt) stat.lastTickAt = Date.now();
        this._runtimeStats.set(runtimeId, stat);

        const existing = this._runtimeStaleTimers.get(runtimeId);
        if (existing) clearTimeout(existing);
        const timeoutMs = this._staleFeedTimeoutMs(entry);
        const delay = Math.max(0, timeoutMs - (Date.now() - stat.lastTickAt));
        const timer = setTimeout(() => {
            this._runtimeStaleTimers.delete(runtimeId);
            const latest = this._runtimeStats.get(runtimeId);
            if (!latest) return;
            const ageMs = Date.now() - latest.lastTickAt;
            if (ageMs < timeoutMs) {
                this._scheduleStaleFeedCheck(entry);
                return;
            }
            const currentState = stateManager.getStatus(runtimeId);
            if (currentState !== "ACTIVE" && currentState !== "DEGRADED") return;

            const userId = entry.userId || String(runtimeId).split("::")[0] || null;
            const meta = {
                reason: "stale_market_feed",
                symbol: entry.symbol,
                lastTickAt: latest.lastTickAt,
                ageMs,
                timeoutMs
            };
            if (currentState === "ACTIVE" && !stateManager.commit(runtimeId, "DEGRADED", meta)) return;
            this._staleRuntimeIds.add(runtimeId);
            const alert = {
                runtimeId,
                symbol: entry.symbol,
                reason: "STALE_FEED",
                lastTickAt: latest.lastTickAt,
                ageMs,
                timeoutMs
            };
            bus.emit(EVENTS.MARKET.CONNECTION_LOST, alert, { userId });
            bus.emit(EVENTS.SYSTEM.ERROR, {
                code: "STALE_MARKET_FEED",
                message: `Market feed for ${entry.symbol} has been silent for ${ageMs}ms`,
                ...alert
            }, { userId });
            log.error(`[FEED:${runtimeId}] stale market data: no tick for ${ageMs}ms`);
        }, delay);
        timer.unref?.();
        this._runtimeStaleTimers.set(runtimeId, timer);
    }

    scheduleStaleFeedCheck(runtimeId) {
        const entry = this._resolveDeps().registry?.get?.(runtimeId) || null;
        if (!entry) return false;
        const stat = this._runtimeStats.get(runtimeId) || {
            receivedTicks: 0, processedTicks: 0, failedTicks: 0, lastTickAt: Date.now()
        };
        if (!stat.lastTickAt) stat.lastTickAt = Date.now();
        this._runtimeStats.set(runtimeId, stat);
        this._scheduleStaleFeedCheck(entry);
        return this._runtimeStaleTimers.has(runtimeId);
    }

    _markFeedRecovered(entry, tick) {
        const runtimeId = entry?.runtimeId;
        if (!runtimeId || !this._staleRuntimeIds.has(runtimeId)) return false;
        const lastMeta = stateManager.getMeta?.(runtimeId);
        if (stateManager.getStatus(runtimeId) === "DEGRADED" && lastMeta?.reason === "stale_market_feed") {
            const userId = entry.userId || String(runtimeId).split("::")[0] || null;
            const meta = {
                reason: "market_feed_recovered",
                symbol: tick?.symbol || entry.symbol,
                recoveredAt: Date.now()
            };
            if (stateManager.commit(runtimeId, "ACTIVE", meta)) {
                bus.emit(EVENTS.SYSTEM.LOG, {
                    level: "info",
                    code: "MARKET_FEED_RECOVERED",
                    runtimeId,
                    symbol: meta.symbol,
                    message: `Market feed recovered for ${meta.symbol}`
                }, { userId });
            }
        }
        this._staleRuntimeIds.delete(runtimeId);
        return true;
    }

    _scheduleCandleClose(entry, tick) {
        const instance = entry?.instance;
        const runtimeId = entry?.runtimeId;
        const symbol = String(tick?.symbol || entry?.symbol || "").trim().toUpperCase();
        const tfMs = Number(instance?.tfMs);
        if (!runtimeId || !symbol || !Number.isFinite(tfMs) || tfMs <= 0 ||
            typeof instance?.getActiveCandle !== "function") return;

        if (instance.dataManager?.discardNextActiveCandle === true) return;
        const active = instance.getActiveCandle(symbol);
        if (!active || !Number.isFinite(Number(active.time))) return;

        const now = Date.now();
        const tickTime = Number(tick?.time);
        // Historical replay timestamps must not create immediate wall-clock timers.
        if (Number.isFinite(tickTime)) {
            const tickAge = now - tickTime;
            if (tickAge < -tfMs || tickAge > tfMs * 2) return;
        }

        const existing = this._runtimeCandleTimers.get(runtimeId);
        if (existing?.candleTime === Number(active.time) && existing.symbol === symbol) return;
        if (existing) clearTimeout(existing.timer);

        const dueAt = Number(active.time) + tfMs + MarketFeed.BAR_CLOSE_GRACE_MS;
        const delay = Math.max(0, dueAt - now);
        const timer = setTimeout(async () => {
            const scheduled = this._runtimeCandleTimers.get(runtimeId);
            if (!scheduled || scheduled.timer !== timer) return;
            this._runtimeCandleTimers.delete(runtimeId);

            const latest = instance.getActiveCandle(symbol);
            if (!latest || Number(latest.time) !== Number(active.time) ||
                entry.actualState !== "ACTIVE") return;
            try {
                await this.feedBar(runtimeId, { ...latest, symbol });
            } catch (error) {
                log.error(`[CANDLE:${runtimeId}] timed close failed: ${error?.message || error}`);
            }
        }, delay);
        timer.unref?.();
        this._runtimeCandleTimers.set(runtimeId, {
            timer,
            candleTime: Number(active.time),
            symbol
        });
    }

    scheduleCandleClose(runtimeId) {
        const entry = this._resolveDeps().registry?.get?.(runtimeId) || null;
        if (!entry) return false;
        this._scheduleCandleClose(entry, { symbol: entry.symbol });
        return this._runtimeCandleTimers.has(runtimeId);
    }

    getProviderStatuses({ userId } = {}) {
        const providers = new Map();
        const scopedUserId = String(userId || "").trim();
        for (const [runtimeId, entry] of this._runtimeProviders.entries()) {
            const runtimeEntry = this._deps?.registry?.get?.(runtimeId) || null;
            if (scopedUserId && String(runtimeEntry?.userId || "") !== scopedUserId) continue;
            const provider = entry.provider;
            let providerStatus = providers.get(provider);
            if (!providerStatus) {
                const status = typeof provider.getStatus === "function" ? provider.getStatus() : {};
                providerStatus = { runtimeIds: [], runtimes: [], ...status };
                providers.set(provider, providerStatus);
            }
            providerStatus.runtimeIds.push(runtimeId);
            const stat = this._runtimeStats.get(runtimeId) || {
                receivedTicks: 0,
                processedTicks: 0,
                failedTicks: 0,
                lastTickAt: 0
            };
            providerStatus.runtimes.push({
                runtimeId,
                mode: runtimeEntry?.mode || null,
                symbol: runtimeEntry?.symbol || null,
                actualState: runtimeEntry?.actualState || null,
                connectionState: providerStatus.state || (providerStatus.connected ? "CONNECTED" : "DISCONNECTED"),
                receivedTicks: stat.receivedTicks,
                processedTicks: stat.processedTicks,
                failedTicks: stat.failedTicks,
                lastTickAt: stat.lastTickAt,
                lastTickAgeMs: stat.lastTickAt ? Math.max(0, Date.now() - stat.lastTickAt) : null,
                lastError: providerStatus.lastError || null,
                lastClose: providerStatus.lastClose || null,
                lastConnectedAt: Number(providerStatus.lastConnectedAt || 0),
                connectionAttempts: Number(providerStatus.connectionAttempts || 0)
            });
        }
        return Array.from(providers.values());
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
        if (!entry || entry.actualState !== "ACTIVE") return;
        const processed = await this._feedRuntime(entry, {
            symbol: bar.symbol,
            time: bar.time,
            price: bar.close,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: bar.volume
        }, { source: "bar" });
        if (processed !== false) {
            this._publishClosedRuntimeCandle(entry, bar);
            const tfMs = Number(entry.instance?.tfMs);
            if (Number.isFinite(tfMs) && tfMs > 0) {
                this._runtimeCandleTimes.set(runtimeId, Number(bar.time) + tfMs);
            } else {
                this._runtimeCandleTimes.delete(runtimeId);
            }
        }
    }

    _publishClosedRuntimeCandle(entry, bar) {
        const symbol = String(bar?.symbol || "").trim().toUpperCase();
        const time = Number(bar?.time);
        const values = [bar?.open, bar?.high, bar?.low, bar?.close].map(Number);
        if (!symbol || !Number.isFinite(time) || !values.every(Number.isFinite)) return;

        bus.emit(EVENTS.MARKET.CANDLE, {
            runtimeId: entry.runtimeId,
            symbol,
            timeframe: entry.instance?.timeframe || "1m",
            time,
            open: values[0],
            high: values[1],
            low: values[2],
            close: values[3],
            volume: Number(bar.volume || 0),
            isClosed: true
        }, {
            userId: entry.userId,
            accountId: entry.accountId || null,
            runtimeId: entry.runtimeId,
            symbol,
            ts: Date.now()
        });
    }

    _publishRuntimeCandle(entry, symbol) {
        const instance = entry?.instance;
        if (typeof instance?.getActiveCandle !== "function") return;

        const active = instance.getActiveCandle(symbol);
        if (!active || !Number.isFinite(Number(active.time))) return;

        const previousTime = this._runtimeCandleTimes.get(entry.runtimeId);
        if (previousTime !== undefined && Number(active.time) > previousTime &&
            typeof instance.getLatestCandle === "function") {
            const closed = instance.getLatestCandle(symbol);
            if (closed && Number(closed.time) === previousTime) {
                bus.emit(EVENTS.MARKET.CANDLE, {
                    ...closed,
                    runtimeId: entry.runtimeId,
                    symbol,
                    timeframe: instance.timeframe || "1m",
                    isClosed: true
                }, {
                    userId: entry.userId,
                    accountId: entry.accountId || null,
                    runtimeId: entry.runtimeId,
                    symbol,
                    ts: Date.now()
                });
            }
        }

        this._runtimeCandleTimes.set(entry.runtimeId, Number(active.time));
        bus.emit(EVENTS.MARKET.CANDLE, {
            ...active,
            runtimeId: entry.runtimeId,
            symbol,
            timeframe: instance.timeframe || "1m",
            isClosed: false
        }, {
            userId: entry.userId,
            accountId: entry.accountId || null,
            runtimeId: entry.runtimeId,
            symbol,
            ts: Date.now()
        });
    }

    _publishRuntimeCandle(entry, symbol) {
        const instance = entry?.instance;
        if (typeof instance?.getActiveCandle !== "function") return;

        const active = instance.getActiveCandle(symbol);
        if (!active || !Number.isFinite(Number(active.time))) return;

        const previousTime = this._runtimeCandleTimes.get(entry.runtimeId);
        if (previousTime !== undefined && Number(active.time) > previousTime &&
            typeof instance.getLatestCandle === "function") {
            const closed = instance.getLatestCandle(symbol);
            if (closed && Number(closed.time) === previousTime) {
                bus.emit(EVENTS.MARKET.CANDLE, {
                    ...closed,
                    runtimeId: entry.runtimeId,
                    symbol,
                    timeframe: instance.timeframe || "1m",
                    isClosed: true
                }, {
                    userId: entry.userId,
                    accountId: entry.accountId || null,
                    runtimeId: entry.runtimeId,
                    symbol,
                    ts: Date.now()
                });
            }
        }

        this._runtimeCandleTimes.set(entry.runtimeId, Number(active.time));
        bus.emit(EVENTS.MARKET.CANDLE, {
            ...active,
            runtimeId: entry.runtimeId,
            symbol,
            timeframe: instance.timeframe || "1m",
            isClosed: false
        }, {
            userId: entry.userId,
            accountId: entry.accountId || null,
            runtimeId: entry.runtimeId,
            symbol,
            ts: Date.now()
        });
    }

    /**
     * Serialize hook execution per runtime. Overlapping executions for the same
     * runtime are forbidden (RT-10). The queue is bounded; packets beyond the
     * depth limit are dropped and reported instead of growing without limit.
     */
    async _feedRuntime(entry, tick, context = { source: "tick" }) {
        const runtimeId = entry?.runtimeId;
        if (!runtimeId) return this._dispatchRuntime(entry, tick, context);

        const depth = (this._dispatchDepths.get(runtimeId) || 0) + 1;
        if (depth > MarketFeed.MAX_DISPATCH_DEPTH) {
            log.warn(`[STRATEGY:${runtimeId}] dispatch queue full (${depth}); packet dropped`);
            return false;
        }
        this._dispatchDepths.set(runtimeId, depth);

        const previous = this._dispatchQueues.get(runtimeId) || Promise.resolve();
        const current = previous
            .catch(() => {})
            .then(() => this._dispatchRuntime(entry, tick, context));

        this._dispatchQueues.set(runtimeId, current);
        try {
            return await current;
        } finally {
            const remaining = (this._dispatchDepths.get(runtimeId) || 1) - 1;
            if (remaining <= 0) this._dispatchDepths.delete(runtimeId);
            else this._dispatchDepths.set(runtimeId, remaining);
            if (this._dispatchQueues.get(runtimeId) === current) {
                this._dispatchQueues.delete(runtimeId);
            }
        }
    }

    async _dispatchRuntime(entry, tick, context = { source: "tick" }) {
        const { instance, broker } = entry;
        if (!instance || !broker || entry.actualState !== "ACTIVE") return false;

        if (typeof broker.onTick === "function") {
            try { await broker.onTick(tick); } catch (_) { /* best effort */ }
        }

        if (typeof broker.getPositionSnapshot === "function" &&
            typeof instance._syncPositionSnapshot === "function") {
            instance._syncPositionSnapshot(broker.getPositionSnapshot());
        }
        if (typeof broker.getStrategyAccountSnapshot === "function" &&
            typeof instance._syncAccountSnapshot === "function") {
            instance._syncAccountSnapshot(broker.getStrategyAccountSnapshot());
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
            const timeoutMs = Number(process.env.COREX_STRATEGY_TIMEOUT_MS || 2000);
            const startedAt = Date.now();
            signal = instance.onMarketData(packet, context);

            if (signal && typeof signal.then === "function") {
                // Promise-returning hooks are invalid (STRATEGY_ASYNC_HOOK).
                // The legacy await is retained for compatibility, but it is
                // explicitly non-cancellable: the orphaned hook may still be
                // running after the timeout.
                log.warn(
                    `[STRATEGY:${entry.runtimeId}] STRATEGY_ASYNC_HOOK: onMarketData returned a Promise; ` +
                    `awaiting with ${timeoutMs}ms timeout (non-cancellable)`
                );
                signal = await this._withTimeout(signal, timeoutMs, entry.runtimeId);
            } else {
                const elapsed = Date.now() - startedAt;
                if (elapsed > timeoutMs) {
                    log.warn(
                        `[STRATEGY:${entry.runtimeId}] STRATEGY_TIMEOUT: synchronous dispatch took ` +
                        `${elapsed}ms (> ${timeoutMs}ms); already completed, cannot cancel`
                    );
                }
            }

            try {
                this._publishRuntimeCandle(entry, packet.symbol);
            } catch (candleError) {
                log.warn(`[CANDLE:${entry.runtimeId}] publish failed: ${candleError.message}`);
            }
            if (context?.source !== "bar") this._scheduleCandleClose(entry, packet);
        } catch (e) {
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
            const deps = this._resolveDeps();
            const authority = deps.executionAuthority;
            const result = authority
                ? await authority.submit({
                    runtimeId: entry.runtimeId,
                    accountId: entry.accountId,
                    source: "strategy",
                    intent: signal,
                })
                : await broker.handle(signal);

            if (typeof broker.getPositionSnapshot === "function" &&
                typeof instance._syncPositionSnapshot === "function") {
                instance._syncPositionSnapshot(broker.getPositionSnapshot());
            }

            this._dispatchFill(entry, signal, result);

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

    _withTimeout(promise, timeoutMs, runtimeId) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                const err = new Error(
                    `STRATEGY_TIMEOUT: onMarketData did not return within ${timeoutMs}ms ` +
                    `(non-cancellable; result ignored)`
                );
                err.code = "STRATEGY_TIMEOUT";
                reject(err);
            }, timeoutMs);
            promise.then(
                (value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve(value);
                },
                (error) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    reject(error);
                }
            );
        });
    }

    _handleBrokerFill(fill) {
        if (!fill || typeof fill !== "object" || !fill.runtimeId) return;
        let entry = null;
        try {
            entry = this._resolveDeps().registry?.get?.(fill.runtimeId) || null;
        } catch (error) {
            log.warn(`[FILL:${fill.runtimeId}] runtime lookup failed: ${error?.message || error}`);
            return;
        }
        if (!entry?.instance || typeof entry.instance.onFill !== "function") return;
        if (typeof entry.broker?.getPositionSnapshot === "function"
            && typeof entry.instance._syncPositionSnapshot === "function") {
            try {
                entry.instance._syncPositionSnapshot(entry.broker.getPositionSnapshot());
            } catch (error) {
                log.warn(`[FILL:${fill.runtimeId}] position snapshot refresh failed: ${error?.message || error}`);
            }
        }

        const signal = {
            symbol: fill.symbol,
            side: fill.side,
            price: fill.price ?? fill.fill_price,
            intent: fill.intent || null
        };
        this._dispatchFill(entry, signal, {
            ...fill,
            status: fill.status || "FILLED",
            filled: fill.filled ?? fill.quantity,
            avgFillPrice: fill.avgFillPrice ?? fill.fill_price ?? fill.price,
            timestamp: fill.timestamp ?? fill.filled_at
        });
    }

    _dispatchFill(entry, signal, result) {
        if (!result || typeof result !== "object") return;
        const status = String(result.status || "").toUpperCase();
        const filledQty = Number(result.filled ?? result.quantity ?? 0);
        const isConfirmed = (status === "FILLED" || status === "PARTIALLY_FILLED") &&
            Number.isFinite(filledQty) && filledQty > 0;
        if (!isConfirmed) return;

        const fillId = result.executionId || result.execution_id ||
            result.fillId || result.fill_id || result.orderId || result.order_id || null;
        if (fillId && this._wasFillDispatched(entry.runtimeId, fillId)) return;

        const fillPrice = Number(result.avgFillPrice ?? result.fillPrice ?? result.price ?? signal.price);
        const fill = {
            ...result,
            symbol: result.symbol || signal.symbol,
            side: result.side || signal.side,
            quantity: filledQty,
            fill_price: Number.isFinite(fillPrice) ? fillPrice : Number(signal.price),
            filled_at: Number(result.timestamp || result.filled_at || Date.now()),
            orderId: result.orderId || result.order_id || null,
            executionId: result.executionId || result.execution_id || null,
            intent: signal.intent
        };

        try {
            const ret = entry.instance.onFill(fill);
            if (ret && typeof ret.then === "function") {
                log.warn(`[FILL:${entry.runtimeId}] STRATEGY_ASYNC_HOOK: onFill returned a Promise; ignored`);
            }
        } catch (e) {
            log.error(`[FILL:${entry.runtimeId}] onFill threw: ${e.message}`);
        }

        if (fillId) this._markFillDispatched(entry.runtimeId, fillId);
    }

    _wasFillDispatched(runtimeId, fillId) {
        const seen = this._dispatchedFills.get(runtimeId);
        return !!seen && seen.has(fillId);
    }

    _markFillDispatched(runtimeId, fillId) {
        let seen = this._dispatchedFills.get(runtimeId);
        if (!seen) {
            seen = new Set();
            this._dispatchedFills.set(runtimeId, seen);
        }
        seen.add(fillId);
        if (seen.size > MarketFeed.MAX_TRACKED_FILLS) {
            const oldest = seen.values().next().value;
            seen.delete(oldest);
        }
    }
}

MarketFeed.MAX_DISPATCH_DEPTH = 100;
MarketFeed.MAX_TRACKED_FILLS = 1000;
MarketFeed.BAR_CLOSE_GRACE_MS = 250;
MarketFeed.STALE_FEED_MULTIPLIER = 2;
MarketFeed.STALE_FEED_MIN_TIMEOUT_MS = 30_000;
MarketFeed.STALE_FEED_MAX_TIMEOUT_MS = 300_000;

const marketFeed = new MarketFeed();
marketFeed.MarketFeed = MarketFeed;
module.exports = marketFeed;
