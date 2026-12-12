"use strict";

const { createStrategyAdapter } = require("../../src/strategy/StrategyAdapter");
const { normalizeSignal } = require("../../src/strategy/SignalNormalization");

const HASH = "a".repeat(64);

function makeInstance(overrides = {}) {
  const instance = {
    id: "strategy-1",
    name: "Test",
    symbols: ["EUR/USD"],
    runtimeId: null,
    broker: null,
    onBar: jest.fn(() => null),
    _attachRuntime: jest.fn(function attach(runtime) {
      this.runtime = runtime;
      this.broker = runtime.broker;
    }),
    destroy: jest.fn(async () => {}),
    ...overrides
  };
  return instance;
}

function context(broker = { driver: { id: "driver" } }) {
  return {
    market: { symbol: "EUR/USD" },
    broker,
    runtimeId: "job-1"
  };
}

describe("package signal normalization", () => {
  test("normalizes intent, side aliases and numeric fields", () => {
    expect(normalizeSignal({
      intent: "ENTER",
      direction: "buy",
      quantity: "2",
      sl: "1.1",
      tp: "1.3"
    })).toMatchObject({
      intent: "ENTER",
      side: "long",
      quantity: 2,
      sl: 1.1,
      tp: 1.3
    });
    expect(normalizeSignal({ action: "SELL", quantity: 1 })).toMatchObject({
      intent: "SELL",
      side: "short"
    });
    expect(normalizeSignal({ type: "exitAll" })).toMatchObject({ intent: "EXITALL" });
    expect(normalizeSignal(null)).toBeNull();
    expect(normalizeSignal("nope")).toBeNull();
  });
});

describe("package strategy adapter", () => {
  test("attaches the execution driver, verifies the source pin and adapts callbacks", async () => {
    const driver = { id: "driver" };
    const instance = makeInstance({
      onBar: jest.fn(() => ({ intent: "ENTER", side: "long", quantity: 1 }))
    });
    const port = createStrategyAdapter({
      loadStrategy: async () => ({
        instance,
        sourceHash: HASH,
        symbol: "EUR/USD",
        strategyName: "Test"
      })
    });

    const strategy = await port.load({ id: "strategy-1", sourceHash: HASH }, context({ driver }));

    expect(instance._attachRuntime).toHaveBeenCalledWith(expect.objectContaining({
      broker: driver,
      mode: "BACKTEST",
      runtimeId: "job-1",
      symbol: "EUR/USD"
    }));
    expect(strategy.evaluateBar({ time: 1000, open: 1, high: 1, low: 1, close: 1 }))
      .toMatchObject({ intent: "ENTER", side: "long", quantity: 1 });
    expect(instance.onBar).toHaveBeenCalledWith(expect.objectContaining({
      symbol: "EUR/USD"
    }));
  });

  test("rejects a loaded source that does not match the pin", async () => {
    const port = createStrategyAdapter({
      loadStrategy: async () => ({
        instance: makeInstance(),
        sourceHash: "b".repeat(64)
      })
    });
    await expect(port.load({ id: "strategy-1", sourceHash: HASH }, context()))
      .rejects.toMatchObject({ code: "STRATEGY_PIN_MISMATCH", retryable: false });
  });

  test("preserves explicit-signal-before-deferred-flip ordering and tags the flip flatOnly", async () => {
    const instance = makeInstance({
      onBar: jest.fn(() => ({ intent: "ENTER", side: "long", quantity: 1 })),
      _flipNext: true,
      applyFlip: jest.fn(() => ({ intent: "ENTER", side: "short", quantity: 2 }))
    });
    const port = createStrategyAdapter({
      loadStrategy: async () => ({ instance, sourceHash: HASH })
    });
    const strategy = await port.load({ id: "strategy-1", sourceHash: HASH }, context());

    const intents = strategy.evaluateBar({ time: 1000, open: 1, high: 1, low: 1, close: 1 });
    expect(intents).toHaveLength(2);
    expect(intents[0]).toMatchObject({ side: "long" });
    expect(intents[1]).toMatchObject({ side: "short", flatOnly: true });
  });

  test("tears the instance down exactly once and restores the logger", async () => {
    const originalLog = { info: jest.fn(), warn: jest.fn() };
    const instance = makeInstance({ log: originalLog });
    const port = createStrategyAdapter({
      loadStrategy: async () => ({ instance, sourceHash: HASH })
    });
    const strategy = await port.load({ id: "strategy-1", sourceHash: HASH }, context());
    expect(instance.log).not.toBe(originalLog);

    instance.log.info("hello");
    expect(originalLog.info).toHaveBeenCalledWith("hello", undefined);

    await Promise.all([strategy.destroy(), strategy.destroy()]);
    expect(instance.destroy).toHaveBeenCalledTimes(1);
    expect(instance.log).toBe(originalLog);
  });
});