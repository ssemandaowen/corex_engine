"use strict";

const BacktestDriver = require("../src/drivers/BacktestDriver");
const CoreXPaperDriver = require("../src/drivers/CoreXPaperDriver");
const MetaApiDriver = require("../src/drivers/MetaApiDriver");
const { bus, EVENTS } = require("@events/bus");

function createPaperAccountingHarness(initialCash = 10000, fillStatus = "POSTED") {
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
            if (snapshot.equity == null || snapshot.usedMargin == null) {
                return { allowed: false, reason: "ACCOUNTING_VALUATION_UNAVAILABLE" };
            }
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
        if (fillStatus !== "POSTED") return { accepted: true, status: fillStatus, inboxId: "inbox-pending" };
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
        snapshot = {
            ...snapshot,
            balance: String(balance),
            cashByCurrency: { USD: String(balance) },
            equity: String(equity),
            usedMargin: String(Object.values(positions).reduce((total, position) => total + Math.abs(Number(position.marketValue || 0)), 0)),
            availableMargin: String(equity - Object.values(positions).reduce((total, position) => total + Math.abs(Number(position.marketValue || 0)), 0)),
            positions,
            openCount: Object.keys(positions).length,
        };
        return { accepted: true, status: "POSTED", journalId: "journal-paper-fill" };
    });

    return { provider, onExecutionFill, getSnapshot: () => snapshot };
}

function createPaperDriver(options = {}) {
    const harness = options.harness || createPaperAccountingHarness(options.initialCash ?? 10000, options.fillStatus || "POSTED");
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

describe("BacktestDriver", () => {
    test("extends BaseBroker and has capability flags", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "eur/usd", initialCash: 10000 });
        expect(driver.supports_trading).toBe(true);
        expect(driver.supports_streaming_data).toBe(true);
        expect(driver.symbol).toBe("EURUSD");
    });

    test("submit returns OrderResult with FILLED status", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        driver._ready = true;
        driver._lastPrice = 1.1000;
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 10, OrderType: "MARKET", Side: "BUY" });
        expect(result).toHaveProperty("orderId");
        expect(result).toHaveProperty("status", "FILLED");
        expect(result).toHaveProperty("avgFillPrice");
        expect(result).toHaveProperty("filled", 10);
        expect(result).toHaveProperty("remaining", 0);
        expect(result).toHaveProperty("commission");
        expect(result).toHaveProperty("side", "BUY");
        expect(result).toHaveProperty("symbol", "EURUSD");
    });

    test("submit rejects zero quantity", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        driver._ready = true;
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 0, OrderType: "MARKET", Side: "BUY" });
        expect(result.status).toBe("REJECTED");
    });

    test("submit returns REJECTED if not ready", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 10, OrderType: "MARKET", Side: "BUY" });
        expect(result.status).toBe("REJECTED");
    });

    test("modify throws UnsupportedOperationError", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        await expect(driver.modify("order1", {})).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("cancel throws UnsupportedOperationError", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        await expect(driver.cancel("order1")).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("query_status throws UnsupportedOperationError", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        await expect(driver.query_status("order1")).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("getPosition returns null when no position", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        expect(driver.getPosition("EURUSD")).toBeNull();
    });

    test("getAccount returns correct shape", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        const account = driver.getAccount();
        expect(account).toHaveProperty("balance");
        expect(account).toHaveProperty("equity");
        expect(account).toHaveProperty("currency", "USD");
        expect(account).toHaveProperty("usedMargin");
        expect(account).toHaveProperty("availableMargin");
    });

    test("getEquity returns initialCash with no positions", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        expect(driver.getEquity()).toBe(10000);
    });

    test("onBar updates _lastPrice", async () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        await driver.onBar({ close: 1.1500, time: Date.now() });
        expect(driver._lastPrice).toBe(1.1500);
    });

    test("resetState resets balance and positions", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        driver._ready = true;
        driver._lastPrice = 1.1;
        driver.resetState();
        expect(driver.balance).toBe(10000);
        expect(driver.positions.size).toBe(0);
        expect(driver._lastPrice).toBe(0);
    });

    test("setCash updates balance and returns true", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::strat::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        expect(driver.setCash(5000)).toBe(true);
        expect(driver.balance).toBe(5000);
    });

    test("setCash returns false for negative", () => {
        const driver = new BacktestDriver({ runtimeId: "u1::str::EURUSD::BACKTEST", symbol: "EURUSD", initialCash: 10000 });
        expect(driver.setCash(-100)).toBe(false);
    });
});

describe("CoreXPaperDriver", () => {
    test("extends BaseBroker and keeps financial state outside the driver", () => {
        const { driver } = createPaperDriver();
        expect(driver.supports_trading).toBe(true);
        expect(driver.supports_streaming_data).toBe(true);
        expect(driver.mode).toBe("PAPER");
        expect(driver.balance).toBeUndefined();
        expect(driver.positions).toBeUndefined();
        expect(driver.trades).toBeUndefined();
    });

    test("submit reports a fill only after CoreX Accounting posts it", async () => {
        const { driver, harness } = createPaperDriver();
        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
            StopLoss: 1.09,
            TakeProfit: 1.11,
        });

        expect(result.status).toBe("FILLED");
        expect(result.symbol).toBe("EURUSD");
        expect(result.filled).toBe(1);
        expect(result.accountingJournalId).toBe("journal-paper-fill");
        expect(harness.onExecutionFill).toHaveBeenCalledWith(expect.objectContaining({
            accountId: "account-a",
            mode: "PAPER",
            executionId: result.executionId,
            quantity: "1",
            price: "1.1",
        }));
        expect(driver.getPositionSnapshot().positions.EURUSD).toMatchObject({
            side: "long",
            quantity: "1",
        });
        expect(driver.getEquity()).toBe("10000");
    });

    test("does not report a completed fill while the durable accounting inbox is pending", async () => {
        const { driver, harness } = createPaperDriver({ fillStatus: "PENDING" });
        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(result.status).toBe("PENDING");
        expect(result.reason).toBe("ACCOUNTING_POST_PENDING");
        expect(harness.getSnapshot().openCount).toBe(0);
        expect(driver.getPositionSnapshot().openCount).toBe(0);
        expect(driver.getEquity()).toBe("10000");
    });

    test("does not create local financial state when accounting ingestion fails", async () => {
        const { driver, harness } = createPaperDriver();
        harness.onExecutionFill.mockRejectedValueOnce(new Error("POSTGRES_UNAVAILABLE"));

        await expect(driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        })).rejects.toThrow("POSTGRES_UNAVAILABLE");

        expect(driver.balance).toBeUndefined();
        expect(driver.positions).toBeUndefined();
        expect(driver.getPositionSnapshot().openCount).toBe(0);
        expect(driver.getEquity()).toBe("10000");
    });

    test("submit with next_bar fillPolicy returns PENDING", async () => {
        const { driver } = createPaperDriver({ brokerConfig: { fillPolicy: "next_bar" } });
        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        });
        expect(result.status).toBe("PENDING");
        expect(driver.getPositionSnapshot().openCount).toBe(0);
    });

    test("submit returns REJECTED when no market data", async () => {
        const { driver } = createPaperDriver();
        driver._lastPrice = 0;
        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        });
        expect(result.status).toBe("REJECTED");
        expect(result.reason).toMatch(/No market data/);
    });

    test("fill-simulation rejection is returned without emitting a false fill", async () => {
        const emit = jest.spyOn(bus, "emit");
        const { driver } = createPaperDriver();
        jest.spyOn(driver._fillSim, "execute").mockReturnValue({
            status: "REJECTED",
            reason: "SIMULATION_BLOCKED",
            orderId: "rejected-sim-1",
        });

        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(result.status).toBe("REJECTED");
        expect(driver.getPositionSnapshot().openCount).toBe(0);
        expect(emit).toHaveBeenCalledWith(
            EVENTS.ORDER.REJECTED,
            expect.objectContaining({ orderId: "rejected-sim-1", reason: "SIMULATION_BLOCKED" }),
            expect.any(Object)
        );
        expect(emit).not.toHaveBeenCalledWith(EVENTS.ORDER.FILLED, expect.anything(), expect.anything());
        emit.mockRestore();
    });

    test("submit rejection emits a user/account/runtime-scoped order rejection event", async () => {
        const emit = jest.spyOn(bus, "emit");
        const { driver } = createPaperDriver();
        driver._lastPrice = 0;

        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(result.status).toBe("REJECTED");
        expect(emit).toHaveBeenCalledWith(EVENTS.ORDER.REJECTED, expect.objectContaining({
            userId: "user-a",
            accountId: "account-a",
            runtimeId: "user-a::strategy::EURUSD::PAPER",
            status: "REJECTED",
            reason: "NO_MARKET_PRICE",
        }), expect.objectContaining({
            userId: "user-a",
            accountId: "account-a",
            runtimeId: "user-a::strategy::EURUSD::PAPER",
        }));
        emit.mockRestore();
    });

    test("execute insufficient-margin rejection emits an operational event", async () => {
        const emit = jest.spyOn(bus, "emit");
        const { driver } = createPaperDriver({ initialCash: 10 });
        driver._lastPrice = 100;

        const result = await driver.execute({
            intent: "ENTER",
            symbol: "EURUSD",
            side: "long",
            quantity: 10,
        }, { close: 100, time: Date.now() });

        expect(result).toEqual({ status: "REJECTED", reason: "INSUFFICIENT_MARGIN" });
        expect(emit).toHaveBeenCalledWith(EVENTS.ORDER.REJECTED, expect.objectContaining({
            accountId: "account-a",
            userId: "user-a",
            reason: "INSUFFICIENT_MARGIN",
            status: "REJECTED",
        }), expect.objectContaining({ userId: "user-a", accountId: "account-a" }));
        emit.mockRestore();
    });

    test("modify throws UnsupportedOperationError", async () => {
        const { driver } = createPaperDriver();
        await expect(driver.modify("order1", {}))
            .rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("cancel rejects when there are no pending orders", async () => {
        const { driver } = createPaperDriver();
        await expect(driver.cancel("order1")).rejects.toThrow(/only cancel pending orders/);
    });

    test("getPosition returns null when the accounting projection has no position", () => {
        const { driver } = createPaperDriver();
        expect(driver.getPosition("EURUSD")).toBeNull();
    });

    test("equity and positions follow the accounting projection and fresh market observations", async () => {
        const { driver } = createPaperDriver();
        const result = await driver.submit({
            Symbol: "EURUSD",
            Volume: 2,
            OrderType: "MARKET",
            Side: "BUY",
        });

        expect(result.status).toBe("FILLED");
        expect(driver.getAccount().balance).toBe("9997.8");
        expect(driver.getEquity()).toBe("10000");

        await driver.onTick({ price: 1.0, time: Date.now(), source: "test-feed" });
        expect(driver.getEquity()).toBe("9999.8");
        expect(driver.getPositionSnapshot().positions.EURUSD.markPrice).toBe("1");
    });

    test("resetState clears execution metadata without resetting accounting", async () => {
        const { driver } = createPaperDriver();
        await driver.submit({
            Symbol: "EURUSD",
            Volume: 1,
            OrderType: "MARKET",
            Side: "BUY",
            StopLoss: 1.0,
        });
        const equityBefore = driver.getEquity();
        const positionsBefore = driver.getPositionSnapshot();

        driver.resetState();

        expect(driver.getEquity()).toBe(equityBefore);
        expect(driver.getPositionSnapshot()).toEqual(positionsBefore);
        expect(driver._protectionOrders.size).toBe(0);
        expect(driver.balance).toBeUndefined();
        expect(driver.positions).toBeUndefined();
    });

    test("direct cash and account reset mutations are disabled", () => {
        const { driver } = createPaperDriver();
        expect(driver.setCash(5000)).toBe(false);
        expect(driver.setInitialCash(5000)).toBe(false);
        expect(driver.resetAccount(50000)).toBe(false);
        expect(driver.getEquity()).toBe("10000");
    });

    test("dataSource is stored for paper mode flexibility", () => {
        const driver = new CoreXPaperDriver({
            runtimeId: "r1",
            symbol: "EURUSD",
            initialCash: 10000,
            dataSource: "twelvedata_stream",
        });
        expect(driver.dataSource).toBe("twelvedata_stream");
    });
});

describe("MetaApiDriver", () => {
    test("constructor loads MetaApiConnector", () => {
        const driver = new MetaApiDriver({ runtimeId: "u1::strat::EURUSD::LIVE", symbol: "EURUSD", userId: "u1" });
        expect(driver.supports_trading).toBe(true);
        expect(driver.supports_streaming_data).toBe(false);
        expect(driver.connector).toBeDefined();
        expect(driver.connector.type).toBe("METAAPI");
    });

    test("submit returns REJECTED when not ready", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 1, OrderType: "MARKET", Side: "BUY" });
        expect(result.status).toBe("REJECTED");
    });

    test("unimplemented MetaApi connector fails closed instead of fabricating a fill", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        driver._ready = true;
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 1, OrderType: "MARKET", Side: "BUY", Price: 1.1000 });
        expect(result.status).toBe("REJECTED");
        expect(result.raw).toMatchObject({ code: "LIVE_CONNECTOR_NOT_IMPLEMENTED" });
    });

    test("connector success without an execution id remains pending, not filled", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        driver._ready = true;
        driver.connector.executeOrder = async () => ({ success: true, orderId: "broker-order-1", executionPrice: "1.1" });
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 1, OrderType: "MARKET", Side: "BUY", Price: 1.1 });
        expect(result.status).toBe("PENDING");
        expect(result.reason).toBe("AWAITING_BROKER_EXECUTION_CONFIRMATION");
    });

    test("connector success with a stable execution id is acknowledged as a fill", async () => {
        const onExecutionFill = jest.fn(async () => ({ accepted: true }));
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", accountId: "account-a", onExecutionFill });
        driver._ready = true;
        driver.connector.executeOrder = async () => ({
            success: true,
            orderId: "broker-order-1",
            executionId: "broker-execution-1",
            executionPrice: "1.1",
            filledQuantity: "1",
            commission: "0.1",
            commissionCurrency: "USD",
        });
        const result = await driver.submit({ Symbol: "EURUSD", Volume: 1, OrderType: "MARKET", Side: "BUY", Price: 1.1 });
        expect(result.status).toBe("FILLED");
        expect(result.executionId).toBe("broker-execution-1");
        expect(onExecutionFill).toHaveBeenCalledWith(expect.objectContaining({
            accountId: "account-a",
            executionId: "broker-execution-1",
            quantity: "1",
            price: "1.1",
        }));
    });

    test("modify throws UnsupportedOperationError", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        await expect(driver.modify("order1", {})).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("cancel throws UnsupportedOperationError", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        await expect(driver.cancel("order1")).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("query_status throws UnsupportedOperationError", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        await expect(driver.query_status("order1")).rejects.toBeInstanceOf(require("../src/base/UnsupportedOperationError"));
    });

    test("getEquity returns cached value (0 before initialize)", () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", initialCash: 100000, connectorType: "metaapi" });
        expect(driver.getEquity()).toBe(0);
    });

    test("refreshState fetches equity from connector and caches it", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", initialCash: 100000, connectorType: "metaapi" });
        driver.connector.getEquity = async () => 75000;
        await driver.refreshState();
        expect(driver.getEquity()).toBe(75000);
    });

    test("refreshState catches connector errors without throwing", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", initialCash: 100000, connectorType: "metaapi" });
        driver.connector.getEquity = async () => { throw new Error("503 rate limit exceeded"); };
        await expect(driver.refreshState()).resolves.toBeUndefined();
        expect(driver.getEquity()).toBe(0);
    });

    test("initialize calls refreshState and sets _ready", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", initialCash: 100000, connectorType: "metaapi" });
        driver.connector.getEquity = async () => 50000;
        await driver.initialize({ mode: "LIVE" });
        expect(driver._ready).toBe(true);
        expect(driver.getEquity()).toBe(50000);
    });

    test("setCash returns false (live mode has no local ledger)", () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        expect(driver.setCash(50000)).toBe(false);
    });

    test("setInitialCash returns false (live mode has no local ledger)", () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        expect(driver.setInitialCash(50000)).toBe(false);
    });

    test("resetAccount returns false (live mode has no local ledger)", () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        expect(driver.resetAccount(50000)).toBe(false);
    });

    test("onFill updates cached equity only for an identified broker execution", async () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1" });
        await expect(driver.onFill({ symbol: "EURUSD", fillPrice: 1.10, fillQty: 10, side: "BUY", commission: 1 }))
            .rejects.toThrow("BROKER_EXECUTION_ID_REQUIRED");
        await expect(driver.onFill({ symbol: "EURUSD", fillPrice: 1.10, fillQty: 10, side: "HOLD", executionId: "bad-side" }))
            .rejects.toThrow("BROKER_FILL_SIDE_INVALID");
        await driver.onFill({
            symbol: "EURUSD", fillPrice: "1.10", fillQty: "10", side: "BUY",
            commission: "1", executionId: "broker-fill-1", orderId: "broker-order-1",
        });
        expect(driver.getEquity()).toBeCloseTo(-12, 6);
    });

    test("onFill emits BROKER.STATE_CHANGED and EVENTS.ORDER.FILLED", async () => {
        const { bus, EVENTS } = require("@events/bus");
        const emitSpy = jest.spyOn(bus, "emit");
        const driver = new MetaApiDriver({
            runtimeId: "r1",
            symbol: "EURUSD",
            userId: "u1",
            accountId: "cx_liv_123456789012345678901234",
            mode: "LIVE"
        });

        await driver.onFill({
            symbol: "EURUSD", fillPrice: "1.10", fillQty: "10", side: "BUY", commission: "1",
            executionId: "broker-fill-event-1", orderId: "broker-order-event-1",
        });

        expect(emitSpy).toHaveBeenCalledWith(
            EVENTS.BROKER.STATE_CHANGED,
            expect.objectContaining({ userId: "u1", mode: "LIVE" })
        );
        expect(emitSpy).toHaveBeenCalledWith(
            EVENTS.ORDER.FILLED,
            expect.objectContaining({
                accountId: "cx_liv_123456789012345678901234",
                symbol: "EURUSD",
                executionId: "broker-fill-event-1",
                orderId: "broker-order-event-1",
                quantity: 10,
                price: 1.10,
                status: "FILLED"
            })
        );
        emitSpy.mockRestore();
    });

    test("getPositionSnapshot returns frozen object", () => {
        const driver = new MetaApiDriver({ runtimeId: "r1", symbol: "EURUSD", userId: "u1", initialCash: 100000, connectorType: "metaapi" });
        const snap = driver.getPositionSnapshot("EURUSD");
        expect(Object.isFrozen(snap)).toBe(true);
    });
});