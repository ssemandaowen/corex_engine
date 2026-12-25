"use strict";

const {
    ERROR_CODES,
    buildLeveragedTradeSettlement,
    createPostedJournal,
    deriveLotsFromJournals,
} = require("../index");

const BOOK = {
    bookId: "book:paper:leveraged",
    userId: "user-paper-test",
    tradingAccountId: "cx_pap_leveraged_test",
    mode: "PAPER",
    functionalCurrency: "USD",
};

const INSTRUMENT = {
    instrumentId: "fx:EURUSD",
    symbol: "EURUSD",
    assetClass: "FX",
    baseCurrency: "EUR",
    quoteCurrency: "USD",
    settlementCurrency: "USD",
    quantityPrecision: 4,
    pricePrecision: 5,
    contractSize: "100000",
    initialMarginRate: "0.02",
    maintenanceMarginRate: "0.01",
    venue: "COREX_PAPER_SIMULATED_VENUE",
    marginScheduleId: "COREX_PAPER_FX_V1",
};

const ACCOUNTS = {
    inventoryAccountId: "acct:inventory:eur",
    positionClearingAccountId: "acct:clearing:eur",
    cashQuoteAccountId: "acct:cash:usd",
    realizedPnlAccountId: "acct:pnl:usd",
    feesAccountId: "acct:fees:usd",
    cashFeeAccountId: "acct:fee-cash:usd",
};

function post(settlement, eventId, index) {
    return createPostedJournal({
        book: BOOK,
        eventType: "TRADE_FILL",
        source: { system: "PAPER", eventId },
        executionId: "execution-" + eventId,
        eventTime: "2026-12-24T09:00:00.000Z",
        receivedAt: "2026-12-24T09:00:01.000Z",
        lines: settlement.journalLines,
    }, {
        journalId: "journal-" + index,
        postedAt: "2026-12-24T09:00:02.000Z",
    });
}

describe("leveraged PAPER settlement", () => {
    test("opens a long position without debiting quote notional from cash", () => {
        const settlement = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "BUY", quantity: "1", price: "1.1",
            sourceEventId: "fill-open-long", eventTime: "2026-12-24T09:00:00.000Z", accounts: ACCOUNTS,
        });
        expect(settlement.openingQuantity).toBe("1");
        expect(settlement.closingQuantity).toBe("0");
        expect(settlement.journalLines).toHaveLength(2);
        expect(settlement.journalLines.map((line) => line.direction)).toEqual(["DEBIT", "CREDIT"]);
        expect(settlement.journalLines.every((line) => line.currency === "EUR" && line.amount === "100000")).toBe(true);
        expect(settlement.journalLines.every((line) => line.quoteCurrency === "USD" && line.positionSide === "LONG")).toBe(true);
        const journal = post(settlement, "fill-open-long", 1);
        const lots = deriveLotsFromJournals({ journals: [journal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        expect(lots).toMatchObject([{ side: "LONG", quantity: "1", remainingQuantity: "1", unitCost: "1.1" }]);
    });

    test("closes part of a long, realizes quote-currency PnL and books commission separately", () => {
        const opened = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "BUY", quantity: "1", price: "1.1",
            sourceEventId: "fill-open", eventTime: "2026-12-24T09:00:00.000Z", accounts: ACCOUNTS,
        });
        const openingJournal = post(opened, "fill-open", 1);
        const lots = deriveLotsFromJournals({ journals: [openingJournal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        const closed = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "SELL", quantity: "0.4", price: "1.2",
            commission: "2", openLots: lots, sourceEventId: "fill-close",
            eventTime: "2026-12-24T09:01:00.000Z", accounts: ACCOUNTS,
        });
        expect(closed.realizedPnL).toBe("4000");
        expect(closed.closingQuantity).toBe("0.4");
        expect(closed.openingQuantity).toBe("0");
        expect(closed.journalLines).toEqual(expect.arrayContaining([
            expect.objectContaining({ ledgerAccountId: ACCOUNTS.cashQuoteAccountId, direction: "DEBIT", amount: "4000", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: ACCOUNTS.realizedPnlAccountId, direction: "CREDIT", amount: "4000", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: ACCOUNTS.feesAccountId, direction: "DEBIT", amount: "2", currency: "USD" }),
            expect.objectContaining({ ledgerAccountId: ACCOUNTS.cashFeeAccountId, direction: "CREDIT", amount: "2", currency: "USD" }),
        ]));
        const closeJournal = post(closed, "fill-close", 2);
        const remaining = deriveLotsFromJournals({ journals: [openingJournal, closeJournal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        expect(remaining).toMatchObject([{ side: "LONG", quantity: "1", remainingQuantity: "0.6", unitCost: "1.1" }]);
    });

    test("opens and closes shorts with the correct inverse PnL direction", () => {
        const opened = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "SELL", quantity: "1", price: "1.1",
            sourceEventId: "fill-open-short", eventTime: "2026-12-24T09:00:00.000Z", accounts: ACCOUNTS,
        });
        expect(opened.journalLines[0].direction).toBe("CREDIT");
        const openingJournal = post(opened, "fill-open-short", 1);
        const lots = deriveLotsFromJournals({ journals: [openingJournal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        expect(lots[0].side).toBe("SHORT");
        const closed = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "BUY", quantity: "1", price: "1.0",
            openLots: lots, sourceEventId: "fill-close-short",
            eventTime: "2026-12-24T09:01:00.000Z", accounts: ACCOUNTS,
        });
        expect(closed.realizedPnL).toBe("10000");
        expect(closed.openingQuantity).toBe("0");
    });

    test("reverses a net position by closing the old side before opening the remainder", () => {
        const opened = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "BUY", quantity: "1", price: "1.1",
            sourceEventId: "fill-long", eventTime: "2026-12-24T09:00:00.000Z", accounts: ACCOUNTS,
        });
        const openingJournal = post(opened, "fill-long", 1);
        const lots = deriveLotsFromJournals({ journals: [openingJournal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        const reversal = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "SELL", quantity: "1.5", price: "1.0",
            openLots: lots, sourceEventId: "fill-reversal",
            eventTime: "2026-12-24T09:01:00.000Z", accounts: ACCOUNTS,
        });
        expect(reversal.closingQuantity).toBe("1");
        expect(reversal.openingQuantity).toBe("0.5");
        expect(reversal.openedLot.side).toBe("SHORT");
        expect(reversal.closeAllocations).toHaveLength(1);
    });

    test("hedging mode preserves opposite positions and requires a position id for reduction", () => {
        const long = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "BUY", quantity: "1", price: "1.1",
            positionMode: "HEDGING", sourceEventId: "hedge-long",
            eventTime: "2026-12-24T09:00:00.000Z", accounts: ACCOUNTS,
        });
        const longJournal = post(long, "hedge-long", 1);
        const lots = deriveLotsFromJournals({ journals: [longJournal], inventoryAccountId: ACCOUNTS.inventoryAccountId });
        const short = buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "SELL", quantity: "1", price: "1.1",
            positionMode: "HEDGING", openLots: lots, sourceEventId: "hedge-short",
            eventTime: "2026-12-24T09:01:00.000Z", accounts: ACCOUNTS,
        });
        expect(short.openingQuantity).toBe("1");
        expect(short.closingQuantity).toBe("0");
        expect(short.openedLot.side).toBe("SHORT");
        expect(() => buildLeveragedTradeSettlement({
            instrument: INSTRUMENT, side: "SELL", quantity: "0.5", price: "1.1",
            positionMode: "HEDGING", reduceOnly: true, openLots: lots,
            sourceEventId: "hedge-reduce", eventTime: "2026-12-24T09:02:00.000Z", accounts: ACCOUNTS,
        })).toThrow(expect.objectContaining({ code: ERROR_CODES.REDUCE_ONLY_VIOLATION }));
    });
});