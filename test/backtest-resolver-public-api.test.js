"use strict";

const fs = require("fs");
const path = require("path");
const marketData = require("@data");

describe("backtest resolver public API", () => {
    test("market-data package exposes the guarded history API", () => {
        expect(typeof marketData.fetchGuardedHistory).toBe("function");
        expect(marketData.MAX_BARS_LIMIT).toBe(5000);
    });

    test("provider port consumes the market-data package public entry point", () => {
        const providerPath = path.resolve(__dirname, "../engine/adapters/backtest/providerPort.js");
        const source = fs.readFileSync(providerPath, "utf8");

        expect(source).toContain('require("@data")');
        expect(source).not.toContain("@core/core/backtestDataResolver");
        expect(source).not.toContain("DataProviderFactory");
    });

    test("engine composition root delegates simulation to the package", () => {
        const runnerPath = path.resolve(__dirname, "../engine/services/backtestRunner.js");
        const source = fs.readFileSync(runnerPath, "utf8");

        expect(source).toContain('require("corex-backtest")');
        expect(source).toContain("runBacktest(");
        expect(source).not.toContain("backtestManager");
        // D1/D2: no process-wide provider fallback and no calendar fallback.
        expect(source).not.toContain("DataProviderFactory");
        expect(source).not.toContain("getLegacyProviderId");
        expect(source).not.toContain("resolveAnnualizationCompat");
    });

    test("HTTP route cannot enqueue an online job without an account-owned connection", () => {
        const controllerPath = path.resolve(__dirname, "../engine/routes/backtestController.js");
        const source = fs.readFileSync(controllerPath, "utf8");

        expect(source).toContain("resolveBacktestProviderSelection");
        expect(source).toContain("DATA_CONNECTION_REQUIRED");
        expect(source).toContain("resolveJobAnnualization");
        expect(source).not.toContain("selectOwnedProvider");
    });

    test("legacy engine resolver mirror is retired", () => {
        const legacyPath = path.resolve(__dirname, "../engine/core/backtestDataResolver.js");
        expect(fs.existsSync(legacyPath)).toBe(false);
    });
});
