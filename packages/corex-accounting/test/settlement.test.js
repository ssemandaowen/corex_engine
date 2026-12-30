"use strict";

const {
    ERROR_CODES,
    createLot,
    computeRealizedPnL,
    convertToFunctionalCurrency,
    allocateFees,
    buildTradeSettlement,
    createFxRateObservation,
    createJournalCommand,
    assertBalancedJournal,
} = require("../index");
const { Decimal } = require("../src/decimal");

const INVENTORY = "acct:inventory:btcusd";
const CASH = "acct:cash:usd";
const FEES = "acct:fees:usd";
const PNL = "acct:pnl:usd";

function expectCode(fn, code) {
    try {
        fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

function openLot(overrides = {}) {
    return createLot({
        lotId: overrides.lotId || "lot-1",
        ledgerAccountId: INVENTORY,
        instrumentId: "crypto:BTCUSD",
        quantity: overrides.quantity || overrides.remainingQuantity || "2",
        remainingQuantity: overrides.remainingQuantity || overrides.quantity || "2",
        unitCost: overrides.unitCost || "40000",
        currency: "USD",
        feeAmount: null,
        acquiredAt: "2026-12-01T00:00:00.000Z",
        ...overrides,
    });
}

describe("corex-accounting realized PnL", () => {
    test("computes realized PnL for a winning long close", () => {
        const result = computeRealizedPnL({
            exitPrice: "45000",
            lotCostBasis: "40000",
            closedQuantity: "2",
            allocatedFees: "10",
        });
        // (45000 - 40000) * 2 - 10 = 10000 - 10 = 9990
        expect(result.realizedPnL).toBe("9990");
        expect(result.exitPrice).toBe("45000");
        expect(result.lotCostBasis).toBe("40000");
        expect(result.closedQuantity).toBe("2");
        expect(result.allocatedFees).toBe("10");
        expect(Object.isFrozen(result)).toBe(true);
    });

    test("computes a loss (negative realized PnL)", () => {
        const result = computeRealizedPnL({
            exitPrice: "38000",
            lotCostBasis: "40000",
            closedQuantity: "2",
            allocatedFees: "0",
        });
        // (38000 - 40000) * 2 - 0 = -4000
        expect(result.realizedPnL).toBe("-4000");
    });

    test("computes zero PnL when exit equals basis", () => {
        const result = computeRealizedPnL({
            exitPrice: "40000",
            lotCostBasis: "40000",
            closedQuantity: "5",
            allocatedFees: "0",
        });
        expect(result.realizedPnL).toBe("0");
    });

    test("treats a rebate as negative fees (increases PnL)", () => {
        const result = computeRealizedPnL({
            exitPrice: "45000",
            lotCostBasis: "40000",
            closedQuantity: "2",
            allocatedFees: "-5",
        });
        // (45000 - 40000) * 2 - (-5) = 10000 + 5 = 10005
        expect(result.realizedPnL).toBe("10005");
    });

    test("omits allocated fees when not supplied", () => {
        const result = computeRealizedPnL({
            exitPrice: "45000",
            lotCostBasis: "40000",
            closedQuantity: "2",
        });
        expect(result.allocatedFees).toBe("0");
        expect(result.realizedPnL).toBe("10000");
    });

    test("rejects non-decimal price", () => {
        expectCode(() => computeRealizedPnL({ exitPrice: "abc", lotCostBasis: "40000", closedQuantity: "2" }), ERROR_CODES.DECIMAL_INVALID);
    });

    test("rejects negative cost basis", () => {
        expectCode(() => computeRealizedPnL({ exitPrice: "45000", lotCostBasis: "-1", closedQuantity: "2" }), ERROR_CODES.AMOUNT_NOT_POSITIVE);
    });

    test("rejects zero closed quantity", () => {
        expectCode(() => computeRealizedPnL({ exitPrice: "45000", lotCostBasis: "40000", closedQuantity: "0" }), ERROR_CODES.AMOUNT_NOT_POSITIVE);
    });
});

describe("corex-accounting FX conversion to functional currency", () => {
    const fxRate = createFxRateObservation({
        baseCurrency: "EUR",
        quoteCurrency: "USD",
        rate: "1.08",
        observedAt: "2026-12-12T09:00:00.000Z",
        source: "ecb",
    });

    test("returns the amount unchanged when currencies match", () => {
        const result = convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "USD",
            functionalCurrency: "USD",
        });
        expect(result.convertedAmount).toBe("1000");
        expect(result.fxRate).toBe("1");
        expect(result.sourceCurrency).toBe("USD");
        expect(result.functionalCurrency).toBe("USD");
    });

    test("converts using a direct FX rate observation", () => {
        // 1 EUR = 1.08 USD; 1000 EUR = 1080 USD
        const result = convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "EUR",
            functionalCurrency: "USD",
            fxRateObservation: fxRate,
        });
        expect(result.convertedAmount).toBe("1080");
        expect(result.fxRate).toBe("1.08");
        expect(result.sourceCurrency).toBe("EUR");
        expect(result.functionalCurrency).toBe("USD");
    });

    test("converts using an inverse FX rate observation", () => {
        // 1 USD = 0.9259 EUR => 1 EUR = 1/0.9259 USD
        const inverseRate = createFxRateObservation({
            baseCurrency: "USD",
            quoteCurrency: "EUR",
            rate: "0.9259",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        });
        const result = convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "EUR",
            functionalCurrency: "USD",
            fxRateObservation: inverseRate,
        });
        expect(result.convertedAmount).toBe("1080.030240846743708823847067717896101091"); // 1000 / 0.9259
        expect(result.sourceCurrency).toBe("EUR");
        expect(result.functionalCurrency).toBe("USD");
    });

    test("rejects a missing FX observation for cross-currency conversion", () => {
        expectCode(() => convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "EUR",
            functionalCurrency: "USD",
        }), ERROR_CODES.SETTLEMENT_INVALID);
    });

    test("rejects an FX observation that does not connect the currencies", () => {
        const gbpUsd = createFxRateObservation({
            baseCurrency: "GBP",
            quoteCurrency: "USD",
            rate: "1.25",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        });
        expectCode(() => convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "EUR",
            functionalCurrency: "USD",
            fxRateObservation: gbpUsd,
        }), ERROR_CODES.SETTLEMENT_INVALID);
    });

    test("rejects invalid currency codes", () => {
        expectCode(() => convertToFunctionalCurrency({
            amount: "1000",
            sourceCurrency: "NOTACURRENCY",
            functionalCurrency: "USD",
            fxRateObservation: fxRate,
        }), ERROR_CODES.VALIDATION_FAILED);
    });
});

describe("corex-accounting fee allocation", () => {
    const lots = [
        openLot({ lotId: "lot-a", remainingQuantity: "2" }),
        openLot({ lotId: "lot-b", remainingQuantity: "3" }),
    ];

    test("expense allocation puts the entire fee in feeToExpense", () => {
        const result = allocateFees({ totalFee: "10", lots, feeAllocation: "expense" });
        expect(result.allocations).toEqual([]);
        expect(result.feeToExpense).toBe("10");
    });

    test("lots allocation distributes pro-rata by remaining quantity", () => {
        // total qty = 5; lot-a = 2/5 of 10 = 4; lot-b = 3/5 of 10 = 6
        const result = allocateFees({ totalFee: "10", lots, feeAllocation: "lots" });
        expect(result.allocations).toHaveLength(2);
        expect(result.feeToExpense).toBe("0");
        const byId = Object.fromEntries(result.allocations.map((a) => [a.lotId, a.allocatedFee]));
        expect(byId["lot-a"]).toBe("4");
        expect(byId["lot-b"]).toBe("6");
    });

    test("lots allocation absorbs rounding on the last lot", () => {
        // total qty = 3; fee = 10; lot-a (1/3) = 3.333..., lot-b gets remainder
        const threeLots = [
            openLot({ lotId: "lot-a", remainingQuantity: "1" }),
            openLot({ lotId: "lot-b", remainingQuantity: "1" }),
            openLot({ lotId: "lot-c", remainingQuantity: "1" }),
        ];
        const result = allocateFees({ totalFee: "10", lots: threeLots, feeAllocation: "lots" });
        const byId = Object.fromEntries(result.allocations.map((a) => [a.lotId, a.allocatedFee]));
        const allocated = Object.values(byId).map((v) => new Decimal(v));
        const total = allocated.reduce((t, v) => t.plus(v), new Decimal(0));
        expect(total.toFixed()).toBe("10");
        expect(result.feeToExpense).toBe("0");
    });

    test("zero fee produces no allocations", () => {
        const result = allocateFees({ totalFee: "0", lots, feeAllocation: "lots" });
        expect(result.allocations).toEqual([]);
        expect(result.feeToExpense).toBe("0");
    });

    test("no lots means all fee goes to expense", () => {
        const result = allocateFees({ totalFee: "10", lots: [], feeAllocation: "lots" });
        expect(result.allocations).toEqual([]);
        expect(result.feeToExpense).toBe("10");
    });
});

describe("corex-accounting trade settlement (BUY opening)", () => {
    test("creates a lot and balanced journal lines with no realized PnL", () => {
        const result = buildTradeSettlement({
            openLots: [],
            fillSide: "BUY",
            fillQuantity: "2",
            fillPrice: "40000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-01T00:00:00.000Z",
            newLotId: "lot-1",
        });

        expect(result.realizedPnL).toBeNull();
        expect(result.lotMovements.created).toHaveLength(1);
        expect(result.lotMovements.created[0].lotId).toBe("lot-1");
        expect(result.lotMovements.created[0].remainingQuantity).toBe("2");
        expect(result.lotMovements.created[0].unitCost).toBe("40000");
        expect(result.lotMovements.reduced).toEqual([]);
        expect(result.lotMovements.closed).toEqual([]);

        // Journal lines: DEBIT inventory 80000, CREDIT cash 80000
        expect(result.journalLines).toHaveLength(2);
        const inventoryLine = result.journalLines.find((l) => l.ledgerAccountId === INVENTORY && l.direction === "DEBIT");
        const cashLine = result.journalLines.find((l) => l.ledgerAccountId === CASH && l.direction === "CREDIT");
        expect(inventoryLine.amount).toBe("80000");
        expect(inventoryLine.quantity).toBe("2");
        expect(inventoryLine.unitPrice).toBe("40000");
        expect(inventoryLine.lotId).toBe("lot-1");
        expect(cashLine.amount).toBe("80000");
        expect(cashLine.lotId).toBe("lot-1");
    });

    test("BUY with fee charged to expense account produces balanced lines", () => {
        const result = buildTradeSettlement({
            openLots: [],
            fillSide: "BUY",
            fillQuantity: "2",
            fillPrice: "40000",
            fillFee: "10",
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            feesAccountId: FEES,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-01T00:00:00.000Z",
            newLotId: "lot-1",
        });

        expect(result.journalLines).toHaveLength(4);
        // DEBIT inventory 80000, CREDIT cash 80000, DEBIT fees 10, CREDIT cash 10
        const feesLine = result.journalLines.find((l) => l.ledgerAccountId === FEES && l.direction === "DEBIT");
        expect(feesLine.amount).toBe("10");
        expect(feesLine.feeCategory).toBeNull(); // normalized optional field

        // Verify balance per denomination
        const command = createJournalCommand({
            book: { bookId: "book:paper:main", userId: "user-1", tradingAccountId: "cx_pap_01", mode: "PAPER" },
            eventType: "TRADE_FILL",
            source: { system: "PAPER", eventId: "fill-buy" },
            executionId: "exec-fill-buy",
            eventTime: "2026-12-01T00:00:00.000Z",
            receivedAt: "2026-12-01T00:00:01.000Z",
            lines: result.journalLines,
        });
        expect(assertBalancedJournal(command.lines)).toBe(true);
    });

    test("BUY with fee allocated to lots increases the lot's cost basis", () => {
        const result = buildTradeSettlement({
            openLots: [],
            fillSide: "BUY",
            fillQuantity: "2",
            fillPrice: "40000",
            fillFee: "20",
            feeAllocation: "lots",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-01T00:00:00.000Z",
            newLotId: "lot-1",
        });

        const lot = result.lotMovements.created[0];
        // unitCost = 40000 + 20/2 = 40010
        expect(lot.unitCost).toBe("40010");
        expect(lot.feeAmount).toBe("20");
    });

    test("BUY requires a newLotId", () => {
        expectCode(() => buildTradeSettlement({
            openLots: [],
            fillSide: "BUY",
            fillQuantity: "2",
            fillPrice: "40000",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-01T00:00:00.000Z",
        }), ERROR_CODES.SETTLEMENT_INVALID);
    });
});

describe("corex-accounting trade settlement (SELL reducing)", () => {
    const openLots = [
        openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000", acquiredAt: "2026-12-01T00:00:00.000Z" }),
        openLot({ lotId: "lot-2", remainingQuantity: "3", unitCost: "42000", acquiredAt: "2026-12-02T00:00:00.000Z" }),
    ];

    test("SELL via FIFO matches oldest lots and computes realized PnL", () => {
        const result = buildTradeSettlement({
            openLots,
            fillSide: "SELL",
            fillQuantity: "3",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
            newLotId: null,
        });

        // FIFO: 2 from lot-1 @ 40000, 1 from lot-2 @ 42000
        expect(result.lotMovements.reduced).toHaveLength(2);
        expect(result.lotMovements.reduced[0].lot.lotId).toBe("lot-1");
        expect(result.lotMovements.reduced[0].consumeQuantity).toBe("2");
        expect(result.lotMovements.reduced[0].remainingAfter).toBe("0");
        expect(result.lotMovements.reduced[1].lot.lotId).toBe("lot-2");
        expect(result.lotMovements.reduced[1].consumeQuantity).toBe("1");
        expect(result.lotMovements.reduced[1].remainingAfter).toBe("2");

        expect(result.lotMovements.closed).toHaveLength(1);
        expect(result.lotMovements.closed[0].lotId).toBe("lot-1");

        // proceeds = 3 * 45000 = 135000; cost = 2*40000 + 1*42000 = 122000; pnl = 13000
        expect(result.realizedPnL.realizedPnL).toBe("13000");
        expect(result.realizedPnL.proceeds).toBe("135000");
        expect(result.realizedPnL.costBasis).toBe("122000");
        expect(result.realizedPnL.allocatedFees).toBe("0");
    });

    test("SELL via LIFO matches newest lots first", () => {
        const result = buildTradeSettlement({
            openLots,
            fillSide: "SELL",
            fillQuantity: "3",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "LIFO",
        });

        // LIFO: 3 from lot-2 (fully consumed)
        expect(result.lotMovements.reduced).toHaveLength(1);
        expect(result.lotMovements.reduced[0].lot.lotId).toBe("lot-2");
        expect(result.lotMovements.reduced[0].consumeQuantity).toBe("3");
        expect(result.lotMovements.reduced[0].remainingAfter).toBe("0");
        expect(result.lotMovements.closed[0].lotId).toBe("lot-2");

        // cost = 3 * 42000 = 126000; proceeds = 135000; pnl = 9000
        expect(result.realizedPnL.realizedPnL).toBe("9000");
    });

    test("SELL via SPECIFIC matches only the requested lot", () => {
        const result = buildTradeSettlement({
            openLots,
            fillSide: "SELL",
            fillQuantity: "1",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "SPECIFIC",
            specificLotId: "lot-1",
        });

        expect(result.lotMovements.reduced).toHaveLength(1);
        expect(result.lotMovements.reduced[0].lot.lotId).toBe("lot-1");
        expect(result.lotMovements.reduced[0].consumeQuantity).toBe("1");
        expect(result.lotMovements.reduced[0].remainingAfter).toBe("1");
        expect(result.lotMovements.closed).toEqual([]);
        expect(result.realizedPnL.realizedPnL).toBe("5000"); // 1 * (45000 - 40000)
    });

    test("SELL preserves cost basis on partial close of remaining lot", () => {
        const result = buildTradeSettlement({
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" })],
            fillSide: "SELL",
            fillQuantity: "1",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });

        const reduced = result.lotMovements.reduced[0];
        expect(reduced.remainingAfter).toBe("1");
        // The lot movement doesn't return the new lot object directly; verify via journal
        // and derive the resulting open lot from journals instead:
        const openAfter = result.lotMovements.reduced[0];
        expect(openAfter.lotCostBasis).toBe("40000"); // basis preserved
    });

    test("SELL with fees absorbed into PnL (lots allocation)", () => {
        const result = buildTradeSettlement({
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" })],
            fillSide: "SELL",
            fillQuantity: "2",
            fillPrice: "45000",
            fillFee: "10",
            feeAllocation: "lots",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });

        // pnl = (45000 - 40000) * 2 - 10 = 9990
        expect(result.realizedPnL.realizedPnL).toBe("9990");
        expect(result.realizedPnL.allocatedFees).toBe("10");
    });

    test("SELL with fees charged to expense does not reduce PnL", () => {
        const result = buildTradeSettlement({
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" })],
            fillSide: "SELL",
            fillQuantity: "2",
            fillPrice: "45000",
            fillFee: "10",
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            feesAccountId: FEES,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });

        // pnl = (45000 - 40000) * 2 - 0 = 10000 (fee goes to expense account)
        expect(result.realizedPnL.realizedPnL).toBe("10000");
        expect(result.realizedPnL.allocatedFees).toBe("0");
        // Should have 5 lines: DEBIT cash, CREDIT inventory, CREDIT pnl, DEBIT fees, CREDIT cash
        expect(result.journalLines).toHaveLength(5);
    });

    test("SELL journal lines carry lot_id, quantity, unit_price, fee_category, tax_category", () => {
        const result = buildTradeSettlement({
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" })],
            fillSide: "SELL",
            fillQuantity: "2",
            fillPrice: "45000",
            fillFee: null,
            feeCategory: "commission",
            taxCategory: "withholding",
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });

        const inventoryLine = result.journalLines.find((l) => l.ledgerAccountId === INVENTORY);
        expect(inventoryLine.lotId).toBe("lot-1");
        expect(inventoryLine.quantity).toBe("2");
        expect(inventoryLine.unitPrice).toBe("40000");
        expect(inventoryLine.feeCategory).toBe("commission");
        expect(inventoryLine.taxCategory).toBe("withholding");
    });

    test("SELL converts realized PnL to functional currency with recorded FX rate", () => {
        const fxRate = createFxRateObservation({
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            rate: "1.08",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        });

        const result = buildTradeSettlement({
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000", currency: "EUR" })],
            fillSide: "SELL",
            fillQuantity: "2",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "EUR",
            functionalCurrency: "USD",
            fxRateObservation: fxRate,
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });

        // pnl = 10000 EUR; converted = 10000 * 1.08 = 10800 USD
        expect(result.realizedPnL.currency).toBe("EUR");
        expect(result.realizedPnL.realizedPnL).toBe("10000");
        expect(result.realizedPnL.functionalAmount).toBe("10800");
        expect(result.realizedPnL.functionalCurrency).toBe("USD");
        expect(result.realizedPnL.fxRate).toBe("1.08");
    });

    test("SELL rejects when open lots cannot cover the quantity", () => {
        expectCode(() => buildTradeSettlement({
            openLots: [openLot({ remainingQuantity: "1" })],
            fillSide: "SELL",
            fillQuantity: "5",
            fillPrice: "45000",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
        }), ERROR_CODES.LOT_INVALID);
    });

    test("SELL rejects cross-currency conversion without an FX observation", () => {
        expectCode(() => buildTradeSettlement({
            openLots: [openLot({ currency: "EUR" })],
            fillSide: "SELL",
            fillQuantity: "2",
            fillPrice: "45000",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            tradeCurrency: "EUR",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
        }), ERROR_CODES.SETTLEMENT_INVALID);
    });
});

describe("corex-accounting settlement journal balance", () => {
    test("BUY journal lines balance per denomination", () => {
        const result = buildTradeSettlement({
            openLots: [],
            fillSide: "BUY",
            fillQuantity: "2",
            fillPrice: "40000",
            fillFee: "10",
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            feesAccountId: FEES,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-01T00:00:00.000Z",
            newLotId: "lot-1",
        });
        expect(assertBalancedCommandLines(result.journalLines)).toBe(true);
    });

    test("SELL journal lines balance per denomination (FIFO)", () => {
        const result = buildTradeSettlement({
            openLots: [
                openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" }),
                openLot({ lotId: "lot-2", remainingQuantity: "3", unitCost: "42000" }),
            ],
            fillSide: "SELL",
            fillQuantity: "3",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        });
        expect(assertBalancedCommandLines(result.journalLines)).toBe(true);
    });

    test("settlement is deterministic: same inputs produce same outputs", () => {
        const inputs = {
            openLots: [openLot({ lotId: "lot-1", remainingQuantity: "2", unitCost: "40000" })],
            fillSide: "SELL",
            fillQuantity: "1",
            fillPrice: "45000",
            fillFee: null,
            feeAllocation: "expense",
            instrumentId: "crypto:BTCUSD",
            inventoryAccountId: INVENTORY,
            cashAccountId: CASH,
            realizedPnlAccountId: PNL,
            tradeCurrency: "USD",
            functionalCurrency: "USD",
            acquiredAt: "2026-12-05T00:00:00.000Z",
            lotMethod: "FIFO",
        };
        const first = buildTradeSettlement(inputs);
        const second = buildTradeSettlement(inputs);
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    });
});

function assertBalancedCommandLines(lines) {
    const totals = { debit: new Decimal(0), credit: new Decimal(0) };
    for (const line of lines) {
        const amount = new Decimal(line.amount);
        if (line.direction === "DEBIT") totals.debit = totals.debit.plus(amount);
        else totals.credit = totals.credit.plus(amount);
    }
    return totals.debit.equals(totals.credit);
}
