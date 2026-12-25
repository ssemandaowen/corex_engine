"use strict";

const {
    ERROR_CODES,
    createLot,
    assertLot,
    selectOpenLots,
    sumRemainingQuantity,
    createPriceObservation,
    createFxRateObservation,
    assertValuationUsable,
    convertAmount,
} = require("../index");

function lot(overrides = {}) {
    return {
        lotId: "lot-1",
        ledgerAccountId: "acct:inventory:btcusd",
        instrumentId: "crypto:BTCUSD",
        quantity: "2",
        unitCost: "40000",
        currency: "USD",
        acquiredAt: "2026-12-01T00:00:00.000Z",
        ...overrides,
    };
}

function expectCode(fn, code) {
    try {
        fn();
    } catch (error) {
        expect(error.code).toBe(code);
        return error;
    }
    throw new Error(`Expected error ${code} but no error was thrown.`);
}

describe("corex-accounting lot contracts", () => {
    test("creates an open lot with remaining quantity and derived status", () => {
        const created = createLot(lot());
        expect(created).toMatchObject({
            lotId: "lot-1",
            quantity: "2",
            remainingQuantity: "2",
            status: "OPEN",
            currency: "USD",
        });
        expect(Object.isFrozen(created)).toBe(true);
        expect(assertLot(created)).toEqual(created);
    });

    test("derives a closed lot when remaining quantity is zero", () => {
        expect(createLot(lot({ remainingQuantity: "0" })).status).toBe("CLOSED");
    });

    test("rejects non-positive, over-consumed or negative lots", () => {
        expectCode(() => createLot(lot({ quantity: "0" })), ERROR_CODES.AMOUNT_NOT_POSITIVE);
        expectCode(() => createLot(lot({ remainingQuantity: "3" })), ERROR_CODES.LOT_INVALID);
        expectCode(() => createLot(lot({ remainingQuantity: "-1" })), ERROR_CODES.LOT_INVALID);
    });

    test("orders open lots deterministically for FIFO, LIFO and specific methods", () => {
        const lots = [
            lot({ lotId: "lot-a", acquiredAt: "2026-12-01T00:00:00.000Z" }),
            lot({ lotId: "lot-b", acquiredAt: "2026-12-03T00:00:00.000Z" }),
            lot({ lotId: "lot-c", acquiredAt: "2026-12-02T00:00:00.000Z", remainingQuantity: "0" }),
        ];
        expect(selectOpenLots({ lots, method: "FIFO" }).map((entry) => entry.lotId)).toEqual(["lot-a", "lot-b"]);
        expect(selectOpenLots({ lots, method: "LIFO" }).map((entry) => entry.lotId)).toEqual(["lot-b", "lot-a"]);
        expect(selectOpenLots({ lots, method: "SPECIFIC", lotId: "lot-b" }).map((entry) => entry.lotId))
            .toEqual(["lot-b"]);
        expect(selectOpenLots({ lots, method: "SPECIFIC", lotId: "lot-c" })).toEqual([]);
    });

    test("requires a lot id for specific identification and sums remaining quantity", () => {
        expectCode(() => selectOpenLots({ lots: [lot()], method: "SPECIFIC" }), ERROR_CODES.LOT_INVALID);
        expectCode(() => selectOpenLots({ lots: [lot()], method: "AVERAGE" }), ERROR_CODES.LOT_INVALID);
        expect(sumRemainingQuantity([
            lot({ lotId: "lot-1", remainingQuantity: "1.5" }),
            lot({ lotId: "lot-2", remainingQuantity: "0.5" }),
        ])).toBe("2");
    });
});

describe("corex-accounting valuation contracts", () => {
    test("records a fresh price with explicit currency and provenance", () => {
        const observation = createPriceObservation({
            instrumentId: "crypto:BTCUSD",
            price: "64000.10",
            currency: "USD",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "twelve-data",
        });
        expect(observation).toMatchObject({
            instrumentId: "crypto:BTCUSD",
            price: "64000.1",
            currency: "USD",
            status: "FRESH",
            source: "twelve-data",
        });
        expect(assertValuationUsable(observation)).toBe(true);
    });

    test("never substitutes zero for a missing price", () => {
        const missing = createPriceObservation({
            instrumentId: "crypto:BTCUSD",
            currency: "USD",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "twelve-data",
            status: "MISSING",
        });
        expect(missing.price).toBeNull();
        expectCode(() => assertValuationUsable(missing), ERROR_CODES.VALUATION_INVALID);
        expectCode(() => createPriceObservation({
            instrumentId: "crypto:BTCUSD",
            price: "0",
            currency: "USD",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "twelve-data",
            status: "MISSING",
        }), ERROR_CODES.VALUATION_INVALID);
    });

    test("marks stale prices and requires an explicit allowance to use them", () => {
        const stale = createPriceObservation({
            instrumentId: "crypto:BTCUSD",
            price: "64000",
            currency: "USD",
            observedAt: "2026-12-12T08:00:00.000Z",
            source: "twelve-data",
            status: "STALE",
        });
        expect(stale.status).toBe("STALE");
        expectCode(() => assertValuationUsable(stale), ERROR_CODES.VALUATION_INVALID);
        expect(assertValuationUsable(stale, { allowStale: true })).toBe(true);
    });

    test("requires an explicit FX rate between two distinct currencies", () => {
        const rate = createFxRateObservation({
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            rate: "1.085",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        });
        expect(rate.rate).toBe("1.085");
        expect(convertAmount({ amount: "100", rateObservation: rate })).toBe("108.5");

        expectCode(() => createFxRateObservation({
            baseCurrency: "USD",
            quoteCurrency: "USD",
            rate: "1",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        }), ERROR_CODES.VALUATION_INVALID);
    });

    test("converts signed amounts exactly and rejects a missing rate", () => {
        const rate = createFxRateObservation({
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            rate: "1.1",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
        });
        expect(convertAmount({ amount: "-10.50", rateObservation: rate })).toBe("-11.55");

        const missing = createFxRateObservation({
            baseCurrency: "EUR",
            quoteCurrency: "USD",
            observedAt: "2026-12-12T09:00:00.000Z",
            source: "ecb",
            status: "MISSING",
        });
        expectCode(() => convertAmount({ amount: "10", rateObservation: missing }), ERROR_CODES.VALUATION_INVALID);
    });
});
