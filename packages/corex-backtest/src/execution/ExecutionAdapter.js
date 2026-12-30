"use strict";

/**
 * Authoritative backtesting execution adapter.
 *
 * Owns position state, signal/config SL/TP protections, trailing stops, entry
 * and exit handling, partial-exit quantity preservation, and the equity/trade
 * snapshots consumed by the simulation runner.
 *
 * The engine supplies a BacktestDriver-compatible driver through the broker
 * port. The adapter never creates a driver, never reads credentials and never
 * touches persistence: fills and cash accounting stay in the driver, while the
 * backtesting-domain orchestration above the driver lives here.
 */

class ExecutionAdapter {
    constructor(driver, config = {}) {
        if (!driver || typeof driver.execute !== "function" || typeof driver.onBar !== "function") {
            throw new TypeError("BacktestDriver-compatible instance is required");
        }
        this.driver = driver;
        this.symbol = String(config.symbol || driver.symbol || "").trim();
        if (!this.symbol) throw new TypeError("Backtest symbol is required");
        this.stopLossPct = Number(config.stopLossPct || 0);
        this.takeProfitPct = Number(config.takeProfitPct || 0);
        // Opt-in contract: a partial EXIT reduces the open quantity. The
        // default preserves the documented legacy SIM-08 behavior.
        this.preservePartialExits = config.preservePartialExits === true;
        this.onFill = typeof config.onFill === "function" ? config.onFill : null;
        this.position = null;
        this.lastBar = null;
        // Realised PnL is a monotonic sum over closed trades. Rescanning the
        // driver ledger on every bar is O(trades) per bar (O(n^2) over a long
        // run), so it is cached and extended incrementally when an exit closes
        // quantity. Values are identical to a full rescan.
        this._realizedCache = 0;
        this._realizedDirty = true;
        this._realizedSource = null;
        this._ledgerCursor = 0;
    }

    async onBar(bar) {
        this.lastBar = bar;
        await this.driver.onBar(bar);

        if (!this.position) return;
        const exitPrice = this._checkProtections(this.position, bar);
        if (exitPrice === null) return;

        const closingPosition = this.position;
        const exitFill = this.driver.execute(
            { intent: "EXIT", symbol: this.symbol, quantity: closingPosition.quantity },
            { ...bar, close: exitPrice }
        );
        this._realizedDirty = true;
        this.position = null;
        if (this.onFill && exitFill) {
            await this._notifyFill(exitFill, {
                kind: "EXIT",
                side: String(closingPosition.side).toLowerCase() === "long" ? "SELL" : "BUY",
                bar
            });
        }
    }

    async _notifyFill(result, { kind, side, bar } = {}) {
        if (!this.onFill || !result) return result;
        const quantity = result.filled ?? result.quantity;
        const price = result.avgFillPrice ?? result.entryPrice ?? result.price ?? result.exitPrice;
        if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0 ||
            !Number.isFinite(Number(price)) || Number(price) <= 0) {
            throw new Error("BACKTEST_FILL_EVENT_INVALID");
        }
        await this.onFill({
            kind,
            symbol: result.symbol || this.symbol,
            side,
            quantity: String(quantity),
            price: String(price),
            commission: String(result.commission ?? result.commissionPaid ?? 0),
            timestamp: result.timestamp ?? result.entryTime ?? result.exitTime ?? bar?.time ?? null,
            orderId: result.orderId || null
        });
        return result;
    }

    async _executeWithAccounting(intent, bar) {
        const kind = String(intent.intent || "").toUpperCase();
        if (kind === "ENTER") return this._enterWithAccounting(intent, bar);
        if (kind === "EXIT") return this._exitWithAccounting(intent, bar);
        return null;
    }

    execute(intent, bar) {
        if (!intent || typeof intent !== "object") return null;
        if (this.onFill) return this._executeWithAccounting(intent, bar);
        const kind = String(intent.intent || "").toUpperCase();
        if (kind === "ENTER") return this._enter(intent, bar);
        if (kind === "EXIT") return this._exit(intent, bar);
        return null;
    }

    _enter(intent, bar) {
        if (this.position) {
            // A deferred same-bar flip described by the strategy is only
            // consumed while flat, matching the historical `!position` test.
            // An explicit strategy ENTER remains allowed to reverse the side.
            if (intent.flatOnly) return null;
            if (this.position.side === intent.side) return null;
            const closed = this.driver.execute(
                { intent: "EXIT", symbol: this.symbol, quantity: this.position.quantity },
                bar
            );
            if (closed) this._realizedDirty = true;
            this.position = null;
        }

        const entry = this.driver.execute({ ...intent, symbol: this.symbol }, bar);
        if (!entry) return null;
        this.position = {
            ...entry,
            side: String(intent.side || entry.side || "long").toLowerCase(),
            sl: intent.sl ?? entry.sl ?? 0,
            tp: intent.tp ?? entry.tp ?? 0,
            trailPct: Number(intent.raw?.trailPct ?? intent.trailPct ?? 0),
            hwm: entry.entryPrice,
            lwm: entry.entryPrice
        };
        return entry;
    }

    async _enterWithAccounting(intent, bar) {
        if (this.position) {
            if (intent.flatOnly || this.position.side === intent.side) return null;
            const closingPosition = this.position;
            const closed = this.driver.execute(
                { intent: "EXIT", symbol: this.symbol, quantity: closingPosition.quantity },
                bar
            );
            if (closed) {
                this._realizedDirty = true;
                await this._notifyFill(closed, {
                    kind: "EXIT",
                    side: String(closingPosition.side).toLowerCase() === "long" ? "SELL" : "BUY",
                    bar
                });
            }
            this.position = null;
        }

        const entry = this.driver.execute({ ...intent, symbol: this.symbol }, bar);
        if (!entry) return null;
        this.position = {
            ...entry,
            side: String(intent.side || entry.side || "long").toLowerCase(),
            sl: intent.sl ?? entry.sl ?? 0,
            tp: intent.tp ?? entry.tp ?? 0,
            trailPct: Number(intent.raw?.trailPct ?? intent.trailPct ?? 0),
            hwm: entry.entryPrice,
            lwm: entry.entryPrice
        };
        await this._notifyFill(entry, {
            kind: "ENTRY",
            side: String(intent.side || entry.side || "long").toLowerCase() === "long" ? "BUY" : "SELL",
            bar
        });
        return entry;
    }

    async _exitWithAccounting(intent, bar) {
        if (!this.position) return null;
        const closingPosition = this.position;
        const result = this.driver.execute({ ...intent, symbol: this.symbol }, bar);
        if (result) {
            this._realizedDirty = true;
            await this._notifyFill(result, {
                kind: "EXIT",
                side: String(closingPosition.side).toLowerCase() === "long" ? "SELL" : "BUY",
                bar
            });
        }
        if (this.preservePartialExits) {
            const remaining = Number(this.driver.positions?.get(this.symbol)?.quantity || 0);
            this.position = remaining > 0 ? { ...this.position, quantity: remaining } : null;
        } else {
            this.position = null;
        }
        return result;
    }

    _exit(intent, bar) {
        if (!this.position) return null;
        const result = this.driver.execute({ ...intent, symbol: this.symbol }, bar);
        if (result) this._realizedDirty = true;
        if (this.preservePartialExits) {
            const remaining = Number(this.driver.positions?.get(this.symbol)?.quantity || 0);
            this.position = remaining > 0 ? { ...this.position, quantity: remaining } : null;
        } else {
            // Documented legacy behavior: a partial quantity closes the whole
            // position because the driver deletes it unconditionally.
            this.position = null;
        }
        return result;
    }

    _checkProtections(position, bar) {
        const side = String(position.side || "").toLowerCase();
        const entry = Number(position.entryPrice);

        if (position.trailPct > 0) {
            if (side === "long") position.hwm = Math.max(Number(position.hwm ?? entry), bar.high);
            else position.lwm = Math.min(Number(position.lwm ?? entry), bar.low);
        }

        const sigSl = Number(position.sl ?? 0);
        if (sigSl > 0 && ((side === "long" && bar.low <= sigSl) || (side === "short" && bar.high >= sigSl))) {
            return sigSl;
        }

        const sigTp = Number(position.tp ?? 0);
        if (sigTp > 0 && ((side === "long" && bar.high >= sigTp) || (side === "short" && bar.low <= sigTp))) {
            return sigTp;
        }

        if (this.stopLossPct > 0 && sigSl === 0) {
            const stop = side === "long"
                ? entry * (1 - this.stopLossPct / 100)
                : entry * (1 + this.stopLossPct / 100);
            if ((side === "long" && bar.low <= stop) || (side === "short" && bar.high >= stop)) return stop;
        }

        if (this.takeProfitPct > 0 && sigTp === 0) {
            const target = side === "long"
                ? entry * (1 + this.takeProfitPct / 100)
                : entry * (1 - this.takeProfitPct / 100);
            if ((side === "long" && bar.high >= target) || (side === "short" && bar.low <= target)) return target;
        }

        if (position.trailPct > 0) {
            if (side === "long") {
                const stop = Number(position.hwm) * (1 - position.trailPct / 100);
                if (bar.low <= stop) return stop;
            } else {
                const stop = Number(position.lwm) * (1 + position.trailPct / 100);
                if (bar.high >= stop) return stop;
            }
        }
        return null;
    }

    getPositionSnapshot() {
        return typeof this.driver.getPositionSnapshot === "function"
            ? this.driver.getPositionSnapshot(this.symbol)
            : { positions: {}, openCount: 0, totalUnrealized: 0 };
    }

    async getEquity() {
        if (this._realizedDirty) {
            this._realizedDirty = false;
            // Prefer the driver's raw closed-trade ledger so a close only adds
            // its own realised delta (O(1) amortised). Fall back to the public
            // performance snapshot for any driver that does not expose one.
            const ledger = this.driver._metrics && Array.isArray(this.driver._metrics._trades)
                ? this.driver._metrics._trades
                : null;
            if (ledger) {
                if (this._realizedSource !== "ledger" || ledger.length < this._ledgerCursor) {
                    this._realizedCache = 0;
                    this._ledgerCursor = 0;
                }
                let realized = this._realizedCache;
                for (let i = this._ledgerCursor; i < ledger.length; i += 1) {
                    realized += Number(ledger[i].profit || 0);
                }
                this._realizedCache = realized;
                this._ledgerCursor = ledger.length;
                this._realizedSource = "ledger";
            } else {
                const metrics = this.driver.getPerformanceMetrics?.() || {};
                const closed = Array.isArray(metrics.trades) ? metrics.trades : [];
                let realized = 0;
                for (const trade of closed) realized += Number(trade.profit || 0);
                this._realizedCache = realized;
                this._realizedSource = "snapshot";
                this._ledgerCursor = 0;
            }
        }
        const realized = this._realizedCache;
        const open = this.driver.positions?.get(this.symbol);
        if (!open) return Number(this.driver.initialCash || 0) + realized;

        const lastPrice = Number(this.lastBar?.close || this.lastBar?.price || this.driver._lastPrice || 0);
        const grossOpen = open.side === "long"
            ? (lastPrice - Number(open.entryPrice)) * Number(open.quantity)
            : (Number(open.entryPrice) - lastPrice) * Number(open.quantity);
        return Number(this.driver.initialCash || 0) + realized + grossOpen - Number(open.commissionPaid || 0);
    }

    async getTrades() {
        const metrics = this.driver.getPerformanceMetrics?.() || {};
        return (Array.isArray(metrics.trades) ? metrics.trades : []).map((trade, index) => {
            const direction = String(trade.direction || "long").toLowerCase();
            const profit = Number(trade.profit || 0);
            return {
                id: `${this.symbol}:${trade.entryTime || 0}:${trade.exitTime || 0}:${index}`,
                symbol: trade.symbol || this.symbol,
                side: direction,
                // Keep the driver's legacy report fields alongside the package
                // aliases so one trade list feeds both consumers.
                direction,
                quantity: Number(trade.quantity || 0),
                entryPrice: Number(trade.entryPrice || 0),
                exitPrice: Number(trade.exitPrice || 0),
                entryTime: trade.entryTime,
                exitTime: trade.exitTime,
                profit,
                profitPct: Number(trade.profitPct || 0),
                netProfit: profit,
                commission: Number(trade.commissionPaid || 0)
            };
        });
    }

    async destroy() {
        if (typeof this.driver.destroy === "function") await this.driver.destroy();
    }
}

module.exports = { ExecutionAdapter };