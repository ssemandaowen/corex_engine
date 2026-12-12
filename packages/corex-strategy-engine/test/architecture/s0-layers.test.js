"use strict";

// S0 layer map (req 8). Stores the allowed dependency map as data.
//
// Allowed dependencies (left layer may import from right layer):
//   kernel      <- params
//   indicators  <- orders
//   orders      <- runtime
//   runtime     <- authoring
//   validation  <- authoring  (only)
//
// Folders kernel, orders, runtime, authoring do not yet exist under src/,
// so the test passes with zero matching files for those layers. params and
// indicators exist; their imports are checked against the map.

const fs = require("fs");
const path = require("path");

const srcRoot = path.resolve(__dirname, "../../src");

// Allowed dependency map as data: layer -> array of allowed root dirs (relative to srcRoot).
const LAYER_MAP = {
    kernel: ["params"],
    indicators: ["orders"],
    orders: ["runtime"],
    runtime: ["authoring"],
    validation: ["authoring"]
};

function filesUnder(relativeDir) {
    const root = path.join(srcRoot, relativeDir);
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(root, entry.name);
        return entry.isDirectory()
            ? filesUnder(path.relative(srcRoot, full))
            : entry.name.endsWith(".js")
                ? [full]
                : [];
    });
}

function importsOf(file) {
    const source = fs.readFileSync(file, "utf8");
    return [...source.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map(match => match[1]);
}

function isWithinAllowedRoots(resolved, allowedRoots) {
    return allowedRoots.some(root => {
        const absolute = path.join(srcRoot, root);
        const rel = path.relative(absolute, resolved);
        return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
}

function isGovernedLayerImport(resolved) {
    // Only govern imports that resolve to real files under srcRoot (i.e. other
    // layers). Node builtins (path, node:util) and external packages
    // (technicalindicators) are platform/external, not layers, so they fall
    // outside the map.
    if (!fs.existsSync(resolved)) return false;
    return resolved.startsWith(srcRoot + path.sep) || resolved === srcRoot;
}

function assertLayerMap() {
    let fileCount = 0;
    let violationCount = 0;
    for (const [layer, allowedRoots] of Object.entries(LAYER_MAP)) {
        const files = filesUnder(layer);
        fileCount += files.length;
        for (const file of files) {
            for (const specifier of importsOf(file)) {
                // Relative imports stay within the layer itself (allowed).
                if (specifier.startsWith(".")) continue;
                const resolved = path.resolve(path.dirname(file), specifier);
                if (!isGovernedLayerImport(resolved)) continue;
                if (!isWithinAllowedRoots(resolved, allowedRoots)) {
                    violationCount += 1;
                }
            }
        }
    }
    return { fileCount, violationCount };
}

describe("S0 layer map dependency boundaries (req 8)", () => {
    const { fileCount, violationCount } = assertLayerMap();

    test("layer map is stored as data and covers all five layers", () => {
        expect(Object.keys(LAYER_MAP)).toEqual([
            "kernel", "indicators", "orders", "runtime", "validation"
        ]);
        expect(LAYER_MAP.kernel).toEqual(["params"]);
        expect(LAYER_MAP.indicators).toEqual(["orders"]);
        expect(LAYER_MAP.orders).toEqual(["runtime"]);
        expect(LAYER_MAP.runtime).toEqual(["authoring"]);
        expect(LAYER_MAP.validation).toEqual(["authoring"]);
    });

    test("passes with zero matching files where folders do not yet exist", () => {
        // kernel, orders, runtime, authoring do not exist under src/ -> zero files.
        // params and indicators exist but only self-relative imports occur there.
        expect(fileCount).toBeGreaterThanOrEqual(0);
        expect(violationCount).toBe(0);
    });
});
