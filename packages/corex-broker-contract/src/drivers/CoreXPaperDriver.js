"use strict";

const crypto = require("crypto");
const Decimal = require("decimal.js");
const BaseBroker = require("../base/BaseBroker");
const UnsupportedOperationError = require("../base/UnsupportedOperationError");
const SharedFillSim = require("../utils/SharedFillSim");
const SymbolNormalizer = require("../utils/SymbolNormalizer");
const { resolveInstrument } = require("../utils/Instruments");
const { bus, EVENTS } = require("@events/bus");

class CoreXPaperDriver extends BaseBroker {
    constructor(config = {}) {
        super(config);

        this.supports_trading = true;
        this.supports_streaming_data = true;

        // This is account configuration, not a mutable balance. All current
        // financial state is read from the CoreX Accounting projection.
        this.initialCash = String(config.initialCash ?? config.initialBalance ?? "0");
        this.accountingStateProvider = config.accountingStateProvider || null;
        this._accountingSnapshot = null;
        this._lastPrice = 0;
        this._pendingOrders = [];
        this._protectionOrders = new Map();
        this._marginCallWarned = false;
        this._drawdownLimitWarned = false;
        this._metricsPublishIntervalMs = Number.isFinite(config.metricsPublishIntervalMs)
            ? Math.max(0, config.metricsPublishIntervalMs)
            : 250;
        this._lastMetricsPublishedAt = 0;

        this._fillSim = new SharedFillSim({
            commissionPct: config.commissionPct || config.brokerConfig?.commissionPct || 0,
            slippageBps: config.slippageBps || config.brokerConfig?.slippageBps || 0,
            spread: config.spread || config.brokerConfig?.spread || 0,
            fillPolicy: config.fillPolicy || config.brokerConfig?.fillPolicy || "instant",
            useATR: config.brokerConfig?.useATR || false
        });

        this.dataSource = config.dataSource || config.brokerConfig?.dataSource || null;
        this.onExecutionFill = typeof config.onExecutionFill === "function" ? config.onExecutionFill : null;
    }

    _emitOrderRejected({ symbol, side, quantity, reason, orderId } = {}) {
        try {
            bus.emit(EVENTS.ORDER.REJECTED, {
                orderId: orderId || `reject_${Date.now()}`,
                runtimeId: this.runtimeId,
                accountId: this.accountId,
                userId: this.userId,
                environment: String(this.mode || "PAPER").toUpperCase(),
                symbol: symbol || this.symbol,
                side: String(side || "").toUpperCase(),
                quantity: Number(quantity) || 0,
                status: "REJECTED",
                reason: String(reason || "ORDER_REJECTED").slice(0, 120),
                timestamp: Date.now(),
            }, { userId: this.userId, accountId: this.accountId, runtimeId: this.runtimeId, ts: Date.now() });
        } catch (_) {
            // Notifications must never interrupt broker execution.
        }
    }

    _resolveAccountingInstrument() {
        const configured = this.config?.accountingInstrument || this.config?.instrument || null;
        if (configured?.instrumentId) return configured;

        const known = resolveInstrument(this.symbol);
        if (known.assetClass === "fx" && known.base && known.quote) {
            return {
                instrumentId: "fx:" + known.canonical,
                symbol: known.canonical,
                assetClass: "FX",
                baseCurrency: known.base,
                quoteCurrency: known.quote,
                settlementCurrency: known.quote,
                quantityPrecision: 8,
                pricePrecision: 8,
                contractSize: "1",
            };
        }
        if (known.assetClass === "crypto" && known.base && known.quote) {
            return {
                instrumentId: "crypto:" + known.canonical,
                symbol: known.canonical,
                assetClass: "CRYPTO",
                settlementCurrency: known.quote,
                quantityPrecision: 8,
                pricePrecision: 8,
            };
        }
        return null;
    }

    _assertAccountingReady() {
        if (!this.accountingStateProvider
            || typeof this.accountingStateProvider.getAccountSnapshot !== "function"
            || typeof this.accountingStateProvider.evaluateOrderMargin !== "function"
            || typeof this.accountingStateProvider.updatePriceObservation !== "function") {
            throw new Error("ACCOUNTING_STATE_PROVIDER_REQUIRED");
        }
        if (!this.onExecutionFill) throw new Error("ACCOUNTING_EXECUTION_HANDLER_REQUIRED");
        if (!this.userId || !this.accountId) throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
    }

    async _refreshAccountingSnapshot({ price, time, source } = {}) {
        this._assertAccountingReady();
        const instrument = this._resolveAccountingInstrument();
        if (price !== undefined && price !== null && Number(price) > 0 && instrument?.instrumentId) {
            const currency = instrument.quoteCurrency || instrument.settlementCurrency;
            if (!currency) throw new Error("ACCOUNTING_INSTRUMENT_SETTLEMENT_CURRENCY_REQUIRED");
            this._accountingSnapshot = await this.accountingStateProvider.updatePriceObservation({
                userId: this.userId,
                tradingAccountId: this.accountId,
                mode: "PAPER",
                instrumentId: instrument.instrumentId,
                price: String(price),
                currency,
                observedAt: this._toIsoTime(time),
                source: String(source || this.config?.marketDataSource || "COREX_MARKET_DATA"),
                leverage: String(this.config?.leverage || "1"),
            });
        } else {
            this._accountingSnapshot = await this.accountingStateProvider.getAccountSnapshot({
                userId: this.userId,
                tradingAccountId: this.accountId,
                mode: "PAPER",
                leverage: String(this.config?.leverage || "1"),
            });
        }
        return this._accountingSnapshot;
    }

    _toIsoTime(value) {
        if (value instanceof Date) return value.toISOString();
        if (typeof value === "number" && Number.isFinite(value)) {
            return new Date(value < 1e12 ? value * 1000 : value).toISOString();
        }
        if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
            return new Date(value).toISOString();
        }
        return new Date().toISOString();
    }

    async _publishAccountingFill({ orderId, executionId, symbol, side, quantity, price, commission, timestamp }) {
        this._assertAccountingReady();
        const instrument = this._resolveAccountingInstrument();
        const commissionCurrency = this.config?.commissionCurrency
            || instrument?.settlementCurrency
            || instrument?.quoteCurrency
            || null;
        return this.onExecutionFill({
            userId: this.userId,
            accountId: this.accountId,
            tradingAccountId: this.accountId,
            runtimeId: this.runtimeId,
            mode: "PAPER",
            environment: "PAPER",
            sourceSystem: "PAPER",
            orderId,
            executionId,
            symbol,
            side: side === "long" ? "BUY" : "SELL",
            quantity: String(quantity),
            price: String(price),
            commission: String(commission || 0),
            commissionCurrency,
            accountCurrency: this.config?.baseCurrency || "USD",
            reportingCurrency: this.config?.reportingCurrency || this.config?.baseCurrency || "USD",
            initialCash: String(this.initialCash),
            instrument,
            timestamp: timestamp || Date.now(),
        });
    }

    async _recordFill({ orderId, executionId, symbol, side, quantity, price, commission, timestamp }) {
        const accounting = await this._publishAccountingFill({
            orderId, executionId, symbol, side, quantity, price, commission, timestamp
        });
        if (!accounting || accounting.status !== "POSTED") {
            return {
                status: "PENDING",
                reason: "ACCOUNTING_POST_PENDING",
                orderId,
                executionId,
                accountingInboxId: accounting?.inboxId || null,
            };
        }

        await this._refreshAccountingSnapshot();
        this._emitPortfolioUpdate();
        bus.emit(EVENTS.ORDER.FILLED, {
            orderId,
            executionId,
            runtimeId: this.runtimeId,
            accountId: this.accountId,
            userId: this.userId,
            environment: "PAPER",
            symbol,
            side: side === "long" ? "BUY" : "SELL",
            quantity: Number(quantity),
            price: Number(price),
            commission: Number(commission || 0),
            orderType: "MARKET",
            status: "FILLED",
            accountingJournalId: accounting.journalId || null,
            timestamp: timestamp || Date.now(),
        }, { userId: this.userId, accountId: this.accountId, runtimeId: this.runtimeId, ts: Date.now() });
        return { status: "FILLED", accountingJournalId: accounting.journalId || null };
    }

    async submit(payload) {
        if (!this._ready) {
            this._emitOrderRejected({ symbol: payload?.Symbol, side: payload?.Side, quantity: payload?.Volume, reason: "BROKER_NOT_READY" });
            return { status: "REJECTED", reason: "Broker not ready" };
        }

        const { symbol: canonical } = SymbolNormalizer.normalize(payload.Symbol);
        const side = String(payload.Side || "BUY").toUpperCase();
        const quantity = Number(payload.Volume || 0);
        const orderType = String(payload.OrderType || "MARKET").toUpperCase();

        if (!Number.isFinite(quantity) || quantity <= 0) {
            const orderId = `reject_${Date.now()}`;
            this._emitOrderRejected({ symbol: canonical, side, quantity, reason: "INVALID_QUANTITY", orderId });
            return { status: "REJECTED", reason: "Invalid quantity", orderId };
        }

        const orderId = payload.OrderId || payload.orderId || ("paper_" + crypto.randomUUID());
        const intent = {
            orderId,
            symbol: canonical,
            side: side === "SELL" ? "short" : "long",
            quantity,
            orderType,
            sl: payload.StopLoss,
            tp: payload.TakeProfit,
            price: payload.Price,
            stopPrice: payload.StopPrice,
        };

        if (String(this.config?.fillPolicy || "instant").toLowerCase() === "next_bar") {
            this._pendingOrders.push({ intent, queuedAt: Date.now() });
            return {
                status: "PENDING",
                reason: "Queued for next bar (fillPolicy=next_bar)",
                orderId,
                avgFillPrice: 0,
                filled: 0,
                remaining: quantity,
                commission: 0,
                timestamp: Date.now(),
                side,
                symbol: canonical,
                raw: { queued: true },
            };
        }

        if (this._lastPrice <= 0) {
            this._emitOrderRejected({ symbol: canonical, side, quantity, reason: "NO_MARKET_PRICE", orderId });
            return {
                status: "REJECTED",
                reason: "No market data available (price is zero)",
                orderId,
                avgFillPrice: 0,
                filled: 0,
                remaining: quantity,
                commission: 0,
                timestamp: Date.now(),
                side,
                symbol: canonical,
                raw: {},
            };
        }

        const margin = await this._checkEntryMargin(quantity, this._lastPrice, side, canonical);
        if (!margin?.allowed) {
            const reason = margin?.reason || "ACCOUNTING_MARGIN_UNAVAILABLE";
            this._emitOrderRejected({ symbol: canonical, side, quantity, reason, orderId });
            return { status: "REJECTED", reason, orderId, symbol: canonical, side };
        }

        const result = this._fillSim.execute(intent, {
            close: this._lastPrice,
            open: this._lastPrice,
            time: Date.now(),
        });
        if (!result || result.status === "REJECTED") {
            const reason = result?.reason || "FILL_SIMULATION_REJECTED";
            this._emitOrderRejected({ symbol: canonical, side, quantity, reason, orderId: result?.orderId || orderId });
            return result || { status: "REJECTED", reason, orderId };
        }

        const executionId = result.executionId || orderId + ":fill:1";
        const fillSide = result.side === "short" ? "short" : "long";
        const recorded = await this._recordFill({
            orderId,
            executionId,
            symbol: canonical,
            side: fillSide,
            quantity: result.filled,
            price: result.avgFillPrice,
            commission: result.commission,
            timestamp: result.timestamp,
        });
        if (recorded.status !== "FILLED") return { ...recorded, symbol: canonical, side, filled: 0, remaining: quantity };

        this._setProtection(canonical, payload.StopLoss, payload.TakeProfit, payload.TrailPct);
        this._emitMetricsTick();
        return { ...result, orderId, executionId, symbol: canonical, side, accountingJournalId: recorded.accountingJournalId };
    }

    _setProtection(symbol, stopLoss, takeProfit, trailPct) {
        const sl = Number(stopLoss || 0);
        const tp = Number(takeProfit || 0);
        const trail = Number(trailPct || 0);
        if (sl > 0 || tp > 0 || trail > 0) {
            this._protectionOrders.set(symbol, {
                stopLoss: sl,
                takeProfit: tp,
                trailPct: trail,
                highWatermark: this._lastPrice,
                lowWatermark: this._lastPrice,
            });
        } else {
            this._protectionOrders.delete(symbol);
        }
    }

    async modify(orderId, changes) {
        throw new UnsupportedOperationError("CoreXPaperDriver does not support order modification");
    }

    async cancel(orderId) {
        const index = this._pendingOrders.findIndex((item) => item.intent?.orderId === orderId);
        if (index >= 0) {
            const [cancelled] = this._pendingOrders.splice(index, 1);
            return {
                status: "CANCELED",
                orderId,
                filled: 0,
                remaining: cancelled.intent?.quantity || 0,
                timestamp: Date.now(),
            };
        }
        throw new UnsupportedOperationError("CoreXPaperDriver can only cancel pending orders");
    }

    async query_status(orderId) {
        throw new UnsupportedOperationError("CoreXPaperDriver does not support order status queries");
    }

    async initialize(config = {}) {
        this.mode = String(config.mode || this.mode || "PAPER").toUpperCase();
        this.runtimeId = config.runtimeId || this.runtimeId;
        this.initialCash = String(config.initialCash ?? this.initialCash ?? "0");
        this._assertAccountingReady();

        const instrument = this._resolveAccountingInstrument();
        this._accountingSnapshot = await this.accountingStateProvider.ensurePaperAccount({
            userId: this.userId,
            tradingAccountId: this.accountId,
            initialCash: String(this.initialCash),
            accountCurrency: this.config?.baseCurrency || "USD",
            reportingCurrency: this.config?.reportingCurrency || this.config?.baseCurrency || "USD",
            instrument,
            symbol: this.symbol,
            leverage: String(this.config?.leverage || "1"),
        });
        if (!this._accountingSnapshot) throw new Error("ACCOUNTING_PAPER_BOOK_UNAVAILABLE");

        this._ready = true;
        await this._initDataSource();
        return this._accountingSnapshot;
    }

    async _initDataSource() {
        if (!this.dataSource) return;
        const ds = this.dataSource;
        const dsType = String(ds.type || "").toLowerCase();
        if (dsType === "file") {
            try {
                const { FileDataProvider } = require("@data/providers/FileDataProvider");
                this._fileProvider = new FileDataProvider(ds);
                await this._fileProvider.connect();
                await this._fileProvider.startReplay({ symbol: this.symbol });
            } catch (err) {
                const logger = require("@utils/logger");
                logger.error(`[CoreXPaperDriver] File data source failed for ${this.symbol}: ${err.message}`);
            }
        }
    }

    async destroy() {
        this._ready = false;
        this._pendingOrders = [];
        this._protectionOrders.clear();
        if (this._fileProvider && typeof this._fileProvider.cleanup === "function") {
            try { await this._fileProvider.cleanup(); } catch { /* best effort */ }
        }
        this._fileProvider = null;
    }

    getPosition(symbol) {
        const { symbol: canonical } = SymbolNormalizer.normalize(symbol || this.symbol);
        const position = this._accountingSnapshot?.positions?.[canonical];
        if (!position) return null;
        return {
            ...position,
            unrealizedPnL: position.unrealizedPnl,
        };
    }

    getAccount() {
        const snapshot = this._accountingSnapshot;
        return {
            balance: snapshot?.balance ?? null,
            equity: snapshot?.equity ?? null,
            currency: snapshot?.currency || this.config?.baseCurrency || "USD",
            usedMargin: snapshot?.usedMargin ?? null,
            availableMargin: snapshot?.availableMargin ?? null,
            valuationStatus: snapshot?.valuationStatus || "UNAVAILABLE",
        };
    }

    getEquity() {
        return this._accountingSnapshot?.equity ?? null;
    }

    getPositionSnapshot(symbol) {
        const allPositions = this._accountingSnapshot?.positions || {};
        let positions = allPositions;
        if (symbol) {
            const { symbol: canonical } = SymbolNormalizer.normalize(symbol);
            positions = allPositions[canonical] ? { [canonical]: allPositions[canonical] } : {};
        }
        const totalUnrealized = this._accountingSnapshot?.totalUnrealized ?? null;
        const selectedPosition = symbol ? positions[Object.keys(positions)[0]] : null;
        return Object.freeze({
            side: selectedPosition?.side || "FLAT",
            position: selectedPosition || null,
            positions,
            openCount: Object.keys(positions).length,
            totalUnrealized,
            valuationStatus: this._accountingSnapshot?.valuationStatus || "UNAVAILABLE",
        });
    }

    getMarginStatus() {
        const snapshot = this._accountingSnapshot;
        const leverage = Number(this.config?.leverage) > 0 ? Number(this.config.leverage) : 1;
        const usedMargin = snapshot?.usedMargin == null ? null : snapshot.usedMargin;
        const equity = snapshot?.equity == null ? null : snapshot.equity;
        const marginLevel = snapshot?.marginLevel == null ? null : snapshot.marginLevel;
        return { leverage, usedMargin, equity, marginLevel };
    }

    async _checkMarginGuardrails() {
        const stopOutRaw = this.config?.stopOut;
        const marginCallRaw = this.config?.marginCall;
        const hasStopOut = stopOutRaw !== undefined && stopOutRaw !== null && stopOutRaw !== "";
        const hasMarginCall = marginCallRaw !== undefined && marginCallRaw !== null && marginCallRaw !== "";
        if (!hasStopOut && !hasMarginCall) return false;

        const snapshot = this._accountingSnapshot;
        if (snapshot?.equity == null || snapshot?.usedMargin == null || snapshot?.marginLevel == null) {
            return false;
        }

        const usedMargin = new Decimal(snapshot.usedMargin);
        if (!usedMargin.isFinite() || usedMargin.lte(0)) return false;
        const marginLevel = new Decimal(snapshot.marginLevel);
        if (!marginLevel.isFinite()) return false;

        const stopOutPct = hasStopOut ? new Decimal(String(stopOutRaw)) : null;
        const marginCallPct = hasMarginCall ? new Decimal(String(marginCallRaw)) : null;
        if ((stopOutPct && !stopOutPct.isFinite()) || (marginCallPct && !marginCallPct.isFinite())) {
            return false;
        }

        if (stopOutPct && marginLevel.lte(stopOutPct)) {
            bus.emit(EVENTS.SYSTEM.LOG,
                { level: "error", module: "BROKER_RISK", message: `Stop-out triggered at ${marginLevel.toFixed(1)}% margin level — closing all positions`, category: "execution" },
                { ts: Date.now(), category: "execution", userId: this.userId });
            await this._forceCloseAll();
            this._marginCallWarned = false;
            return true;
        }

        if (marginCallPct && marginLevel.lte(marginCallPct)) {
            if (!this._marginCallWarned) {
                this._marginCallWarned = true;
                bus.emit(EVENTS.SYSTEM.LOG,
                    { level: "warn", module: "BROKER_RISK", message: `Margin call: margin level at ${marginLevel.toFixed(1)}%`, category: "execution" },
                    { ts: Date.now(), category: "execution", userId: this.userId });
            }
        } else {
            this._marginCallWarned = false;
        }
        return false;
    }

    async _checkEntryMargin(quantity, price, side, symbol = this.symbol) {
        let snapshot;
        try {
            snapshot = await this._refreshAccountingSnapshot();
        } catch {
            return { allowed: false, reason: "ACCOUNT_SNAPSHOT_UNAVAILABLE" };
        }
        if (!snapshot) return { allowed: false, reason: "ACCOUNT_SNAPSHOT_UNAVAILABLE" };

        const maxDrawdownRaw = this.config?.maxDrawdownPct;
        if (maxDrawdownRaw !== undefined && maxDrawdownRaw !== null) {
            const maxDrawdown = new Decimal(String(maxDrawdownRaw));
            const initialAllocation = new Decimal(String(this.initialCash));
            const equity = snapshot.equity == null ? null : new Decimal(String(snapshot.equity));
            if (!maxDrawdown.isFinite() || maxDrawdown.lte(0) || maxDrawdown.gt(100)
                || !initialAllocation.isFinite() || initialAllocation.lte(0)) {
                return { allowed: false, reason: "ACCOUNT_RISK_SETTINGS_INVALID" };
            }
            if (equity?.isFinite()) {
                const drawdownPct = initialAllocation.minus(equity).div(initialAllocation).times(100);
                if (drawdownPct.gte(maxDrawdown)) {
                    if (!this._drawdownLimitWarned) {
                        this._drawdownLimitWarned = true;
                        bus.emit(EVENTS.SYSTEM.LOG,
                            {
                                level: "warn",
                                module: "BROKER_RISK",
                                message: "Maximum drawdown limit reached (" + drawdownPct.toFixed(2) + "% / " + maxDrawdown.toFixed(2) + "%); new entries blocked",
                                category: "execution",
                            },
                            { ts: Date.now(), category: "execution", userId: this.userId, accountId: this.accountId, runtimeId: this.runtimeId });
                    }
                    return {
                        allowed: false,
                        reason: "MAX_DRAWDOWN_LIMIT",
                        drawdownPct: drawdownPct.toFixed(),
                        maxDrawdownPct: maxDrawdown.toFixed(),
                    };
                }
            }
            this._drawdownLimitWarned = false;
        }

        const instrument = this._resolveAccountingInstrument();
        if (!instrument) return { allowed: false, reason: "ACCOUNTING_INSTRUMENT_METADATA_REQUIRED" };
        const quoteCurrency = instrument.quoteCurrency || instrument.settlementCurrency;
        if (!quoteCurrency) return { allowed: false, reason: "ACCOUNTING_INSTRUMENT_SETTLEMENT_CURRENCY_REQUIRED" };
        return this.accountingStateProvider.evaluateOrderMargin({
            userId: this.userId,
            tradingAccountId: this.accountId,
            mode: "PAPER",
            quantity: String(quantity),
            price: String(price),
            quoteCurrency,
            symbol: SymbolNormalizer.normalize(symbol || this.symbol).symbol,
            side: String(side || "BUY").toUpperCase() === "SELL" || String(side).toLowerCase() === "short" ? "SELL" : "BUY",
            leverage: String(this.config?.leverage || "1"),
        });
    }

    _emitMetricsTick(trade = null) {
        if (!this.runtimeId || !this.userId) return;
        const timestamp = Date.now();
        const snapshot = this._accountingSnapshot || {};
        bus.emit(EVENTS.STRATEGY.METRICS_TICK, {
            runtimeId: this.runtimeId,
            userId: this.userId,
            accountId: this.accountId,
            timestamp,
            equity: snapshot.equity,
            unrealizedPnl: snapshot.totalUnrealized,
            valuationStatus: snapshot.valuationStatus,
            ...(trade ? { trade } : {}),
        }, { userId: this.userId, accountId: this.accountId, runtimeId: this.runtimeId, ts: timestamp });
        this._lastMetricsPublishedAt = timestamp;
    }

    _updateMetrics({ trade = null, force = false } = {}) {
        const now = Date.now();
        if (force || !this._lastMetricsPublishedAt || now - this._lastMetricsPublishedAt >= this._metricsPublishIntervalMs) {
            this._emitMetricsTick(trade);
        }
    }

    getPerformanceMetrics() {
        const snapshot = this._accountingSnapshot || {};
        return {
            finalEquity: snapshot.equity,
            balance: snapshot.balance,
            valuationStatus: snapshot.valuationStatus || "UNAVAILABLE",
            trades: [],
            openPositionCount: snapshot.openCount || 0,
        };
    }

    async _processProtectionOrders(bar) {
        const positions = this._accountingSnapshot?.positions || {};
        for (const [symbol, position] of Object.entries(positions)) {
            const protection = this._protectionOrders.get(symbol);
            if (!protection) continue;

            const high = new Decimal(String((bar.high ?? bar.close ?? this._lastPrice) || 0));
            const low = new Decimal(String((bar.low ?? bar.close ?? this._lastPrice) || 0));
            const side = position.side;
            let triggerPrice = null;
            let reason = null;

            const markPrice = new Decimal(String(position.markPrice || this._lastPrice || 0));

            if (side === "long") {
                protection.highWatermark = Math.max(
                    Number(protection.highWatermark || markPrice || 0),
                    high.toNumber()
                );
                const trailingStop = protection.trailPct > 0
                    ? new Decimal(String(protection.highWatermark)).times(new Decimal(1).minus(new Decimal(String(protection.trailPct)).div(100)))
                    : null;
                const stopLoss = protection.stopLoss > 0 ? new Decimal(String(protection.stopLoss)) : null;
                const takeProfit = protection.takeProfit > 0 ? new Decimal(String(protection.takeProfit)) : null;

                if (stopLoss && low.lte(stopLoss)) {
                    triggerPrice = protection.stopLoss;
                    reason = "STOP_LOSS";
                } else if (takeProfit && high.gte(takeProfit)) {
                    triggerPrice = protection.takeProfit;
                    reason = "TAKE_PROFIT";
                } else if (trailingStop && low.lte(trailingStop)) {
                    triggerPrice = trailingStop.toNumber();
                    reason = "TRAILING_STOP";
                }
            } else {
                protection.lowWatermark = Math.min(
                    Number(protection.lowWatermark || markPrice || 0),
                    low.toNumber()
                );
                const trailingStop = protection.trailPct > 0
                    ? new Decimal(String(protection.lowWatermark)).times(new Decimal(1).plus(new Decimal(String(protection.trailPct)).div(100)))
                    : null;
                const stopLoss = protection.stopLoss > 0 ? new Decimal(String(protection.stopLoss)) : null;
                const takeProfit = protection.takeProfit > 0 ? new Decimal(String(protection.takeProfit)) : null;

                if (stopLoss && high.gte(stopLoss)) {
                    triggerPrice = protection.stopLoss;
                    reason = "STOP_LOSS";
                } else if (takeProfit && low.lte(takeProfit)) {
                    triggerPrice = protection.takeProfit;
                    reason = "TAKE_PROFIT";
                } else if (trailingStop && high.gte(trailingStop)) {
                    triggerPrice = trailingStop.toNumber();
                    reason = "TRAILING_STOP";
                }
            }

            if (triggerPrice !== null) {
                const result = await this._settle({
                    intent: "EXIT",
                    symbol,
                    quantity: position.quantity,
                    side,
                    exitReason: reason,
                }, { ...bar, close: triggerPrice });
                if (result?.status === "FILLED") this._protectionOrders.delete(symbol);
            }
        }
    }

    async onBar(bar) {
        if (!bar) return;
        this._lastPrice = Number(bar.close || bar.price || this._lastPrice) || 0;
        await this._refreshAccountingSnapshot({
            price: this._lastPrice,
            time: bar.time,
            source: bar.source || bar.providerId,
        });

        if (this._pendingOrders.length && bar.close) {
            const queued = this._pendingOrders.splice(0, this._pendingOrders.length);
            const fillPrice = Number(bar.open || bar.close || this._lastPrice) || this._lastPrice;
            for (const item of queued) {
                await this._executeIntent(item.intent, { ...bar, close: fillPrice, time: bar.time || Date.now() });
            }
        }

        await this._processProtectionOrders(bar);
        await this._checkMarginGuardrails();
        this._updateMetrics({ bar: true });
    }

    async onTick(tick) {
        if (!tick) return;
        this._lastPrice = Number(tick.price || tick.bid || this._lastPrice) || 0;
        await this._refreshAccountingSnapshot({
            price: this._lastPrice,
            time: tick.time || tick.timestamp,
            source: tick.source || tick.providerId,
        });
        await this._checkMarginGuardrails();
        this._updateMetrics();
    }

    async _executeIntent(intent, marketData) {
        const orderId = intent.orderId || ("paper_" + crypto.randomUUID());
        if (String(intent.intent || "ENTER").toUpperCase() !== "EXIT") {
            const side = String(intent.side || "long").toLowerCase() === "short" ? "SELL" : "BUY";
            const margin = await this._checkEntryMargin(
                intent.quantity,
                marketData.close || marketData.price || this._lastPrice,
                side,
                intent.symbol || this.symbol
            );
            if (!margin?.allowed) {
                const reason = margin?.reason || "ACCOUNTING_MARGIN_UNAVAILABLE";
                this._emitOrderRejected({
                    symbol: intent.symbol || this.symbol,
                    side,
                    quantity: intent.quantity,
                    reason,
                    orderId,
                });
                return { status: "REJECTED", reason, orderId };
            }
        }
        const result = this._fillSim.execute({ ...intent, orderId }, marketData);
        if (!result || result.status !== "FILLED") return result;
        const { symbol: canonical } = SymbolNormalizer.normalize(intent.symbol || this.symbol);
        const executionId = result.executionId || orderId + ":fill:1";
        const side = result.side === "short" ? "short" : "long";
        const recorded = await this._recordFill({
            orderId,
            executionId,
            symbol: canonical,
            side,
            quantity: result.filled,
            price: result.avgFillPrice,
            commission: result.commission,
            timestamp: result.timestamp,
        });
        if (recorded.status !== "FILLED") return recorded;
        this._setProtection(canonical, intent.sl, intent.tp, intent.trailPct);
        return { ...result, orderId, executionId, accountingJournalId: recorded.accountingJournalId };
    }

    async execute(intent, marketData) {
        if (!intent || !marketData) return null;
        const fillPolicy = String(this.config?.fillPolicy || "instant").toLowerCase();
        if (fillPolicy === "next_bar") {
            const orderId = intent.orderId || ("paper_" + crypto.randomUUID());
            this._pendingOrders.push({ intent: { ...intent, orderId }, queuedAt: Date.now() });
            return { status: "PENDING", reason: "Queued for next bar (fillPolicy=next_bar)", orderId };
        }

        const price = Number(marketData.close || marketData.price || this._lastPrice);
        if (intent.intent === "ENTER") {
            const quantity = Number(intent.quantity) || 0;
            const side = String(intent.side || "long").toLowerCase() === "short" ? "SELL" : "BUY";
            if (quantity > 0) {
                const margin = await this._checkEntryMargin(quantity, price, side, intent.symbol || this.symbol);
                if (!margin?.allowed) {
                    const reason = margin?.reason || "ACCOUNTING_MARGIN_UNAVAILABLE";
                    this._emitOrderRejected({
                        symbol: intent.symbol || this.symbol,
                        side,
                        quantity,
                        reason,
                    });
                    return { status: "REJECTED", reason };
                }
            }
        }
        const result = await this._settle(intent, marketData);
        if (result?.status === "REJECTED") {
            this._emitOrderRejected({
                symbol: intent.symbol || this.symbol,
                side: intent.side,
                quantity: intent.quantity,
                reason: result.reason || "ORDER_REJECTED",
                orderId: result.orderId,
            });
        }
        if (result) await this._checkMarginGuardrails();
        return result;
    }

    async _settle(intent, marketData) {
        if (!intent || !marketData) return null;
        const price = new Decimal(String(marketData.close || marketData.price || this._lastPrice));
        if (!price.isFinite() || price.lte(0)) return { status: "REJECTED", reason: "NO_MARKET_PRICE" };
        this._lastPrice = price.toNumber();

        const symbol = SymbolNormalizer.normalize(intent.symbol || this.symbol).symbol;
        const intentType = String(intent.intent || "ENTER").toUpperCase();
        let side;
        let quantity = new Decimal(String(intent.quantity || 0));

        if (intentType === "EXIT") {
            const position = this._accountingSnapshot?.positions?.[symbol];
            if (!position) return null;
            side = position.side === "long" ? "short" : "long";
            if (quantity.lte(0)) quantity = new Decimal(String(position.quantity));
            quantity = Decimal.min(quantity, new Decimal(String(position.quantity)));
        } else if (intentType === "ENTER") {
            const rawSide = String(intent.side || "long").toLowerCase();
            side = rawSide === "short" || rawSide === "sell" ? "short" : "long";
        } else {
            return { status: "REJECTED", reason: "UNSUPPORTED_INTENT" };
        }

        if (!quantity.isFinite() || quantity.lte(0)) return { status: "REJECTED", reason: "INVALID_QUANTITY" };

        const sideFactor = side === "long" ? 1 : -1;
        const sideFactorDecimal = new Decimal(sideFactor);
        const slippage = new Decimal(String(this.slippage || 0));
        const spread = new Decimal(String(this.spread || 0));
        const executionPrice = price.plus(sideFactorDecimal.times(price.times(slippage).plus(spread.div(2))));
        const orderId = intent.orderId || ("paper_" + crypto.randomUUID());
        const executionId = intent.executionId || orderId + ":fill:1";
        const commissionRate = new Decimal(String(this.commission || 0));
        const commission = quantity.times(executionPrice).times(commissionRate);
        const timestamp = marketData.time || Date.now();

        const recorded = await this._recordFill({
            orderId,
            executionId,
            symbol,
            side,
            quantity: quantity.toFixed(),
            price: executionPrice.toFixed(),
            commission: commission.toFixed(),
            timestamp,
        });
        if (recorded.status !== "FILLED") return { ...recorded, symbol, side, quantity: quantity.toFixed() };

        if (intentType === "ENTER") {
            this._setProtection(symbol, intent.sl, intent.tp, intent.trailPct);
        } else if (!this._accountingSnapshot?.positions?.[symbol]) {
            this._protectionOrders.delete(symbol);
        }

        this._emitMetricsTick();
        return {
            status: "FILLED",
            orderId,
            executionId,
            symbol,
            side: side === "long" ? "BUY" : "SELL",
            filled: quantity.toNumber(),
            remaining: 0,
            avgFillPrice: executionPrice.toFixed(),
            commission: commission.toFixed(),
            timestamp,
            accountingJournalId: recorded.accountingJournalId,
            ...(intentType === "EXIT" ? { exitReason: intent.exitReason || "STRATEGY_EXIT" } : {}),
        };
    }

    resetState() {
        // Reset only execution-session state. Account balances and positions are
        // owned by Accounting and are never reset by a broker driver.
        this._pendingOrders = [];
        this._protectionOrders.clear();
        this._lastPrice = 0;
        this._fillSim = new SharedFillSim({
            commissionPct: this.config?.commissionPct || 0,
            slippageBps: this.config?.slippageBps || 0,
            spread: this.config?.spread || 0,
            fillPolicy: this.config?.fillPolicy || "instant",
        });
        this._emitBrokerState({ accountSnapshot: this._accountingSnapshot });
    }

    setCash() {
        return false;
    }

    setInitialCash() {
        return false;
    }

    resetAccount() {
        return false;
    }

    updateConfig(next) {
        if (!next || typeof next !== "object") return false;
        this.config = { ...(this.config || {}), ...next };
        if (this._fillSim) {
            this._fillSim.commissionPct = this.config.commissionPct || 0;
            this._fillSim.slippageBps = this.config.slippageBps || 0;
            this._fillSim.spread = this.config.spread || 0;
        }
        this._emitBrokerState({ config: this.config });
        return true;
    }

    get commission() {
        if (this._commission !== undefined) return this._commission;
        const pct = this.config?.commissionPct;
        return pct !== undefined ? Number(pct) / 100 : (Number(this.config?.commission) || 0);
    }

    get slippage() {
        if (this._slippage !== undefined) return this._slippage;
        const bps = this.config?.slippageBps;
        return bps !== undefined ? Number(bps) / 10000 : (Number(this.config?.slippage) || 0);
    }

    get spread() {
        if (this._spread !== undefined) return this._spread;
        const bps = this.config?.spreadBps;
        if (bps !== undefined) return (this._lastPrice || 0) * (Number(bps) / 10000);
        if (this.config?.fixedSpread !== undefined) return Number(this.config.fixedSpread) || 0;
        return Number(this.config?.spread) || 0;
    }

    set commission(value) { this._commission = Number(value) || 0; }
    set slippage(value) { this._slippage = Number(value) || 0; }
    set spread(value) { this._spread = Number(value) || 0; }

    async onFill(fill = {}) {
        const symbol = SymbolNormalizer.normalize(fill.symbol || this.symbol).symbol;
        const side = String(fill.side || "").toUpperCase() === "BUY" ? "long" : "short";
        const orderId = fill.orderId || fill.order_id;
        const executionId = fill.executionId || fill.execution_id || fill.fillId;
        if (!orderId || !executionId) throw new Error("PAPER_EXECUTION_ID_REQUIRED");
        const recorded = await this._recordFill({
            orderId,
            executionId,
            symbol,
            side,
            quantity: fill.fillQty ?? fill.quantity,
            price: fill.fillPrice ?? fill.price,
            commission: fill.commission || 0,
            timestamp: fill.timestamp || fill.time || Date.now(),
        });
        if (recorded.status !== "FILLED") throw new Error("ACCOUNTING_POST_PENDING");
        await this._checkMarginGuardrails();
        return recorded;
    }
}

module.exports = CoreXPaperDriver;
