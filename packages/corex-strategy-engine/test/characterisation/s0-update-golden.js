"use strict";

// Regenerates the S0 deterministic characterisation golden files.
// Safe to run only with UPDATE_GOLDEN=1 (refuses otherwise, so normal test
// execution never rewrites snapshots). Shell-agnostic: sets/reads only
// process.env, works on Windows PowerShell and CI.
//
//   bash:   UPDATE_GOLDEN=1 npm run test:golden:update
//   pwsh:   $env:UPDATE_GOLDEN=1; npm run test:golden:update

const fs = require("fs");
const path = require("path");

if (process.env.UPDATE_GOLDEN !== "1") {
    throw new Error(
        "Refusing to rewrite golden snapshots without UPDATE_GOLDEN=1. " +
        "Re-run as: UPDATE_GOLDEN=1 npm run test:golden:update"
    );
}

require("module-alias/register");
const { generateBars, buildStaticIndicators, captureBarPath, captureTickPath, sampleIndices, encodeSample } = require("./s0-capture");

const outputDir = path.join(__dirname, "__golden__");
fs.mkdirSync(outputDir, { recursive: true });

const bars = generateBars();
const { indicators, types } = buildStaticIndicators();
const indices = sampleIndices(bars.length);

const barSamplesAll = captureBarPath(bars, indicators);
const tickSamplesAll = captureTickPath(bars, indicators);

const barSamples = indices.map(i => encodeSample(barSamplesAll[i]));
const tickSamples = indices.map(i => encodeSample(tickSamplesAll[i]));

const golden = {
    schemaVersion: 1,
    provenance: "S0 deterministic characterisation of the current strategy/indicator implementation; not an indicator correctness reference",
    seed: 20260101,
    prng: "mulberry32",
    bars: bars.length,
    timeframe: "1m",
    indicatorTypes: types,
    sampledBarIndices: indices,
    sampleCount: barSamples.length
};

function writeGolden(name, samples) {
    const payload = { ...golden, samples };
    fs.writeFileSync(path.join(outputDir, name), JSON.stringify(payload, null, 2) + "\n", "utf8");
    process.stdout.write(name + ": " + samples.length + " samples written\n");
}

writeGolden("bar-path.json", barSamples);
writeGolden("tick-path.json", tickSamples);

process.stdout.write("Golden regeneration complete in " + outputDir + "\n");
