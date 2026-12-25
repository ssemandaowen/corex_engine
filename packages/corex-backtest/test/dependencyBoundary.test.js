"use strict";

const fs = require("node:fs");
const path = require("node:path");

const packageRoot = path.resolve(__dirname, "..");
const sourceRoot = path.join(packageRoot, "src");

function listJavaScriptFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const target = path.join(directory, entry.name);
        return entry.isDirectory()
            ? listJavaScriptFiles(target)
            : entry.isFile() && entry.name.endsWith(".js") ? [target] : [];
    });
}

describe("corex-backtest dependency boundary", () => {
    test("has no runtime dependencies", () => {
        const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
        expect(manifest.dependencies || {}).toEqual({});
    });

    test("source imports only package-local modules", () => {
        const forbidden = /require\s*\(\s*["'](?:@(?:root|core|strategies|utils|data|events|config|auth|portfolio|broker)(?:\/|["'])|corex-(?:engine|broker-contract|market-data|strategy-engine|accounting|gateway|portfolio|auth)|express|pg|ws|fs|node:(?:fs(?:\/promises)?|crypto|child_process|worker_threads)|child_process|worker_threads)/;
        const offenders = listJavaScriptFiles(sourceRoot).filter((file) =>
            forbidden.test(fs.readFileSync(file, "utf8"))
        );
        expect(offenders).toEqual([]);
    });
});