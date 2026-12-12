"use strict";

const { ExecutionAdapter } = require("../../src/execution");

function driverStub() {
  const positions = new Map();
  const trades = [];
  let cash = 10000;
  let lastPrice = null;
  return {
    symbol: "EUR/USD",
    initialCash: 10000,
    positions,
    _lastPrice: lastPrice,
    execute(intent, bar) {
      if (intent.intent === "ENTER") {
        const entry = {
          symbol: "EUR/USD",
          side: intent.side,
          quantity: Number(intent.quantity),
          entryPrice: Number(bar.close),
          entryTime: bar.time,
          sl: intent.sl || 0,
          tp: intent.tp || 0
        };
        positions.set("EUR/USD", entry);
        return entry;
      }
      if (intent.intent === "EXIT") {
        const position = positions.get("EUR/USD");
        if (!position) return null;
        const quantity = Number(intent.quantity || position.quantity);
        const direction = position.side === "long" ? 1 : -1;
        const profit = (Number(bar.close) - position.entryPrice) * direction * quantity;
        cash += profit;
        const trade = {
          symbol: "EUR/USD",
          direction: position.side,
          quantity,
          entryPrice: position.entryPrice,
          exitPrice: Number(bar.close),
          entryTime: position.entryTime,
          exitTime: bar.time,
          profit,
          profitPct: (profit / (position.entryPrice * quantity)) * 100
        };
        trades.push(trade);
        positions.delete("EUR/USD");
        return trade;
      }
      return null;
    },
    async onBar(bar) {
      this._lastPrice = bar.close;
    },
    getPositionSnapshot() {
      return { positions: Object.fromEntries(positions), openCount: positions.size };
    },
    getPerformanceMetrics() {
      return { trades };
    },
    async destroy() {
      positions.clear();
    }
  };
}

function bar(time, open, high, low, close) {
  return { time, open, high, low, close, volume: 1 };
}

describe("package ExecutionAdapter", () => {
  test("owns entry state and mark-to-market equity", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 2 }, first);
    await adapter.onBar(bar(2, 100, 112, 100, 110));

    expect(await adapter.getEquity()).toBe(10020);
    expect(adapter.getPositionSnapshot().openCount).toBe(1);
    expect(adapter.getPositionSnapshot().positions["EUR/USD"].quantity).toBe(2);
  });

  test("applies signal SL before signal TP before config protections", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, {
      symbol: "EUR/USD",
      stopLossPct: 5,
      takeProfitPct: 2
    });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 1, sl: 95, tp: 105 }, first);

    await adapter.onBar(bar(2, 100, 110, 90, 102));

    const trades = await adapter.getTrades();
    expect(trades).toHaveLength(1);
    expect(trades[0].exitPrice).toBe(95);
    expect(trades[0].side).toBe("long");
    expect(trades[0].netProfit).toBe(trades[0].profit);
  });

  test("uses config stop-loss and take-profit when no signal protection exists", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD", stopLossPct: 5 });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 1 }, first);
    await adapter.onBar(bar(2, 100, 101, 94, 96));
    expect((await adapter.getTrades())[0].exitPrice).toBe(95);

    const second = new ExecutionAdapter(driverStub(), { symbol: "EUR/USD", takeProfitPct: 10 });
    const entry = bar(1, 100, 101, 99, 100);
    await second.onBar(entry);
    second.execute({ intent: "ENTER", side: "short", quantity: 1 }, entry);
    await second.onBar(bar(2, 100, 101, 88, 90));
    expect((await second.getTrades())[0].exitPrice).toBe(90);
  });

  test("updates the trailing high-water mark before testing the stop", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 1, trailPct: 10 }, first);
    await adapter.onBar(bar(2, 100, 120, 100, 115));

    const trades = await adapter.getTrades();
    expect(trades).toHaveLength(1);
    expect(trades[0].exitPrice).toBe(108);
  });

  test("suppresses same-side entries and reverses on an opposite entry", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 1 }, first);

    expect(adapter.execute({ intent: "ENTER", side: "long", quantity: 3 }, first)).toBeNull();
    expect(adapter.getPositionSnapshot().positions["EUR/USD"].quantity).toBe(1);

    adapter.execute({ intent: "ENTER", side: "short", quantity: 2 }, bar(2, 100, 101, 99, 100));
    expect(adapter.getPositionSnapshot().positions["EUR/USD"].side).toBe("short");
    expect(await adapter.getTrades()).toHaveLength(1);
  });

  test("respects flatOnly deferred flips and closes the whole position by default on partial exits", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 4 }, first);

    expect(adapter.execute({ intent: "ENTER", side: "short", quantity: 1, flatOnly: true }, first)).toBeNull();
    adapter.execute({ intent: "EXIT", quantity: 1 }, bar(2, 100, 101, 99, 100));
    expect(adapter.getPositionSnapshot().openCount).toBe(0);
    expect((await adapter.getTrades())[0].quantity).toBe(1);
  });

  test("destroys the per-run driver", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    await adapter.destroy();
    expect(driver.positions.size).toBe(0);
  });

  test("caches the realised ledger sum instead of rescanning it every bar", async () => {
    const driver = driverStub();
    const spy = jest.spyOn(driver, "getPerformanceMetrics");
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    const first = bar(1, 100, 101, 99, 100);
    await adapter.onBar(first);
    adapter.execute({ intent: "ENTER", side: "long", quantity: 1 }, first);

    for (let i = 2; i < 102; i += 1) {
      const next = bar(i, 100, 110, 100, 100 + i);
      await adapter.onBar(next);
      expect(await adapter.getEquity()).toBe(10000 + (100 + i - 100));
    }
    // One seeding scan, no per-bar rescan while the position stays open.
    expect(spy).toHaveBeenCalledTimes(1);

    adapter.execute({ intent: "EXIT", quantity: 1 }, bar(102, 100, 110, 100, 130));
    expect(await adapter.getEquity()).toBe(10030);
    // Exactly one further scan is triggered by the realised close.
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await adapter.getEquity()).toBe(10030);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  test("cached equity equals a full ledger rescan after repeated closes", async () => {
    const driver = driverStub();
    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    let price = 100;
    for (let i = 0; i < 5; i += 1) {
      const open = bar(i * 2, price, price + 1, price - 1, price);
      await adapter.onBar(open);
      adapter.execute({ intent: "ENTER", side: "long", quantity: 2 }, open);
      price += 3;
      adapter.execute({ intent: "EXIT", quantity: 2 }, bar(i * 2 + 1, price, price + 1, price - 1, price));
    }
    const ledger = driver.getPerformanceMetrics().trades.reduce((sum, trade) => sum + trade.profit, 0);
    expect(await adapter.getEquity()).toBe(10000 + ledger);
    expect(ledger).toBe(30);
  });

  test("extends the raw driver ledger incrementally without full snapshot rescans", async () => {
    const driver = driverStub();
    const ledger = driver.getPerformanceMetrics().trades;
    driver._metrics = { _trades: ledger };
    const spy = jest.spyOn(driver, "getPerformanceMetrics");

    const adapter = new ExecutionAdapter(driver, { symbol: "EUR/USD" });
    let price = 100;
    let expected = 10000;
    for (let i = 0; i < 4; i += 1) {
      const open = bar(i * 2, price, price + 1, price - 1, price);
      await adapter.onBar(open);
      adapter.execute({ intent: "ENTER", side: "long", quantity: 2 }, open);
      expect(await adapter.getEquity()).toBe(expected);
      price += 4;
      adapter.execute({ intent: "EXIT", quantity: 2 }, bar(i * 2 + 1, price, price + 1, price - 1, price));
      expected += 8;
      expect(await adapter.getEquity()).toBe(expected);
    }
    expect(ledger).toHaveLength(4);
    // The incremental ledger path never requests the full performance snapshot.
    expect(spy).not.toHaveBeenCalled();
  });
});