"use strict";

const fs = require("fs");
const path = require("path");
const { captureBarPath, captureTickPath, encodeSample, compareEncoded, sampleIndices } = require("./s0-capture");

const GOLDEN_DIR = path.join(__dirname, "__golden__");

function readGolden(name) {
    return JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, name), "utf8"));
}

const TOLERANCE = 1e-9;

describe("S0 deterministic characterisation goldens (req 1-4)", () => {
    const { indicators, types } = require("./s0-capture").buildStaticIndicators();

    test("PRNG and series identity: hand-written mulberry32 seed 20260101, 400 bars", () => {
        // The shared fixture is the source of truth for the golden series.
        expect(typeof require("./s0-capture").mulberry32).toBe("function");
        expect(require("./s0-capture").SEED).toBe(20260101);
        expect(require("./s0-capture").BAR_COUNT).toBe(400);
        expect(require("./s0-capture").TIMEFRAME).toBe("1m");
    });

    test("bar-fed strategy path matches recorded golden", () => {
        const barSamples = captureBarPath(
            require("./s0-capture").generateBars(),
            indicators
        );
        const golden = readGolden("bar-path.json");
        const indices = sampleIndices(golden.bars);
        expect(golden.seed).toBe(20260101);
        expect(golden.prng).toBe("mulberry32");
        expect(golden.indicatorTypes.length).toBe(types.length);
        expect(golden.sampledBarIndices).toEqual(indices);
        expect(barSamples.length).toBe(golden.bars);

        for (let i = 0; i < indices.length; i++) {
            const idx = indices[i];
            const actual = encodeSample(barSamples[idx]);
            const expected = golden.samples[i];
            expect(actual).toEqual(expected);
        }
    });

    test("tick-fed strategy path matches recorded golden", () => {
        const tickSamples = captureTickPath(
            require("./s0-capture").generateBars(),
            indicators
        );
        const golden = readGolden("tick-path.json");
        const indices = sampleIndices(golden.bars);
        expect(tickSamples.length).toBe(golden.bars);

        for (let i = 0; i < indices.length; i++) {
            const idx = indices[i];
            const actual = encodeSample(tickSamples[idx]);
            const expected = golden.samples[i];
            expect(actual).toEqual(expected);
        }
    });

    test("NaN and infinities encoded as NaN/Infinity/-Infinity strings", () => {
        const barSamples = captureBarPath(
            require("./s0-capture").generateBars(),
            indicators
        );
        const golden = readGolden("bar-path.json");
        const lastBar = barSamples[golden.bars - 1];
        const lastGolden = golden.samples[golden.sampledBarIndices.length - 1];
        const stActual = lastBar.indicators.supertrend;
        const stGolden = lastGolden.indicators.supertrend;

        // SuperTrend is the measured NaN producer; value and several internal
        // fields are encoded "NaN" in the golden. prev is 0 (not NaN).
        expect(stActual.value).toBeNaN();
        expect(stGolden.value).toBe("NaN");
        expect(stGolden._prevFinalUpper).toBe("NaN");
        expect(stGolden._prevSuperTrend).toBe("NaN");
        expect(stGolden._upperBand).toBe("NaN");

        // Infinity guard: no raw number samples should be non-finite.
        for (const sample of golden.samples) {
            for (const ind of Object.values(sample.indicators)) {
                for (const v of Object.values(ind)) {
                    expect(typeof v === "number" ? Number.isFinite(v) : true).toBe(true);
                }
            }
        }
    });

    test("compareEncoded tolerance is 1e-9 and string-safe", () => {
        // Within tolerance (difference < 1e-9) passes; at/above boundary fails.
        expect(compareEncoded(1.0000000001, 1.0000000002, TOLERANCE)).toBe(true);
        expect(compareEncoded(1.0, 2.0, TOLERANCE)).toBe(false);
        expect(compareEncoded("NaN", "NaN")).toBe(true);
        expect(compareEncoded("NaN", "Infinity")).toBe(false);
        expect(compareEncoded("Infinity", "-Infinity")).toBe(false);
    });
});
