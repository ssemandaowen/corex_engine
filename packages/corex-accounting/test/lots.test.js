"use strict";

const {
    ERROR_CODES,
    createLot,
    reduceLot,
    matchLots,
    deriveLotsFromJournals,
    sumRemainingQuantity,
    createPostedJournal,
} = require("../index");

const BOOK = {
    bookId: "book:paper:main",
    userId: "user-1",
    tradingAccountId: "cx_pap_01",
    mode: "PAPER",
};

const CLOCK = "2026-12-12T09:00:00.000Z";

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
    const quantity = overrides.quantity || overrides.remainingQuantity || "2";
    return {
        lotId: overrides.lotId || "lot-1",
        ledgerAccountId: "acct:inventory:btcusd",
        instrumentId: "crypto:BTCUSD",
        quantity,
        remainingQuantity: overrides.remainingQuantity || quantity,
        unitCost: overrides.unitCost || "40000",
        currency: "USD",
        feeAmount: null,
        acquiredAt: "2026-12-01T00:00:00.000Z",
        status: "OPEN",
        ...overrides,
    };
}

function journalLine(overrides = {}) {
    return {
        ledgerAccountId: "acct:inventory:btcusd",
        direction: "DEBIT",
        amount: "80000",
        currency: "USD",
        quantity: "2",
        unitPrice: "40000",
        lotId: "lot-1",
        instrumentId: "crypto:BTCUSD",
        ...overrides,
    };
}

function postedJournal(lines, overrides = {}) {
    const sourceEventId = overrides.sourceEventId || "fill-1";
    const balancedLines = lines.length === 1
        ? [
            lines[0],
            {
                ledgerAccountId: "acct:cash:usd",
                direction: lines[0].direction === "DEBIT" ? "CREDIT" : "DEBIT",
                amount: lines[0].amount,
                currency: "USD",
            },
        ]
        : lines.map((line) => ({
            ...line,
            instrumentId: line.instrumentId || "crypto:BTCUSD",
        }));
    return createPostedJournal(
        {
            book: BOOK,
            eventType: "TRADE_FILL",
            source: { system: "PAPER", eventId: sourceEventId },
            executionId: overrides.executionId || `exec-${sourceEventId}`,
            eventTime: overrides.eventTime || "2026-12-01T00:00:00.000Z",
            receivedAt: "2026-12-01T00:00:01.000Z",
            lines: balancedLines,
        },
        {
            journalId: overrides.journalId || "jrn-1",
            postedAt: CLOCK,
        }
    );
}

describe("corex-accounting lot reduction", () => {
    test("reduces remaining quantity and keeps status OPEN on partial close", () => {
        const lot = openLot({ remainingQuantity: "2" });
        const reduced = reduceLot(lot, "0.5");

        expect(reduced.remainingQuantity).toBe("1.5");
        expect(reduced.status).toBe("OPEN");
        expect(reduced.unitCost).toBe("40000"); // cost basis preserved
        expect(reduced.lotId).toBe("lot-1");
        expect(Object.isFrozen(reduced)).toBe(true);
    });

    test("marks a lot CLOSED when fully consumed", () => {
        const lot = openLot({ remainingQuantity: "2" });
        const reduced = reduceLot(lot, "2");

        expect(reduced.remainingQuantity).toBe("0");
        expect(reduced.status).toBe("CLOSED");
        expect(reduced.unitCost).toBe("40000"); // basis preserved even when closed
    });

    test("does not mutate the original lot", () => {
        const lot = openLot({ remainingQuantity: "2" });
        reduceLot(lot, "0.5");

        expect(lot.remainingQuantity).toBe("2");
        expect(lot.status).toBe("OPEN");
    });

    test("rejects zero consumeQuantity", () => {
        expectCode(() => reduceLot(openLot(), "0"), ERROR_CODES.AMOUNT_NOT_POSITIVE);
    });

    test("rejects consumeQuantity greater than remaining", () => {
        expectCode(() => reduceLot(openLot({ remainingQuantity: "2" }), "3"), ERROR_CODES.LOT_INVALID);
    });

    test("rejects non-decimal consumeQuantity", () => {
        expectCode(() => reduceLot(openLot(), "abc"), ERROR_CODES.DECIMAL_INVALID);
    });
});

describe("corex-accounting lot matching (FIFO/LIFO/SPECIFIC)", () => {
    const lots = [
        openLot({ lotId: "lot-a", acquiredAt: "2026-12-01T00:00:00.000Z", remainingQuantity: "2" }),
        openLot({ lotId: "lot-b", acquiredAt: "2026-12-02T00:00:00.000Z", remainingQuantity: "3" }),
        openLot({ lotId: "lot-c", acquiredAt: "2026-12-03T00:00:00.000Z", remainingQuantity: "1" }),
    ];

    test("FIFO consumes from the earliest acquired lots first", () => {
        const result = matchLots({ lots, method: "FIFO", quantity: "4" });
        expect(result.totalConsumed).toBe("4");
        expect(result.consumed.map((entry) => entry.lot.lotId)).toEqual(["lot-a", "lot-b"]);
        expect(result.consumed[0].consumeQuantity).toBe("2"); // lot-a fully consumed
        expect(result.consumed[0].remainingAfter).toBe("0");
        expect(result.consumed[1].consumeQuantity).toBe("2"); // lot-b partially
        expect(result.consumed[1].remainingAfter).toBe("1");
        expect(result.consumed[1].lotCostBasis).toBe("40000");
    });

    test("LIFO consumes from the latest acquired lots first", () => {
        const result = matchLots({ lots, method: "LIFO", quantity: "4" });
        expect(result.consumed.map((entry) => entry.lot.lotId)).toEqual(["lot-c", "lot-b"]);
        expect(result.consumed[0].consumeQuantity).toBe("1"); // lot-c fully
        expect(result.consumed[1].consumeQuantity).toBe("3"); // lot-b fully
    });

    test("SPECIFIC consumes only from the requested lot", () => {
        const result = matchLots({ lots, method: "SPECIFIC", lotId: "lot-b", quantity: "2" });
        expect(result.consumed.map((entry) => entry.lot.lotId)).toEqual(["lot-b"]);
        expect(result.consumed[0].consumeQuantity).toBe("2");
        expect(result.consumed[0].remainingAfter).toBe("1");
    });

    test("SPECIFIC requires a lotId", () => {
        expectCode(() => matchLots({ lots, method: "SPECIFIC", quantity: "2" }), ERROR_CODES.LOT_INVALID);
    });

    test("SPECIFIC returns empty when the lot is not open", () => {
        const closedLots = [
            openLot({ lotId: "lot-a", quantity: "1", remainingQuantity: "0", unitCost: "40000" }), // CLOSED
            openLot({ lotId: "lot-b", quantity: "3", remainingQuantity: "3" }),
        ];
        expectCode(() => matchLots({ lots: closedLots, method: "SPECIFIC", lotId: "lot-a", quantity: "1" }), ERROR_CODES.LOT_INVALID);
    });

    test("rejects when open lots cannot cover the quantity", () => {
        expectCode(() => matchLots({ lots, method: "FIFO", quantity: "10" }), ERROR_CODES.LOT_INVALID);
    });

    test("rejects zero quantity", () => {
        expectCode(() => matchLots({ lots, method: "FIFO", quantity: "0" }), ERROR_CODES.AMOUNT_NOT_POSITIVE);
    });

    test("partial consumption leaves remaining quantity on unconsumed lots", () => {
        const result = matchLots({ lots, method: "FIFO", quantity: "2.5" });
        expect(result.consumed[0].consumeQuantity).toBe("2"); // lot-a fully
        expect(result.consumed[0].remainingAfter).toBe("0");
        expect(result.consumed[1].consumeQuantity).toBe("0.5"); // lot-b partial
        expect(result.consumed[1].remainingAfter).toBe("2.5");
    });
});

describe("corex-accounting cost basis", () => {
    test("unit cost is preserved on partial close", () => {
        const lot = openLot({ unitCost: "40000", remainingQuantity: "2" });
        const reduced = reduceLot(lot, "1");
        expect(reduced.remainingQuantity).toBe("1");
        expect(reduced.unitCost).toBe("40000"); // basis preserved
    });

    test("unit cost is preserved when lot is fully closed", () => {
        const lot = openLot({ unitCost: "40000", remainingQuantity: "2" });
        const reduced = reduceLot(lot, "2");
        expect(reduced.remainingQuantity).toBe("0");
        expect(reduced.status).toBe("CLOSED");
        expect(reduced.unitCost).toBe("40000");
    });

    test("sumRemainingQuantity works across open and reduced lots", () => {
        const reduced = reduceLot(openLot({ lotId: "lot-a", remainingQuantity: "2" }), "0.5");
        const total = sumRemainingQuantity([
            reduced,
            openLot({ lotId: "lot-b", remainingQuantity: "3" }),
        ]);
        expect(total).toBe("4.5");
    });
});

describe("corex-accounting journal-derived lot reconstruction", () => {
    test("rebuilds a single lot from DEBIT and CREDIT journal lines", () => {
        const journals = [
            postedJournal([
                journalLine({ direction: "DEBIT", lotId: "lot-1", quantity: "2", unitPrice: "40000", amount: "80000" }),
            ]),
            postedJournal([
                journalLine({ direction: "CREDIT", lotId: "lot-1", quantity: "0.5", unitPrice: "45000", amount: "22500" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2" }),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots).toHaveLength(1);
        expect(lots[0].lotId).toBe("lot-1");
        expect(lots[0].quantity).toBe("2");
        expect(lots[0].remainingQuantity).toBe("1.5");
        expect(lots[0].status).toBe("OPEN");
        // weighted average of acquisitions only (2 @ 40000)
        expect(lots[0].unitCost).toBe("40000");
    });

    test("computes weighted-average cost basis across multiple acquisitions", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "1", unitPrice: "40000", amount: "40000" }),
            ]),
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "1", unitPrice: "50000", amount: "50000" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2", eventTime: "2026-12-02T00:00:00.000Z" }),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots[0].unitCost).toBe("45000"); // (40000 + 50000) / 2
        expect(lots[0].remainingQuantity).toBe("2");
    });

    test("rebuilds multiple lots independently", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-a", direction: "DEBIT", quantity: "2", unitPrice: "40000", amount: "80000" }),
            ]),
            postedJournal([
                journalLine({ lotId: "lot-b", direction: "DEBIT", quantity: "3", unitPrice: "50000", amount: "150000" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2" }),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots).toHaveLength(2);
        const byId = Object.fromEntries(lots.map((lot) => [lot.lotId, lot]));
        expect(byId["lot-a"].unitCost).toBe("40000");
        expect(byId["lot-b"].unitCost).toBe("50000");
        expect(byId["lot-a"].remainingQuantity).toBe("2");
        expect(byId["lot-b"].remainingQuantity).toBe("3");
    });

    test("fully consumed lots derive as CLOSED", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "2", unitPrice: "40000", amount: "80000" }),
            ]),
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "CREDIT", quantity: "2", unitPrice: "45000", amount: "90000" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2" }),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots).toHaveLength(1);
        expect(lots[0].remainingQuantity).toBe("0");
        expect(lots[0].status).toBe("CLOSED");
    });

    test("ignores inventory lines without a lotId", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: null, direction: "DEBIT", quantity: "2", unitPrice: "40000", amount: "80000" }),
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "1", unitPrice: "50000", amount: "50000" }),
                { ledgerAccountId: "acct:cash:usd", direction: "CREDIT", amount: "130000", currency: "USD" },
            ]),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots).toHaveLength(1);
        expect(lots[0].lotId).toBe("lot-1");
    });

    test("ignores lines on other ledger accounts", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "2", unitPrice: "40000", amount: "80000" }),
                { ...journalLine({ lotId: "lot-2", direction: "DEBIT", quantity: "1", unitPrice: "100", amount: "100" }), ledgerAccountId: "acct:cash:usd" },
                { ledgerAccountId: "acct:equity:usd", direction: "CREDIT", amount: "80100", currency: "USD" },
            ]),
        ];

        const lots = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(lots).toHaveLength(1);
        expect(lots[0].lotId).toBe("lot-1");
    });

    test("is deterministic: same journals produce the same lots", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-a", direction: "DEBIT", quantity: "2", unitPrice: "40000", amount: "80000" }),
            ]),
            postedJournal([
                journalLine({ lotId: "lot-b", direction: "DEBIT", quantity: "3", unitPrice: "50000", amount: "150000" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2" }),
        ];

        const first = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        const second = deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" });
        expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    });

    test("rejects overdrawn lots (more credits than debits)", () => {
        const journals = [
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "DEBIT", quantity: "1", unitPrice: "40000", amount: "40000" }),
            ]),
            postedJournal([
                journalLine({ lotId: "lot-1", direction: "CREDIT", quantity: "2", unitPrice: "45000", amount: "90000" }),
            ], { sourceEventId: "fill-2", journalId: "jrn-2" }),
        ];

        expectCode(() => deriveLotsFromJournals({ journals, inventoryAccountId: "acct:inventory:btcusd" }), ERROR_CODES.LOT_INVALID);
    });

    test("rejects non-array journals", () => {
        expectCode(() => deriveLotsFromJournals({ journals: null, inventoryAccountId: "acct:inventory:btcusd" }), ERROR_CODES.VALIDATION_FAILED);
    });

    test("requires an inventory account id", () => {
        expectCode(() => deriveLotsFromJournals({ journals: [], inventoryAccountId: "" }), ERROR_CODES.IDENTITY_INVALID);
    });
});
