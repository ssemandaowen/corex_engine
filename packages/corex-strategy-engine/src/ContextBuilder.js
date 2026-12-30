"use strict";

const ta = require("./ta");
const util = require("./util");
const Frame = require("./kernel/Frame");

function snapshotPlotValue(value, seen = new WeakSet()) {
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) return value;
    if (Array.isArray(value)) return Object.freeze(value.map((entry) => snapshotPlotValue(entry, seen)));
    if (!value || typeof value !== "object") return undefined;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    if (seen.has(value)) return undefined;
    seen.add(value);
    const snapshot = {};
    for (const [key, entry] of Object.entries(value)) {
        const safe = snapshotPlotValue(entry, seen);
        if (safe !== undefined) snapshot[key] = safe;
    }
    seen.delete(value);
    return Object.freeze(snapshot);
}

class ContextBuilder {
    constructor(strategy, indicatorManager) {
        this.strategy = strategy;
        this.indicatorManager = indicatorManager;
        this._initialized = false;
        this._ctx = null;
        this._symbol = "";
        this._close = 0;
        this._price = 0;
    }

    ensureInitialized() {
        if (this._initialized) return;
        this._initialized = true;
        this._buildPersistentCtx();
    }

    _buildPersistentCtx() {
        const s = this.strategy;
        const ctx = {};
        ctx.position = { side: "FLAT", entryPrice: 0, size: 0, unrealizedPnL: 0 };
        ctx.engine = { mode: (s.env && s.env.mode) || "UNKNOWN", barsReceived: 0, connected: true };
        ctx.params = s.params;
        ctx.state = s.state;
        ctx.indicators = this._buildIndicatorsObj();
        ctx.ta = ta;
        ctx.util = util;
        ctx.symbol = s.symbols && s.symbols[0] ? s.symbols[0] : "";
        ctx.price = 0;
        ctx.close = 0;
        ctx.time = 0;
        ctx.isBar = false;
        ctx.barTime = 0;
        ctx.go = {};
        this._wireGoCommands(ctx);
        ctx.flat = this._createFlatHandler(ctx);
        ctx.hasBars = (count = 1, symbol = ctx.symbol) => {
            const sym = symbol || ctx.symbol;
            if (s.dataManager && typeof s.dataManager.isWarmedUp === "function") return s.dataManager.isWarmedUp(sym, count);
            const series = typeof s.series === "function" ? s.series(sym, "close", count) : [];
            return series.length >= count;
        };
        ctx.requireBars = (count = 1, indicatorName = null, symbol = ctx.symbol) => {
            const sym = symbol || ctx.symbol;
            if (!ctx.hasBars(count, sym)) return false;
            if (indicatorName) {
                const ind = ctx.indicators && ctx.indicators[indicatorName];
                if (!ind || ind.ready !== true) return false;
            } else if (ctx.indicators) {
                for (const ind of Object.values(ctx.indicators)) {
                    if (ind && typeof ind.ready === "boolean" && !ind.ready) return false;
                }
            }
            return true;
        };
        ctx.plot = (name, value, options = null) => {
            if (s.plotBuffer && typeof s.plotBuffer.plot === "function") s.plotBuffer.plot(name, value, ctx.time || Date.now(), options);
        };
        ctx.mark = (name, message) => {
            if (s.plotBuffer && typeof s.plotBuffer.mark === "function") s.plotBuffer.mark(name, message, ctx.time || Date.now());
        };
        this._ctx = ctx;
    }

    _buildIndicatorsObj() {
        const obj = {};
        if (!this.indicatorManager) return obj;
        for (const name of this.indicatorManager.indicatorNames) obj[name] = this.indicatorManager.getIndicatorValue(name);
        return obj;
    }

    _buildPlotIndicatorsObj() {
        const snapshot = {};
        if (!this.indicatorManager) return Object.freeze(snapshot);
        for (const name of this.indicatorManager.indicatorNames) {
            const indicator = this.indicatorManager.getIndicatorValue(name);
            const values = {};
            for (const [key, value] of Object.entries(indicator || {})) {
                const safe = snapshotPlotValue(value);
                if (safe !== undefined) values[key] = safe;
            }
            snapshot[name] = Object.freeze(values);
        }
        return Object.freeze(snapshot);
    }

    _wireGoCommands(ctx) {
        const s = this.strategy;
        ctx.go.long = function goLong(qty, price) {
            return s.buy({ quantity: qty == null ? 1 : qty, price: price != null ? price : ctx.close, symbol: ctx.symbol });
        };
        ctx.go.short = function goShort(qty, price) {
            return s.sell({ quantity: qty == null ? 1 : qty, price: price != null ? price : ctx.close, symbol: ctx.symbol });
        };
        ctx.go.scale = function goScale(qty, price) {
            return s.buy({ quantity: qty == null ? 1 : qty, price: price != null ? price : ctx.close, symbol: ctx.symbol, allowScaling: true });
        };
        ctx.go.protect = function goProtect(opts) {
            const o = opts || {};
            return { intent: "PROTECT", sl: o.sl, tp: o.tp, trailPct: o.trailPct, symbol: ctx.symbol };
        };
    }

    _createFlatHandler(ctx) {
        const s = this.strategy;
        return function flat(qty, price) {
            const params = { symbol: ctx.symbol };
            if (qty != null) params.quantity = qty;
            if (price != null) params.price = price;
            return s.close(params);
        };
    }

    _updatePosition(symbol) {
        // Broker snapshot is authoritative. StrategyPositionManager is only a
        // local signal-side helper and may contain pending or rejected intents.
        const snapshot = this.strategy._posSnapshot;
        const pos = snapshot && snapshot.positions && snapshot.positions[symbol]
            ? snapshot.positions[symbol]
            : null;
        const p = this._ctx.position;
        p.side = (pos && pos.side) || "FLAT";
        p.entryPrice = Number(pos && (pos.avgEntryPrice ?? pos.entryPrice)) || 0;
        p.size = Number(pos && (pos.quantity ?? pos.size)) || 0;
        p.unrealizedPnL = Number(pos && (pos.unrealizedPnL ?? pos.unrealizedPnl)) || 0;
    }

    _updateEngine() {
        const e = this._ctx.engine;
        e.mode = (this.strategy.env && this.strategy.env.mode) || e.mode;
        e.barsReceived = this.strategy.currentBar ? 1 : 0;
        e.connected = true;
    }

    updateForPacket(packet, isBar, indicatorFrame = null) {
        this.ensureInitialized();
        const s = this.strategy;
        const symbol = packet.symbol || (s.symbols && s.symbols[0]) || "";
        this._ctx.symbol = symbol;
        this._ctx.price = packet.price;
        this._ctx.close = packet.close;
        this._ctx.time = packet.time;
        this._ctx.isBar = isBar;
        this._ctx.barTime = isBar ? packet.time : (s.currentBar && s.currentBar.time) || 0;
        this._symbol = symbol;
        this._close = packet.close;
        this._price = packet.price;
        this._updatePosition(symbol);
        this._updateEngine();
        if (this.indicatorManager && indicatorFrame instanceof Frame) this.indicatorManager.updateIndicators(indicatorFrame);
        return this._ctx;
    }

    buildPlotContext(packet, isBar) {
        this.ensureInitialized();

        // Plot-context construction is read-only with respect to indicator state.
        // The owning data pipeline advances each completed candle exactly once
        // before invoking the historical or live plotting hook.
        const s = this.strategy;
        const symbol = packet.symbol || (s.symbols && s.symbols[0]) || "";
        const ctx = {
            symbol,
            price: Number(packet.price ?? packet.close ?? 0),
            close: Number(packet.close ?? packet.price ?? 0),
            time: Number(packet.time ?? 0),
            isBar: Boolean(isBar),
            barTime: isBar ? Number(packet.time ?? 0) : (s.currentBar && s.currentBar.time) || 0,
            params: snapshotPlotValue(s.params) || Object.freeze({}),
            indicators: this._buildPlotIndicatorsObj(),
            ta: ta,
            util: util,
            plot: null
        };

        ctx.hasBars = (count = 1, requestedSymbol = ctx.symbol) => {
            const sym = requestedSymbol || ctx.symbol;
            if (s.dataManager && typeof s.dataManager.isWarmedUp === "function") return s.dataManager.isWarmedUp(sym, count);
            return false;
        };
        ctx.requireBars = (count = 1, indicatorName = null, requestedSymbol = ctx.symbol) => {
            const sym = requestedSymbol || ctx.symbol;
            if (!ctx.hasBars(count, sym)) return false;
            if (!indicatorName) return true;
            const ind = ctx.indicators && ctx.indicators[indicatorName];
            return Boolean(ind && ind.ready === true);
        };
        ctx.plot = (name, value, options = null) => {
            if (s.plotBuffer && typeof s.plotBuffer.plot === "function") {
                s.plotBuffer.plot(name, value, ctx.time, options);
            }
        };
        return Object.freeze(ctx);
    }

    buildContext(packet, isBar, indicatorFrame = null) {
        this.ensureInitialized();
        this.updateForPacket(packet, isBar, indicatorFrame);
        return this._ctx;
    }

    get ctx() {
        return this._ctx;
    }
}

module.exports = { ContextBuilder };