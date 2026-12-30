"use strict";

require("module-alias/register");

const { Strategy } = require("../packages/corex-strategy-engine");
const { runBacktest } = require("../packages/corex-backtest");
const { bindSymbol, rescopeStrategy } = require("../engine/core/runtime/SymbolBinder");
const {
    createDbStrategyLoader,
    createStrategyPort,
    sha256Hex
} = require("../engine/adapters/backtest/packageStrategyPort");

const SOURCE = "class PinnedStrategy extends Strategy {}";
const PIN = sha256Hex(SOURCE);

function bar(time, close = 100) {
    return { time, open: close, high: close + 1, low: close - 1, close, volume: 1 };
}

function runtimeBroker() {
    let accountSnapshot = { balance: 1000, equity: 1000 };
    return {
        getPositionSnapshot: () => ({ positions: {}, openCount: 0, totalUnrealized: 0 }),
        getStrategyAccountSnapshot: () => Object.freeze({ ...accountSnapshot }),
        setAccountSnapshot(next) { accountSnapshot = { ...next }; }
    };
}

class LoggingStrategy extends Strategy {
    constructor() {
        super({
            id: "bt2-s3-logging",
            name: "BT2S3Logging",
            symbols: ["EURUSD"],
            timeframe: "1m",
            lookback: 2
        });
        this.startCount = 0;
        this.stopCount = 0;
    }

    onStart() {
        this.startCount += 1;
        this.log.info("strategy started");
    }

    onBar(ctx, packet) {
        this.log.debug(`processing ${packet.time}`);
        if (packet.time === 1000) {
            return this.entryLong({ symbol: "EURUSD", quantity: 1, price: packet.close });
        }
        return null;
    }

    onStop() {
        this.stopCount += 1;
    }
}

function portsFor({ strategyPort, bars, signal }) {
    return {
        dataset: {
            async open() {
                return {
                    async *chunks() {
                        const chunk = { length: bars.length };
                        for (const field of ["time", "open", "high", "low", "close", "volume"]) {
                            chunk[field] = Float64Array.from(bars, (item) => item[field]);
                        }
                        yield chunk;
                    }
                };
            }
        },
        strategy: strategyPort,
        broker: {
            async create() {
                return {
                    async onBar() {},
                    async execute() {},
                    async getEquity() { return 1000; },
                    async getTrades() { return []; },
                    async destroy() {}
                };
            }
        },
        report: {
            async begin() {
                return { async commit() { return []; } };
            }
        },
        progress: { async emit() {} }
    };
}

function spec() {
    return {
        strategy: { id: "bt2-s3-logging", sourceHash: PIN },
        market: { symbol: "EURUSD", timeframe: "1m", barsPerYear: 525600 },
        data: { kind: "dataset", datasetRef: { id: "d1", contentHash: "b".repeat(64) } },
        account: { initialCapital: 1000 },
        costs: { commissionPct: 0, slippageBps: 0, spread: 0 },
        limits: { maxBars: 10, maxBytes: 1000, batchSize: 500, barBudgetMs: 10000, barBudgetStrikes: 5 }
    };
}

describe("package strategy port (BT-2 S3)", () => {
    test("attaches only a safe account snapshot, relays logs and tears down exactly once", async () => {
        const instance = new LoggingStrategy();
        const originalLog = instance.log;
        const broker = runtimeBroker();
        const relayed = [];
        const port = createStrategyPort({
            loadStrategy: async () => ({ instance, sourceHash: PIN, symbol: "EURUSD" }),
            relayLog: (entry, context) => relayed.push({ ...entry, ...context })
        });

        const adapter = await port.load(
            { id: "bt2-s3-logging", sourceHash: PIN },
            { market: { symbol: "EURUSD" }, broker, runtimeId: "bt2-s3-runtime" }
        );

        expect(instance.env).toMatchObject({
            mode: "BACKTEST",
            isBacktest: true,
            runtimeId: "bt2-s3-runtime",
            symbol: "EURUSD"
        });
        expect(instance).not.toHaveProperty("_brokerRef");
        expect(instance.getAccountSnapshot()).toEqual({ balance: 1000, equity: 1000 });

        broker.setAccountSnapshot({ balance: 1000, equity: 1200 });
        const intent = adapter.evaluateBar(bar(1000));
        expect(instance.getAccountSnapshot()).toEqual({ balance: 1000, equity: 1200 });
        expect(intent).toMatchObject({ intent: "ENTER", side: "long", quantity: 1, symbol: "EURUSD" });
        expect(instance.startCount).toBe(1);
        expect(instance.stopCount).toBe(0);

        // A second bar must not re-run onStart.
        adapter.evaluateBar(bar(2000));
        expect(instance.startCount).toBe(1);

        expect(adapter.getLogs().map((entry) => entry.message)).toEqual(
            expect.arrayContaining(["strategy started", "processing 1000", "processing 2000"])
        );
        expect(relayed.every((entry) => entry.runtimeId === "bt2-s3-runtime" && entry.symbol === "EURUSD")).toBe(true);

        await adapter.destroy();
        await adapter.destroy();
        expect(instance.stopCount).toBe(1);
        expect(instance.log).toBe(originalLog);
    });

    test("preserves legacy same-bar flip ordering for a real Strategy", async () => {
        class FlipStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-s3-flip", name: "BT2S3Flip", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
            }
            onBar(ctx, packet) {
                if (packet.time === 1000) return this.entryLong({ symbol: "EURUSD", quantity: 1, price: packet.close });
                if (packet.time === 2000) return this.flipToShort({ symbol: "EURUSD", quantity: 2, price: packet.close });
                return null;
            }
        }

        const instance = new FlipStrategy();
        const port = createStrategyPort({
            loadStrategy: async () => ({ instance, sourceHash: PIN, symbol: "EURUSD" })
        });
        const adapter = await port.load(
            { id: "bt2-s3-flip", sourceHash: PIN },
            { market: { symbol: "EURUSD" }, broker: runtimeBroker() }
        );

        expect(adapter.evaluateBar(bar(1000)).intent).toBe("ENTER");
        const intents = adapter.evaluateBar(bar(2000));
        expect(intents.map((intent) => intent.intent)).toEqual(["EXIT", "ENTER"]);
        expect(intents[1]).toMatchObject({ side: "short", quantity: 2 });
        expect(instance._flipNext).toBeNull();
    });

    test("fails closed when the loader resolves a different source than the pin", async () => {
        const instance = new LoggingStrategy();
        const port = createStrategyPort({
            loadStrategy: async () => ({ instance, sourceHash: sha256Hex("different") })
        });

        await expect(port.load(
            { id: "bt2-s3-logging", sourceHash: PIN },
            { market: { symbol: "EURUSD" }, broker: runtimeBroker() }
        )).rejects.toMatchObject({ code: "STRATEGY_PIN_MISMATCH" });
        expect(instance.stopCount).toBe(0);
    });

    test("runs onStop exactly once after a successful package run", async () => {
        const instance = new LoggingStrategy();
        let created;
        const strategyPort = createStrategyPort({
            loadStrategy: async () => {
                created = instance;
                return { instance, sourceHash: PIN, symbol: "EURUSD" };
            }
        });

        const result = await runBacktest(spec(), portsFor({
            strategyPort,
            bars: [bar(1000), bar(2000)]
        }));

        expect(result.status).toBe("SUCCEEDED");
        expect(created).toBe(instance);
        expect(instance.startCount).toBe(1);
        expect(instance.stopCount).toBe(1);
    });

    test("runs onStop exactly once when strategy evaluation fails", async () => {
        class ThrowingStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-s3-throw", name: "BT2S3Throw", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
                this.stopCount = 0;
            }
            onBar(ctx, packet) {
                if (packet.time === 1000) throw new Error("boom");
                return null;
            }
            onStop() {
                this.stopCount += 1;
            }
        }

        const instance = new ThrowingStrategy();
        const strategyPort = createStrategyPort({
            loadStrategy: async () => ({ instance, sourceHash: PIN, symbol: "EURUSD" })
        });

        await expect(runBacktest(spec(), portsFor({
            strategyPort,
            bars: [bar(1000), bar(2000)]
        }))).rejects.toMatchObject({ code: "STRATEGY_ERROR" });
        expect(instance.stopCount).toBe(1);
    });

    test("runs onStop exactly once when the run is cancelled mid-simulation", async () => {
        const controller = new AbortController();
        class CancellingStrategy extends Strategy {
            constructor() {
                super({ id: "bt2-s3-cancel", name: "BT2S3Cancel", symbols: ["EURUSD"], timeframe: "1m", lookback: 2 });
                this.stopCount = 0;
            }
            onBar(ctx, packet) {
                if (packet.time === 1000) controller.abort();
                return null;
            }
            onStop() {
                this.stopCount += 1;
            }
        }

        const instance = new CancellingStrategy();
        const strategyPort = createStrategyPort({
            loadStrategy: async () => ({ instance, sourceHash: PIN, symbol: "EURUSD" })
        });

        await expect(runBacktest(spec(), portsFor({
            strategyPort,
            bars: [bar(1000), bar(2000)]
        }), { signal: controller.signal })).rejects.toMatchObject({ code: "CANCELLED" });
        expect(instance.stopCount).toBe(1);
    });

    test("database loader verifies the stored script hash and resolves params", async () => {
        const instance = new LoggingStrategy();
        const fromDb = {
            name: "scoped__pinned",
            script_body: SOURCE,
            script_hash: PIN,
            runtime_params: { riskPct: 1 }
        };
        const queries = [];
        const resolveCalls = [];

        const loadStrategy = createDbStrategyLoader({
            db: {
                async query(sql, params) {
                    queries.push({ sql, params });
                    return { rows: [fromDb] };
                }
            },
            instantiateFromSource: async () => instance,
            resolveParams: (schema, saved, overrides) => {
                resolveCalls.push({ schema, saved, overrides });
                return { params: { riskPct: 2 }, provenance: {}, errors: [], warnings: [] };
            },
            bindSymbol,
            rescopeStrategy
        });

        const loaded = await loadStrategy(
            { id: "scoped__pinned", sourceHash: PIN, params: { riskPct: 3 } },
            { market: { symbol: "EURUSD" } }
        );

        expect(queries[0].params).toEqual(["scoped__pinned"]);
        expect(resolveCalls[0].saved).toEqual({ riskPct: 1 });
        expect(resolveCalls[0].overrides).toEqual({ riskPct: 3 });
        expect(instance.params.riskPct).toBe(2);
        expect(loaded).toMatchObject({ sourceHash: PIN, strategyName: "scoped__pinned", symbol: "EURUSD" });
        expect(instance.symbols).toEqual(["EURUSD"]);
    });

    test("database loader fails closed on stale source and invalid params", async () => {
        const instance = new LoggingStrategy();
        let row = {
            name: "pinned",
            script_body: SOURCE,
            script_hash: PIN,
            runtime_params: {}
        };
        const loadStrategy = createDbStrategyLoader({
            db: { async query() { return { rows: [row] }; } },
            instantiateFromSource: async () => instance,
            resolveParams: () => ({ params: {}, provenance: {}, errors: [], warnings: [] }),
            bindSymbol,
            rescopeStrategy
        });

        await expect(loadStrategy(
            { id: "pinned", sourceHash: sha256Hex("newer source") },
            { market: { symbol: "EURUSD" } }
        )).rejects.toMatchObject({ code: "STRATEGY_PIN_MISMATCH" });

        row = { ...row, script_hash: sha256Hex("tampered column") };
        await expect(loadStrategy(
            { id: "pinned", sourceHash: PIN },
            { market: { symbol: "EURUSD" } }
        )).rejects.toMatchObject({ code: "STRATEGY_PIN_MISMATCH" });

        const invalidParamsLoader = createDbStrategyLoader({
            db: { async query() { return { rows: [{ ...row, script_hash: PIN }] }; } },
            instantiateFromSource: async () => instance,
            resolveParams: () => ({ params: {}, provenance: {}, errors: [{ code: "PARAM_REQUIRED" }], warnings: [] }),
            bindSymbol,
            rescopeStrategy
        });
        await expect(invalidParamsLoader(
            { id: "pinned", sourceHash: PIN },
            { market: { symbol: "EURUSD" } }
        )).rejects.toMatchObject({ code: "STRATEGY_PARAMS_INVALID" });
    });

    test("database loader rejects unpinned requests without querying", async () => {
        const query = jest.fn();
        const loadStrategy = createDbStrategyLoader({
            db: { query },
            instantiateFromSource: async () => new LoggingStrategy(),
            resolveParams: () => ({ params: {}, errors: [] }),
            bindSymbol,
            rescopeStrategy
        });

        await expect(loadStrategy({ id: "pinned" }, { market: { symbol: "EURUSD" } }))
            .rejects.toMatchObject({ code: "STRATEGY_PIN_REQUIRED" });
        expect(query).not.toHaveBeenCalled();
    });
});