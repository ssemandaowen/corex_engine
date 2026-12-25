"use strict";

const CoreXPaperDriver = require("../packages/corex-broker-contract/src/drivers/CoreXPaperDriver");
const signalProcessingEngine = require("../engine/core/pipeline/SignalProcessingEngine");
const { bus, EVENTS } = require("@events/bus");

function createPaperAccountingMock(initialCash = 10000) {
    let snapshot = {
        accountId: "account-a",
        bookId: "book-paper-a",
        mode: "PAPER",
        currency: "USD",
        balance: String(initialCash),
        cashByCurrency: { USD: String(initialCash) },
        equity: String(initialCash),
        usedMargin: "0",
        availableMargin: String(initialCash),
        positions: {},
        openCount: 0,
        totalUnrealized: null,
        valuationStatus: "FRESH",
    };

    const provider = {
        ensurePaperAccount: jest.fn(async () => snapshot),
        getAccountSnapshot: jest.fn(async () => snapshot),
        evaluateOrderMargin: jest.fn(async ({ quantity, price, leverage = "1" }) => {
            const additionalMargin = Math.abs(Number(quantity)) * Number(price) / Number(leverage || 1);
            return {
                allowed: Number(snapshot.usedMargin) + additionalMargin <= Number(snapshot.equity),
                reason: Number(snapshot.usedMargin) + additionalMargin <= Number(snapshot.equity) ? null : "INSUFFICIENT_MARGIN",
            };
        }),
        updatePriceObservation: jest.fn(async ({ instrumentId, price, leverage = "1" }) => {
            const symbol = String(instrumentId).replace(/^[^:]+:/, "");
            const existing = snapshot.positions[symbol];
            if (!existing) return snapshot;
            const signedQuantity = Number(existing.signedQuantity);
            const marketValue = signedQuantity * Number(price);
            const equity = Number(snapshot.balance) + marketValue;
            const usedMargin = Math.abs(marketValue) / Number(leverage || 1);
            snapshot = {
                ...snapshot,
                equity: String(equity),
                usedMargin: String(usedMargin),
                availableMargin: String(equity - usedMargin),
                positions: {
                    ...snapshot.positions,
                    [symbol]: { ...existing, markPrice: String(price), marketValue: String(marketValue) },
                },
            };
            return snapshot;
        }),
    };

    const onExecutionFill = jest.fn(async (event) => {
        const symbol = event.symbol;
        const current = snapshot.positions[symbol];
        const signedBefore = Number(current?.signedQuantity || 0);
        const signedDelta = event.side === "BUY" ? Number(event.quantity) : -Number(event.quantity);
        const signedQuantity = signedBefore + signedDelta;
        const balanceDelta = event.side === "BUY"
            ? -(Number(event.quantity) * Number(event.price) + Number(event.commission || 0))
            : (Number(event.quantity) * Number(event.price) - Number(event.commission || 0));
        const balance = Number(snapshot.balance) + balanceDelta;
        const positions = { ...snapshot.positions };
        if (signedQuantity === 0) {
            delete positions[symbol];
        } else {
            positions[symbol] = {
                symbol,
                instrumentId: event.instrument?.instrumentId || "fx:" + symbol,
                side: signedQuantity < 0 ? "short" : "long",
                quantity: String(Math.abs(signedQuantity)),
                signedQuantity: String(signedQuantity),
                entryPrice: null,
                markPrice: String(event.price),
                marketValue: String(signedQuantity * Number(event.price)),
                unrealizedPnl: null,
            };
        }
        const marketValue = Object.values(positions).reduce((total, position) => total + Number(position.marketValue || 0), 0);
        const equity = balance + marketValue;
        const usedMargin = Object.values(positions).reduce((total, position) => total + Math.abs(Number(position.marketValue || 0)), 0);
        snapshot = {
            ...snapshot,
            balance: String(balance),
            cashByCurrency: { USD: String(balance) },
            equity: String(equity),
            usedMargin: String(usedMargin),
            availableMargin: String(equity - usedMargin),
            positions,
            openCount: Object.keys(positions).length,
        };
        return { accepted: true, status: "POSTED", journalId: "journal-paper-fill" };
    });

    return { provider, onExecutionFill, getSnapshot: () => snapshot };
}

function createPaperDriver(options = {}) {
    const harness = options.harness || createPaperAccountingMock(options.initialCash ?? 10000);
    const driver = new CoreXPaperDriver({
        runtimeId: options.runtimeId || "user-a::strategy::EURUSD::PAPER",
        userId: options.userId || "user-a",
        accountId: options.accountId || "account-a",
        symbol: options.symbol || "EURUSD",
        initialCash: options.initialCash ?? 10000,
        accountingStateProvider: harness.provider,
        onExecutionFill: harness.onExecutionFill,
        brokerConfig: options.brokerConfig || {},
    });
    driver._accountingSnapshot = harness.getSnapshot();
    driver._ready = true;
    driver._lastPrice = options.price || 1.1;
    return { driver, harness };
}

describe("PAPER equity risk validation", () => {
    test("an open position at entry price is not treated as an immediate drawdown", async () => {
        const { driver } = createPaperDriver({
            runtimeId: "u1::EquityRisk::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
            price: 1000,
        });

        const intent = {
            intent: "ENTER",
            side: "long",
            symbol: "EURUSD",
        };
        expect(signalProcessingEngine.validateForCommand({
            broker: driver,
            intent,
            runtimeId: driver.runtimeId,
        })).toEqual({ accepted: true, signal: intent });

        const fill = await driver.submit({
            Symbol: "EURUSD",
            Volume: 2,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(fill.status).toBe("FILLED");
        expect(driver.getEquity()).toBe("10000");
    });

    test("short positions preserve equity at entry and realize mark-to-market profit on close", async () => {
        const { driver } = createPaperDriver({
            runtimeId: "u1::ShortEquity::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
            price: 1000,
        });

        const entry = await driver.execute({
            intent: "ENTER",
            side: "short",
            symbol: "EURUSD",
            quantity: 2,
        }, { close: 1000, time: Date.now() });

        expect(entry).toBeTruthy();
        expect(driver.getEquity()).toBe("10000");

        const emit = jest.spyOn(bus, "emit");
        const exit = await driver.execute({
            intent: "EXIT",
            side: "short",
            symbol: "EURUSD",
            quantity: 2,
        }, { close: 900, time: Date.now() });

        expect(exit).toBeTruthy();
        expect(driver.getEquity()).toBe("10200");
        const metricsEvent = emit.mock.calls.find(([event]) => event === EVENTS.STRATEGY.METRICS_TICK);
        expect(metricsEvent).toBeDefined();
        expect(metricsEvent[1].equity).toBe("10200");
        emit.mockRestore();
    });

    test("blocks new entries when accounting valuation is unavailable without treating null as zero equity", () => {
        const { driver } = createPaperDriver({
            runtimeId: "u1::UnavailableEquity::EURUSD::PAPER",
            initialCash: 10000,
        });
        driver._accountingSnapshot = {
            ...driver._accountingSnapshot,
            equity: null,
            valuationStatus: "MISSING",
        };

        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker: driver,
            intent,
            runtimeId: driver.runtimeId,
        })).toBeNull();
    });

    test("uses the runtime-pinned account max drawdown instead of the global default", () => {
        const { driver } = createPaperDriver({
            runtimeId: "u1::PinnedDrawdown::EURUSD::PAPER",
            initialCash: 10000,
            brokerConfig: { maxDrawdownPct: 5 },
        });
        driver._accountingSnapshot = { ...driver._accountingSnapshot, equity: "9400" };

        const intent = { intent: "ENTER", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker: driver,
            intent,
            runtimeId: driver.runtimeId,
        })).toBeNull();
    });

    test("risk validation blocks exits without a position and duplicate same-side entries", async () => {
        const { driver } = createPaperDriver({
            runtimeId: "u1::PositionRisk::EURUSD::PAPER",
            symbol: "EURUSD",
            initialCash: 10000,
            price: 1000,
        });

        const exitIntent = { intent: "EXIT", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker: driver,
            intent: exitIntent,
            runtimeId: driver.runtimeId,
        })).toBeNull();

        await driver.execute({
            intent: "ENTER",
            side: "long",
            symbol: "EURUSD",
            quantity: 1,
        }, { close: 1000, time: Date.now() });

        const duplicateEntry = { intent: "ENTER", side: "long", symbol: "EURUSD" };
        expect(signalProcessingEngine.validateForCommand({
            broker: driver,
            intent: duplicateEntry,
            runtimeId: driver.runtimeId,
        })).toBeNull();
    });
});
