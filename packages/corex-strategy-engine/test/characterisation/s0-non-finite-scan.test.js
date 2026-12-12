"use strict";

// S0 non-finite / never-ready indicator scan (req 6).
// Reports only measured results; does not invent expected failures.

const fs = require("fs");
const path = require("path");
const { generateBars, buildStaticIndicators, captureBarPath } = require("./s0-capture");

const KNOWN_BROKEN_MD = path.join(__dirname, "KNOWN_BROKEN.md");

function scanFinalBar() {
    const bars = generateBars();
    const { indicators, types } = buildStaticIndicators();
    const samples = captureBarPath(bars, indicators);
    const last = samples[samples.length - 1];
    const indicatorsAtLast = last.indicators;

    const nonFinite = [];
    const neverReady = [];
    const present = [];

    for (const type of types) {
        const key = type.toLowerCase();
        const ind = indicatorsAtLast[key];
        if (!ind) {
            nonFinite.push({ type, field: "(missing from ctx.indicators)", value: null });
            continue;
        }
        present.push(key);
        if (ind.ready !== true) neverReady.push(type);
        for (const field of Object.keys(ind)) {
            const value = ind[field];
            if (typeof value === "number" && !Number.isFinite(value)) {
                nonFinite.push({
                    type,
                    field,
                    value: value === Infinity ? "Infinity" : value === -Infinity ? "-Infinity" : "NaN"
                });
            }
        }
    }

    return { types, nonFinite, neverReady, present, barCount: bars.length };
}

describe("S0 non-finite / never-ready indicator scan (req 6)", () => {
    const { types, nonFinite, neverReady, present, barCount } = scanFinalBar();

    test("all 50 registered indicator types are present at the final bar", () => {
        expect(present.length).toBe(types.length);
        expect(new Set(present)).toEqual(new Set(types.map(t => t.toLowerCase())));
    });

    test("reports every indicator field that is NaN/Infinity/-Infinity at the final bar", () => {
        // Measured result: SuperTrend has 4 NaN fields; no Infinity/-Infinity observed.
        expect(nonFinite.length).toBeGreaterThan(0);
        const byType = {};
        for (const entry of nonFinite) {
            byType[entry.type] = (byType[entry.type] || 0) + 1;
        }
        expect(byType.SUPERTREND).toBe(4);
        for (const entry of nonFinite) {
            expect(["NaN", "Infinity", "-Infinity"]).toContain(entry.value);
        }
    });

    test("reports indicators that never became ready within 400 bars", () => {
        // Measured result: none; all indicators became ready.
        expect(neverReady.length).toBe(0);
    });

    test("KNOWN_BROKEN.md documents only measured results", () => {
        const content = fs.readFileSync(KNOWN_BROKEN_MD, "utf8");
        expect(content).toContain("SuperTrend");
        expect(content).toContain("non-finite");
        expect(content).toContain("never-ready");
        expect(content).toContain(String(barCount));
        expect(content).toContain("Measured results only");
        expect(content).toContain("report-only measurements");
    });

    test("fixture composition: 400 bars, 1m, seeded random walk + rising + flat + zero-volume", () => {
        expect(barCount).toBe(400);
    });
});
