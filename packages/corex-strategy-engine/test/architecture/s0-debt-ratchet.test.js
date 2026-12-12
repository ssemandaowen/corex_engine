"use strict";

const fs = require("fs");
const path = require("path");
const baseline = require("./ratchet-baseline.json");

const sourceRoot = path.resolve(__dirname, "../../src");
const patterns = {
    shiftCalls: /\.shift\s*\(/g,
    dateNowCalls: /Date\.now\s*\(/g,
    toFixedCalls: /\.toFixed\s*\(/g,
    aliasRequires: /require\(\s*["']@/g
};

function sourceFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) return sourceFiles(fullPath);
        return entry.isFile() && entry.name.endsWith(".js") ? [fullPath] : [];
    });
}

function measureDebt() {
    const files = sourceFiles(sourceRoot);
    const counts = {};
    for (const [key, pattern] of Object.entries(patterns)) {
        counts[key] = files.reduce((total, file) => {
            const source = fs.readFileSync(file, "utf8");
            return total + [...source.matchAll(pattern)].length;
        }, 0);
    }
    return { sourceFileCount: files.length, counts };
}

describe("S0 source-debt ratchet", () => {
    const measured = measureDebt();

    test("records a non-increasing count for every tracked debt pattern", () => {
        for (const [key, count] of Object.entries(measured.counts)) {
            expect(count).toBeLessThanOrEqual(baseline.counts[key]);
        }
    });

    // TODO(S-later): remove .failing as each source-debt category reaches zero.
    test.failing("all four tracked source-debt categories are eliminated", () => {
        for (const count of Object.values(measured.counts)) expect(count).toBe(0);
    });
});
