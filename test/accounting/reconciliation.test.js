"use strict";

const { detectReconciliationBreaks, buildAdjustmentJournal } = require("../../engine/services/accounting/reconciliation");
const { recoverAccountingState, recoverModeCutover } = require("../../engine/services/accounting/recovery");

describe("CoreX Accounting reconciliation", () => {
    test("reports exact balance/equity/margin breaks", () => {
        const result = detectReconciliationBreaks({
            corexSnapshot: { balance: "1000", equity: "1020", usedMargin: "100" },
            brokerSnapshot: { balance: "990", equity: "1010", usedMargin: "105" },
        });
        expect(result.reconciled).toBe(false);
        expect(result.breaks.map((entry) => [entry.field, entry.breakAmount])).toEqual([
            ["balance", "10"], ["equity", "10"], ["usedMargin", "-5"],
        ]);
    });

    test("honors tolerance and marks unavailable values", () => {
        const tolerant = detectReconciliationBreaks({ corexSnapshot: { balance: "100", equity: "100", usedMargin: "10" }, brokerSnapshot: { balance: "100.005", equity: "100", usedMargin: "10" }, tolerance: "0.01" });
        expect(tolerant.reconciled).toBe(true);
        const unavailable = detectReconciliationBreaks({ corexSnapshot: { balance: null, equity: "100", usedMargin: "10" }, brokerSnapshot: { balance: "100", equity: "100", usedMargin: "10" } });
        expect(unavailable.breaks[0].status).toBe("UNAVAILABLE");
    });

    test("builds a new immutable adjustment record instead of editing snapshots", () => {
        const breakItem = { field: "balance", status: "BREAK", corexValue: "1000", brokerValue: "990", breakAmount: "10" };
        const adjustment = buildAdjustmentJournal({ reconciliationId: "recon-1", corexSnapshot: {}, brokerSnapshot: {}, breakItem, book: { bookId: "book-1" }, clock: () => new Date("2026-12-14T10:00:00.000Z") });
        expect(Object.isFrozen(adjustment)).toBe(true);
        expect(adjustment.eventType).toBe("ADJUSTMENT");
        expect(adjustment.amount).toBe("10");
    });
});

describe("CoreX Accounting recovery", () => {
    test("drains pending work and returns the rebuilt snapshot", async () => {
        let drained = false;
        const accounting = {
            async getAccountSnapshot() { return Object.freeze({ bookId: "paper-book", equity: "1000", usedMargin: "100" }); },
            async drainPending() { drained = true; return { processed: 2 }; },
        };
        const result = await recoverAccountingState({ repository: {}, accounting, userId: "user-a", tradingAccountId: "cx_pap_1", mode: "PAPER" });
        expect(result.recovered).toBe(true);
        expect(drained).toBe(true);
        expect(result.snapshot.bookId).toBe("paper-book");
    });

    test("rejects cross-mode cutover on unchanged mode", async () => {
        await expect(recoverModeCutover({ repository: {}, accounting: {}, userId: "u", fromAccountId: "a", toAccountId: "b", fromMode: "PAPER", toMode: "PAPER" })).rejects.toThrow("ACCOUNTING_CUTOVER_MODE_UNCHANGED");
    });

    test("requires a run id for BACKTEST recovery", async () => {
        await expect(recoverAccountingState({ repository: {}, accounting: {}, userId: "u", mode: "BACKTEST" })).rejects.toThrow("ACCOUNTING_BACKTEST_RUN_REQUIRED");
    });
});