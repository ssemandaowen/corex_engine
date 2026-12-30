"use strict";

const rootLogger = require("@utils/logger");
const { INTENTS, SIDES, DEFAULT_STRATEGY_CONFIG, PERFORMANCE } = require("@config/constants");
const { getStrategyApi } = require("./StrategyIntrospection");
const StrategyStateStore = require("./StrategyStateStore");
const StrategyDataManager = require("./StrategyDataManager");
const StrategyPositionManager = require("./StrategyPositionManager");
const StrategyRuntimeUtils = require("./StrategyRuntimeUtils");
const ParamSchema = require("./ParamSchema");
const { IndicatorManager } = require("./IndicatorManager");
const { ContextBuilder } = require("./ContextBuilder");
const PlotBuffer = require("./PlotBuffer");
const Frame = require("./kernel/Frame");

/**
 * Immutable architectural invariant: the largest lookback window a strategy may
 * request. Shared with StrategyValidator so validation and enforcement can never
 * disagree on the limit.
 */
const MAX_ALLOWED_LOOKBACK = 100000;
const STRATEGY_ASYNC_HOOK = "STRATEGY_ASYNC_HOOK";
const STATE_FLUSH_TIMEOUT_MS = 2000;

/**
 * Strategy hooks are synchronous by contract. A thenable return means the
 * strategy is doing async work, which the runtime cannot safely sequence.
 */
const assertSyncHook = (hook, result) => {
    if (result && typeof result.then === "function") {
        const err = new Error(
            `${STRATEGY_ASYNC_HOOK}: ${hook} returned a Promise; strategy hooks must be synchronous`
        );
        err.code = STRATEGY_ASYNC_HOOK;
        throw err;
    }
    return result;
};

let _sharedMath = null;
const getSharedMath = () => {
    if (_sharedMath) return _sharedMath;
    try {
        _sharedMath = require("mathjs");
    } catch {
        _sharedMath = null;
    }
    return _sharedMath;
};

const SignalHelpers = {
    entryLong(params = {}) {
        const signal = this._createSignal(this.INTENT.ENTER, this.SIDE.LONG, params);
        if (signal) {
            const qty = this._resolveOrderQuantity({ signal, params });
            if (!Number.isFinite(qty) || qty <= 0) {
                this.log?.warn?.(`[${this.id}] entryLong rejected: invalid quantity`);
                return null;
            }
            this.positions.open(signal.symbol, "long", qty, signal.price);
            signal.quantity = qty;
            const protection = this._resolveProtectionLevels({
                side: this.SIDE.LONG,
                price: signal.price,
                params
            });
            if (protection.sl > 0)       signal.sl       = protection.sl;
            if (protection.tp > 0)       signal.tp       = protection.tp;
            if (protection.trailPct > 0) signal.trailPct = protection.trailPct;
        }
        return signal;
    },
    entryShort(params = {}) {
        const signal = this._createSignal(this.INTENT.ENTER, this.SIDE.SHORT, params);
        if (signal) {
            const qty = this._resolveOrderQuantity({ signal, params });
            if (!Number.isFinite(qty) || qty <= 0) {
                this.log?.warn?.(`[${this.id}] entryShort rejected: invalid quantity`);
                return null;
            }
            this.positions.open(signal.symbol, "short", qty, signal.price);
            signal.quantity = qty;
            const protection = this._resolveProtectionLevels({
                side: this.SIDE.SHORT,
                price: signal.price,
                params
            });
            if (protection.sl > 0)       signal.sl       = protection.sl;
            if (protection.tp > 0)       signal.tp       = protection.tp;
            if (protection.trailPct > 0) signal.trailPct = protection.trailPct;
        }
        return signal;
    },
    exitLong(params = {}) {
        const signal = this._createSignal(this.INTENT.EXIT, this.SIDE.LONG, params);
        if (signal) {
            const qty = this._resolveExitQuantity(signal.symbol, params.quantity);
            if (Number.isFinite(qty) && qty > 0) signal.quantity = qty;
            this.positions.close(signal.symbol, signal.price);
        }
        return signal;
    },
    exitShort(params = {}) {
        const signal = this._createSignal(this.INTENT.EXIT, this.SIDE.SHORT, params);
        if (signal) {
            const qty = this._resolveExitQuantity(signal.symbol, params.quantity);
            if (Number.isFinite(qty) && qty > 0) signal.quantity = qty;
            this.positions.close(signal.symbol, signal.price);
        }
        return signal;
    },
    exitAll(params = {}) {
        const signal = this._createSignal(this.INTENT.EXIT, this.SIDE.FLAT, params);
        if (signal) {
            const qty = this._resolveExitQuantity(signal.symbol, params.quantity);
            if (Number.isFinite(qty) && qty > 0) signal.quantity = qty;
            this.positions.close(signal.symbol, signal.price);
        }
        return signal;
    },
    flipToLong(params = {}) {
        this._flipNext = { side: this.SIDE.LONG, params };
        return this.exitAll(params);
    },
    flipToShort(params = {}) {
        this._flipNext = { side: this.SIDE.SHORT, params };
        return this.exitAll(params);
    },
    applyFlip(symbol) {
        if (!this._flipNext) return null;
        const next = this._flipNext;
        this._flipNext = null;
        return next.side === this.SIDE.LONG
            ? this.entryLong({ symbol, ...next.params })
            : this.entryShort({ symbol, ...next.params });
    }
};

class Strategy {
    constructor(config = {}) {
        if (!config.symbols || (Array.isArray(config.symbols) && config.symbols.length === 0)) {
            if (typeof config.symbol === "string" && config.symbol.trim().length > 0) {
                config.symbols = [config.symbol.trim().toUpperCase()];
            } else if (Array.isArray(this.constructor.symbols) && this.constructor.symbols.length > 0) {
                config.symbols = [...this.constructor.symbols];
            }
        }
        if (!config.timeframe && this.constructor.timeframe) {
            config.timeframe = this.constructor.timeframe;
        }

        this.runtimeId = config.runtimeId || config.id || `strat_${Date.now()}`;
        this.id = this.runtimeId;
        this.name = config.name || this.constructor.name || "Strategy";
        this.__corexStandardized = true;

        this.symbols = Array.isArray(config.symbols) ? [...config.symbols] : [];
        const declaredSymbols = Array.from(new Set(this.symbols
            .map((value) => String(value || "").trim().toUpperCase())
            .filter(Boolean)));
        if (declaredSymbols.length > 1) {
            throw new Error("MULTI_SYMBOL_RUNTIME_UNSUPPORTED: one symbol is allowed per strategy runtime");
        }
        // An empty universe is allowed for dynamic symbol registration:
        // strategies that declare no symbols are bound at start time via
        // the global symbol registry instead of the script-declared list.

        const rawLookback = config.lookback !== undefined ? config.lookback : (this.constructor.lookback !== undefined ? this.constructor.lookback : 100);
        if (!Number.isFinite(Number(rawLookback)) || Number(rawLookback) <= 0) {
            throw new Error(`[Strategy] Invalid lookback window: ${rawLookback}. Lookback must be a positive finite number.`);
        }
        if (Number(rawLookback) > MAX_ALLOWED_LOOKBACK) {
            throw new Error(`[Strategy] Lookback window ${rawLookback} exceeds maximum allowed limit (${MAX_ALLOWED_LOOKBACK}).`);
        }
        this.lookback = Number(rawLookback);
        this.candleBased = config.candleBased !== false;
        this.timeframe = config.timeframe || "1m";

        this.max_data_history = Math.min(
            config.max_data_history || DEFAULT_STRATEGY_CONFIG.MAX_DATA_HISTORY,
            Math.max(500, this.lookback * PERFORMANCE.WARMUP_MULTIPLIER)
        );
        this.tfMs = this._getTFMs(this.timeframe);

        this._accountSnapshot = null;
        this._posSnapshot = { positions: {}, openCount: 0, totalUnrealized: 0 };

        this.env = Object.freeze({
            mode: "UNKNOWN",
            isBacktest: false,
            isPaper: false,
            isLive: false,
            runtimeId: this.runtimeId,
            symbol: this.symbols[0] || "",
        });

        this.INTENT = INTENTS;
        this.SIDE = SIDES;
        this.log = rootLogger.createModuleLogger(`STRATEGY:${this.id}`, {
            category: "strategy",
            ui: true,
            uiLevels: ["debug", "info", "warn", "error"]
        });

        Object.defineProperty(this, "math", {
            configurable: false,
            enumerable: true,
            get: () => getSharedMath()
        });

        // Resolve schema and params
        const staticParams = ParamSchema.collectFromClass(this.constructor);
        this.schema = ParamSchema.toSchema(staticParams);
        this.params = {};
        this._applyDefaults();
        if (config.params != null) {
            const startupParams = ParamSchema.applyPatch(this.params, config.params, this.schema);
            if (!startupParams.valid) {
                const details = Object.entries(startupParams.errors || {})
                    .map(([key, message]) => `${key}: ${message}`)
                    .join("; ");
                const error = new Error(`Invalid startup strategy parameters: ${details || "invalid parameter patch"}`);
                error.code = "INVALID_STRATEGY_PARAMS";
                error.errors = startupParams.errors || {};
                throw error;
            }
            Object.assign(this.params, startupParams.applied);
        }

        this.dataManager = new StrategyDataManager({
            symbols: this.symbols,
            maxHistory: this.max_data_history
        });

        this.lastTick = null;
        this.currentBar = null;
        this._signalState = {};
        this._flipNext = null;
        this.positions = new StrategyPositionManager();
        this.state = new StrategyStateStore(this.runtimeId);
        this.plotBuffer = new PlotBuffer(config.plotBufferOptions || {});
        this._packetFrame = new Frame();
        this._indicatorFrame = new Frame();

        this._declarativeInitialized = false;
        this._started = false;
        this._destroyed = false;
        this._destroyPromise = null;
        this._userHooks = {};
        this._indicatorManager = null;
        this._ctxBuilder = null;

        this._captureAndShadowHooks();

        // Populate immutable __corexApi from package-owned introspection.
        // Consumed by executionController and compiler instead of engine-side recomputation.
        this.__corexApi = Object.freeze(getStrategyApi(this));
    }

    _attachRuntime({ accountSnapshot, positionSnapshot, mode, runtimeId, symbol, instrument }) {
        this._syncAccountSnapshot(accountSnapshot);
        const m = String(mode || "UNKNOWN").toUpperCase();
        const resolved = instrument || this._corexInstrument || null;
        this.env = Object.freeze({
            mode: m,
            isBacktest: m === "BACKTEST",
            isPaper: m === "PAPER",
            isLive: m === "LIVE",
            runtimeId: runtimeId || this.runtimeId,
            symbol: symbol || resolved?.canonical || this.symbols[0] || "",
            ...(resolved
                ? { instrument: resolved, pipScale: resolved.pipScale, assetClass: resolved.assetClass }
                : {}),
        });
        if (positionSnapshot && typeof positionSnapshot === "object") {
            this._syncPositionSnapshot(positionSnapshot);
        }
    }

    _syncAccountSnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== "object") {
            this._accountSnapshot = null;
            return;
        }
        // BrokerContract supplies a frozen, minimal view; reuse it on the hot
        // path rather than allocating a second snapshot for every market tick.
        if (Object.isFrozen(snapshot)) {
            this._accountSnapshot = snapshot;
            return;
        }
        const balance = snapshot.balance == null ? null : Number(snapshot.balance);
        const equity = snapshot.equity == null ? null : Number(snapshot.equity);
        this._accountSnapshot = Object.freeze({
            balance: Number.isFinite(balance) ? balance : null,
            equity: Number.isFinite(equity) ? equity : null
        });
    }

    _syncPositionSnapshot(snapshot) {
        if (snapshot && typeof snapshot === "object") {
            this._posSnapshot = snapshot;
        }
    }

    _applyDefaults() {
        for (const [key, spec] of Object.entries(this.schema || {})) {
            const def = spec && Object.prototype.hasOwnProperty.call(spec, "default") ? spec.default : null;
            if (def && typeof def === "object" && !Array.isArray(def)) {
                try {
                    this.params[key] = JSON.parse(JSON.stringify(def));
                } catch {
                    this.params[key] = def;
                }
            } else {
                this.params[key] = def;
            }
        }
    }

    _captureAndShadowHooks() {
        const hooks = ["onStart", "onBar", "onTick", "onFill", "onStop", "onPlot"];
        for (const hook of hooks) {
            const fn = this[hook];
            if (typeof fn === "function" && fn !== Strategy.prototype[hook]) {
                this._userHooks[hook] = fn.bind(this);
                if (hook === "onPlot") {
                    // Plot-only hook is invoked explicitly by historical/live evaluators.
                } else if (hook === "onBar") {
                    this.onBar = (packet) => this._processData(packet, { source: "bar" });
                } else if (hook === "onTick") {
                    this.onTick = (packet) => this._processData(packet, { source: "tick" });
                } else if (hook === "onFill") {
                    this.onFill = (fill) => {
                        if (this._destroyed) return null;
                        this._ensureInitialized();
                        const ctx = this._ctxBuilder.buildContext(
                            {
                                symbol: fill.symbol,
                                time: fill.filled_at || Date.now(),
                                price: fill.fill_price,
                                close: fill.fill_price
                            },
                            false
                        );
                        return assertSyncHook("onFill", this._userHooks.onFill(ctx, fill));
                    };
                }
            }
        }
    }

    _ensureInitialized() {
        if (this._declarativeInitialized) return;
        this._declarativeInitialized = true;

        this._indicatorManager = new IndicatorManager(this);
        this._indicatorManager.initialize();

        this._ctxBuilder = new ContextBuilder(this, this._indicatorManager);
        this._ctxBuilder.ensureInitialized();
    }

    series(symbol, field = "close", n = null) {
        const window = this.dataManager.getLookbackWindow(symbol || this.symbols[0], n || undefined);
        return window.map(b => b[field]);
    }

    getActiveCandle(symbol = this.symbols[0]) {
        return this.dataManager.getActiveCandle(symbol);
    }

    _evaluatePlotHistorical(frames) {
        if (!Array.isArray(frames) || frames.length === 0) return { ok: false, points: 0 };
        this._ensureInitialized();
        if (typeof this._userHooks.onPlot !== "function") return { ok: true, points: 0, implemented: false };

        let pointsBefore = this.plotBuffer ? this.plotBuffer.snapshotPointCount() : 0;
        for (const frame of frames) {
            if (!frame || typeof frame !== "object") continue;
            try {
                const packet = frame.toPacket ? frame.toPacket() : frame;
                // Indicators have already advanced once for this frame in the
                // market-data/warmup pipeline. Plot-context construction is read-only.
                const ctx = this._ctxBuilder.buildPlotContext(packet, true);
                const result = Reflect.apply(this._userHooks.onPlot, this, [ctx, packet]);
                if (result && typeof result.then === "function") {
                    this.log?.warn?.(`[${this.id}] onPlot returned Promise; plotting hooks must be synchronous`);
                }
            } catch (error) {
                this.log?.error?.(`[${this.id}] historical onPlot failed: ${error?.message || error}`);
            }
        }
        const pointsAfter = this.plotBuffer ? this.plotBuffer.snapshotPointCount() : 0;
        return { ok: true, points: pointsAfter - pointsBefore, implemented: true };
    }

    _evaluatePlotLive(packet, isBar = true, indicatorFrame = null) {
        this._ensureInitialized();
        if (typeof this._userHooks.onPlot !== "function") return false;
        const normalized = packet instanceof Frame ? packet.toPacket() : packet;
        const ctx = this._ctxBuilder.buildPlotContext(normalized, isBar);
        const result = Reflect.apply(this._userHooks.onPlot, this, [ctx, normalized]);
        if (result && typeof result.then === "function") {
            this.log?.warn?.(`[${this.id}] onPlot returned Promise; plotting hooks must be synchronous`);
        }
        return true;
    }

    getLatestCandle(symbol = this.symbols[0]) {
        return this.dataManager.getLatest(symbol);
    }

    getPlotDelta() {
        return this.plotBuffer ? this.plotBuffer.getPlotDelta() : { series: {}, marks: [] };
    }


    resetState() {
        this.dataManager?.data?.clear?.();
        this.dataManager = new StrategyDataManager({
            symbols: this.symbols,
            maxHistory: this.max_data_history
        });
        this.lastTick = null;
        this.currentBar = null;
        this._signalState = {};
        this._flipNext = null;
        this.positions = new StrategyPositionManager();
    }

    destroy() {
        if (this._destroyed) return this._destroyPromise || Promise.resolve();
        this._destroyed = true;
        this._started = false;

        this._ensureInitialized();
        if (this._userHooks.onStop) {
            try {
                const ctx = this._ctxBuilder.buildContext(
                    { symbol: this.symbols[0], time: Date.now(), close: 0 }, false
                );
                assertSyncHook("onStop", this._userHooks.onStop(ctx));
            } catch (err) {
                this.log?.error?.(`[${this.id}] onStop failed: ${err?.message || err}`);
            }
        }

        let flush = null;
        if (this.state && typeof this.state.flush === "function") {
            try {
                flush = this.state.flush();
            } catch (_) {
                flush = null;
            }
        }

        this.resetState();

        const flushSettled = flush && typeof flush.then === "function"
            ? flush.catch(() => {})
            : Promise.resolve();
        const bounded = new Promise((resolve) => {
            const timer = setTimeout(resolve, STATE_FLUSH_TIMEOUT_MS);
            if (typeof timer.unref === "function") timer.unref();
            flushSettled.then(() => {
                clearTimeout(timer);
                resolve();
            });
        });

        this._destroyPromise = bounded;
        return bounded;
    }

    _processData(packet, meta = {}) {
        if (this._destroyed) return null;
        this._ensureInitialized();

        const isBar = (meta.source || meta.type || "tick") === "bar";
        if (!this._packetFrame.load(packet)) return null;

        const symbol = this._packetFrame.symbol;
        if (!symbol) return null;
        const frame = this._packetFrame;
        const normalizedPacket = frame.toPacket();
        let completedBar = null;
        let indicatorFrame = null;

        if (isBar) {
            const ingested = this.dataManager.ingestBar(frame);
            if (!ingested) return null;
            this.currentBar = ingested;
            completedBar = ingested;
            if (this.dataManager.lastIngestResult?.replaced) {
                this._indicatorManager.reseedIndicators();
            } else {
                indicatorFrame = frame;
            }
        } else {
            this.lastTick = normalizedPacket;
            const result = this.dataManager.updateTick(frame, this.tfMs);
            if (result.ignored) return null;
            if (result.closed) {
                this.currentBar = result.candle;
                completedBar = { ...result.candle, symbol };
                if (this._indicatorFrame.load(result.candle)) {
                    this._indicatorFrame.symbol = symbol;
                    indicatorFrame = this._indicatorFrame;
                }
            }
        }

        // Advance indicators once for a completed candle before either hook
        // observes the closing tick. The tick-facing context is then restored
        // without advancing indicators a second time.
        const barPacket = completedBar ? (isBar ? normalizedPacket : completedBar) : null;
        let barContext = completedBar
            ? this._ctxBuilder.buildContext(barPacket, true, indicatorFrame)
            : null;
        const tickContext = isBar
            ? null
            : this._ctxBuilder.buildContext(normalizedPacket, false, null);
        const startContext = tickContext || barContext;
        if (!this._started) {
            this._started = true;
            if (typeof this._userHooks.onStart === "function") {
                assertSyncHook("onStart", this._userHooks.onStart(startContext));
            }
        }

        let signal = null;
        if (!isBar && typeof this._userHooks.onTick === "function") {
            signal = assertSyncHook("onTick", this._userHooks.onTick(tickContext, normalizedPacket));
        } else if (!isBar && typeof this.generateSignal === "function" && this.generateSignal !== Strategy.prototype.generateSignal) {
            signal = assertSyncHook(
                "generateSignal",
                this.generateSignal(normalizedPacket, { isWarmup: false })
            );
        }

        if (completedBar) {
            if (!isBar) {
                // ContextBuilder reuses one context object. Restore bar fields
                // after onTick while retaining the already-advanced indicators.
                barContext = this._ctxBuilder.buildContext(barPacket, true, null);
            }
            if (typeof this._userHooks.onBar === "function") {
                const barSignal = assertSyncHook("onBar", this._userHooks.onBar(barContext, barPacket));
                if (!signal && barSignal) signal = barSignal;
            }
            if (typeof this._evaluatePlotLive === "function") {
                try {
                    this._evaluatePlotLive(barPacket, true, indicatorFrame);
                } catch (error) {
                    this.log?.error?.(`[${this.id}] onPlot failed: ${error?.message || error}`);
                }
            }
        }

        if (!signal && this._flipNext) signal = this.applyFlip(symbol);
        if (signal) {
            if (typeof signal !== "object" || Array.isArray(signal)) {
                this.log?.warn?.(`[${this.id}] discarded non-object signal`);
                return null;
            }
            signal.symbol = symbol;
            signal.time = normalizedPacket.time;
            signal.barTime = this.currentBar?.time;
            signal.tf = this.timeframe;
        }
        return signal;
    }

    /**
     * Tick hooks receive the live quote in ctx.price. Indicator values advance
     * only when a candle closes; the closing tick sees the newly completed bar's
     * values, while other ticks see the previous completed-bar state.
     */
    onTick(tick) {
        return this._processData(tick, { source: "tick" });
    }

    onBar(bar) {
        return this._processData(bar, { source: "bar" });
    }

    onMarketData(packet, context = {}) {
        if (context?.source === "bar") return this.onBar(packet);
        return this.onTick(packet);
    }

    generateSignal(packet, context = {}) {
        return this.onMarketData(packet, context);
    }

    /**
     * Return a canonical state snapshot for status reporting.
     * Fields: id, name, symbols, timeframe, mode.
     * Mode reflects the last _attachRuntime() call, or "UNKNOWN" before runtime attach.
     */
    getStateSnapshot() {
        return {
            id: this.id,
            name: this.name,
            symbols: [...this.symbols],
            timeframe: this.timeframe,
            mode: this.env.mode || "UNKNOWN",
        };
    }

    buy(params) { return this.entryLong(params); }
    sell(params) { return this.entryShort(params); }
    exit(params) { return this.exitAll(params); }
    long(params) { return this.entryLong(params); }
    short(params) { return this.entryShort(params); }
    close(params) { return this.exitAll(params); }

    pos(state, symbol, set = false) {
        const sym = symbol || this.symbols[0];
        if (set) {
            if (state === "flat") {
                this.positions.close(sym, this._resolveCurrentPrice({ symbol: sym }));
            } else {
                this.positions.open(sym, state, 1, this._resolveCurrentPrice({ symbol: sym }));
            }
            return true;
        }
        const record = this._posSnapshot.positions?.[sym];
        if (state === "flat") return !record || record.side === "flat";
        return record?.side === state;
    }

    _resolveOrderQuantity({ signal, params = {} } = {}) {
        const minQty = params.minQty ?? this.params?.minQty ?? 0;
        const maxQty = params.maxQty ?? this.params?.maxQty;
        const step = params.step ?? this.params?.qtyStep;

        const explicit = this._normalizeQuantity(params.quantity, {
            fallbackQty: 0,
            minQty,
            maxQty,
            step
        });
        if (explicit > 0) return explicit;

        const sized = this.sizePosition({
            symbol: signal?.symbol,
            price: signal?.price,
            riskPct: this.params?.riskPct ?? 1,
            minQty,
            maxQty,
            step,
            fallbackQty: 1
        });

        return this._normalizeQuantity(sized, {
            fallbackQty: 0,
            minQty,
            maxQty,
            step
        });
    }

    _resolveExitQuantity(symbol, requestedQty) {
        const openQty = Number(this._posSnapshot.positions?.[symbol]?.quantity || 0);
        const normalizedRequested = this._normalizeQuantity(requestedQty, {
            fallbackQty: 0,
            minQty: 0
        });
        if (normalizedRequested > 0 && openQty > 0) return Math.min(normalizedRequested, openQty);
        if (normalizedRequested > 0) return normalizedRequested;
        if (openQty > 0) return openQty;
        return 0;
    }

    updateParams(newParams = {}) {
        this._ensureInitialized();
        if (!newParams || typeof newParams !== "object" || Array.isArray(newParams)) {
            return { valid: false, errors: { patch: "Patch must be an object" } };
        }

        // No-op fast path. This runs on every packet via the runtime's param
        // hot-swap, so an unchanged patch must not reach the schema validator or
        // allocate a result/errors/applied object set. Values are compared
        // raw (pre-coercion), so any value that still needs coercion is never
        // treated as unchanged.
        let isNoOp = true;
        for (const key in newParams) {
            if (this.params[key] !== newParams[key]) {
                isNoOp = false;
                break;
            }
        }
        if (isNoOp) {
            return { valid: true, applied: null, changed: false };
        }

        const result = ParamSchema.applyPatch(this.params, newParams, this.schema);
        if (!result.valid) {
            return result;
        }

        let changed = false;
        for (const [key, val] of Object.entries(result.applied)) {
            if (this.params[key] !== val) {
                this.params[key] = val;
                changed = true;
            }
        }

        if (changed && this._indicatorManager) {
            this._indicatorManager.reseedIndicators();
        }

        return result;
    }

    onStart(ctx) {}
    onPlot(ctx, bar) {}
    onStop(ctx) {}
    onFill(ctx, fill) {}
}

Object.assign(Strategy.prototype, SignalHelpers);
Object.assign(Strategy.prototype, StrategyRuntimeUtils);

module.exports = { Strategy, MAX_ALLOWED_LOOKBACK };
