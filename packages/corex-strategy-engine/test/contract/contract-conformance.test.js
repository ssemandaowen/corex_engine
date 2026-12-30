"use strict";

const fs = require("fs");
const path = require("path");
const {
    Strategy,
    getStrategyApi,
    getStrategyContract,
    StrategyValidator,
    StrategyManifest,
    ParamSchema,
    ta,
    util,
    globalIndicatorRegistry
} = require("../..");
const { ContextBuilder } = require("../../src/ContextBuilder");
const StrategyRuntimeUtils = require("../../src/StrategyRuntimeUtils");
const { IndicatorManager } = require("../../src/IndicatorManager");
const { PARAMETER_DIALECT } = require("../../src/params/spec");
const { PARAMETER_RESOLUTION_ORDER } = require("../../src/params/resolve");

const packageRoot = path.resolve(__dirname, "../..");
const contract = getStrategyContract();

function createContext() {
    const strategy = {
        env: { mode: "PAPER" },
        symbols: ["EURUSD"],
        params: {},
        state: {},
        currentBar: null,
        dataManager: { isWarmedUp: () => false },
        positions: { get: () => null },
        series: () => [],
        buy: () => null,
        sell: () => null,
        close: () => null,
        plotBuffer: { plot() {}, mark() {} }
    };
    const builder = new ContextBuilder(strategy, null);
    builder.ensureInitialized();
    return builder.ctx;
}

function createStaticProbe() {
    class StaticProbe extends Strategy {}
    StaticProbe.symbols = ["EURUSD"];
    StaticProbe.timeframe = "5m";
    StaticProbe.lookback = 50;
    StaticProbe.params = { period: { type: "integer", default: 14, min: 1 } };
    StaticProbe.indicators = { trend: { type: "EMA", period: 2 } };
    return new StaticProbe();
}

function headingSlug(value) {
    return value.toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .trim()
        .replace(/\s+/g, "-");
}

function expectedOwnerForMember(member) {
    if (member.kind === "hook") return "src/Strategy.js";
    if (member.kind === "method") {
        return typeof StrategyRuntimeUtils[member.name] === "function"
            ? "src/StrategyRuntimeUtils.js"
            : "src/Strategy.js";
    }
    if (member.kind === "static") {
        if (member.name === "params") return "src/ParamSchema.js";
        if (member.name === "indicators") return "src/IndicatorManager.js";
        return "src/Strategy.js";
    }
    if (member.name.startsWith("ctx.ta.")) return "src/ta.js";
    if (member.name.startsWith("ctx.util.")) return "src/util.js";
    return "src/ContextBuilder.js";
}

describe("Strategy API generated contract", () => {
    const strategy = new Strategy();
    const context = createContext();
    const staticProbe = createStaticProbe();

    afterAll(async () => {
        await Promise.all([strategy.destroy(), staticProbe.destroy()]);
    });

    test("checked-in generated artifact matches the package contract source", () => {
        const generated = JSON.parse(fs.readFileSync(path.join(packageRoot, "generated/strategy-api-manifest.json"), "utf8"));
        expect(generated).toEqual(contract);
    });

    test("has a stable API/schema version and deterministic source fingerprint", () => {
        const first = getStrategyContract();
        const second = getStrategyContract();
        expect(first.apiVersion).toBe("1.0.0");
        expect(first.schemaVersion).toBe("1.0.0");
        expect(first.manifestSchemaVersion).toBe("1.0.0");
        expect(first.packageVersion).toBe(require("../../package.json").version);
        expect(first.generatedFrom).toEqual({ package: "corex-strategy-engine", commit: null });
        expect(first.status).toBe("draft");
        expect(first.lifecycle.hooks).toEqual(["onStart", "onBar", "onTick", "onFill", "onStop"]);
        expect(first.lifecycle.dispatchEntry).toBe("onMarketData");
        expect(first.lifecycle.candleBasedDefault).toBe(true);
        expect(first.limits).toEqual({ maxLookbackBars: 100000, backtestCandleCap: 5000 });
        expect(first.params.resolution).toEqual(["override", "saved", "default"]);
        expect(first.sourceFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/);
        expect(first).toEqual(second);
        expect(first.generatedAt).toBeUndefined();
    });

    test("contains no duplicate member IDs or conformance test IDs", () => {
        const ids = contract.members.map((member) => member.id);
        const testIds = contract.members.map((member) => member.conformanceTest);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(testIds).size).toBe(testIds.length);
    });

    test("runtime public strategy methods are fully classified with no extras", () => {
        const expected = contract.members
            .filter((member) => (member.kind === "hook" || member.kind === "method") && !member.name.startsWith("_"))
            .map((member) => member.name)
            .sort();
        expect(getStrategyApi(strategy)).toEqual(expected);
        expect(contract.runtime.surface.strategyMethods).toEqual(expected);
        expect(contract.runtime.integrity.missingImplementations).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedStrategyMethods).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedContextFields).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedContextCommands).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedTaHelpers).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedUtilHelpers).toEqual([]);
        expect(contract.runtime.integrity.unclassifiedPrivateDispatchMethods).toEqual([]);
    });

    test("private dispatch plumbing is classified and never editor-visible", () => {
        expect(contract.runtime.surface.privateDispatchMethods).toEqual(["_captureAndShadowHooks", "_evaluatePlotHistorical", "_evaluatePlotLive", "_processData"]);
        for (const name of ["_processData", "_captureAndShadowHooks", "onMarketData"]) {
            const member = contract.members.find((entry) => entry.name === name);
            expect(member).toBeDefined();
            expect(member.editor.visible).toBe(false);
        }
    });

    test("context fields, commands, TA helpers and utility helpers match their implementations", () => {
        const expectedContextNames = contract.members
            .filter((member) => member.name.startsWith("ctx."))
            .map((member) => member.name.split(".")[1]);
        expect(contract.runtime.surface.contextFields).toEqual(Array.from(new Set(expectedContextNames)).sort());
        expect(contract.runtime.surface.contextCommands).toEqual(Object.keys(context.go).sort());
        expect(contract.runtime.surface.taHelpers).toEqual(Object.keys(ta).sort());
        expect(contract.runtime.surface.utilHelpers).toEqual(Object.keys(util).sort());
    });

    test("indicator catalog is derived from the package registry", () => {
        const registry = globalIndicatorRegistry.listMetadata().map((entry) => entry.type).sort();
        expect(contract.runtime.surface.indicatorTypes).toEqual(registry);
        expect(contract.indicators.types.map((entry) => entry.type)).toEqual(registry);
        expect(contract.indicators.types.length).toBe(registry.length);
        expect(new Set(contract.indicators.types.map((entry) => entry.conformanceTest)).size).toBe(contract.indicators.types.length);
        expect(contract.indicators.divergences).toHaveLength(20);
        expect(contract.indicators.divergences.every((entry) => entry.evidence.some((source) => source.includes("docs/KNOWN_ISSUES.md")))).toBe(true);
        expect(contract.indicators.types.filter((entry) => entry.implementationStatus === "verified-with-divergence")).toHaveLength(20);
        expect(contract.indicators.types.find((entry) => entry.type === "INSTANTTREND").divergence).toContain("undefined");
    });

    test("parameter dialect and resolution order are derived from the parameter engine", () => {
        expect(contract.parameters.dialect).toEqual(PARAMETER_DIALECT);
        expect(contract.parameters.resolutionOrder).toEqual(PARAMETER_RESOLUTION_ORDER);
        expect(contract.parameters.resolutionOrder).toEqual(["default", "saved", "override"]);
        expect(ParamSchema.toSchema({ p: { type: "integer", default: 2 } }).p.type).toBe("integer");
    });

    test("all editor-visible members have a real authoring-guide anchor", () => {
        const guide = fs.readFileSync(path.join(packageRoot, "docs/AUTHORING_GUIDE.md"), "utf8");
        const slugs = Array.from(guide.matchAll(/^#{1,6}\s+(.+)$/gm), (match) => headingSlug(match[1]));
        for (const member of contract.members) {
            const [file, anchor] = member.docsAnchor.split("#");
            expect(fs.existsSync(path.join(packageRoot, "docs", file.replace(/^\.\//, "")))).toBe(true);
            expect(slugs).toContain(anchor);
        }
    });

    test("deprecated and internal members are never offered to the editor", () => {
        for (const member of contract.members.filter((entry) => entry.deprecated || entry.stability === "internal")) {
            expect(member.editor.visible).toBe(false);
        }
        for (const member of contract.members.filter((entry) => entry.deprecated)) {
            expect(member.replacedBy).toBeTruthy();
            expect(member.editor.deprecationMessage).toBeTruthy();
        }
        expect(contract.editor.members.some((member) => member.name === "next")).toBe(false);
        expect(contract.editor.members.some((member) => member.name === "safeRule")).toBe(false);
        expect(contract.editor.members.some((member) => member.name === "onMarketData")).toBe(false);
        expect(contract.editor.members.some((member) => member.name === "generateSignal")).toBe(false);
        expect(contract.authoring.members.some((member) => member.name === "isWarmedUp")).toBe(false);
        expect(contract.members.some((member) => member.name === "next" || member.name === "safeRule")).toBe(false);
        const protect = contract.members.find((member) => member.name === "ctx.go.protect");
        expect(protect.stability).toBe("experimental");
        expect(protect.classification).toBe("internal");
        expect(protect.editor.visible).toBe(false);
        expect(contract.authoring.members.some((member) => member.name === "ctx.go.protect")).toBe(false);
        expect(contract.removed.map((entry) => entry.name)).toEqual(["next", "safeRule"]);
        expect(contract.removed.every((entry) => entry.classification === "removed" && entry.reason)).toBe(true);
    });

    test("the old manifest adapter is a projection of the generated contract", () => {
        expect(StrategyManifest.ENTRYPOINT_METHODS).toEqual(["onBar", "onTick"]);
        expect(StrategyManifest.CORE_METHOD_MANIFEST).toEqual(contract.editor.members.map((member) => expect.objectContaining({
            label: member.name,
            signature: member.signature,
            documentation: member.semantics
        })));
        expect(StrategyManifest.getStrategyManifestPayload()).toEqual(contract);
        expect(StrategyManifest.getIndicatorManifest().map((entry) => entry.name)).toEqual(contract.indicators.types.map((entry) => entry.type));
    });

    test("static declarations are consumed by Strategy and IndicatorManager", () => {
        expect(staticProbe.symbols).toEqual(["EURUSD"]);
        expect(staticProbe.timeframe).toBe("5m");
        expect(staticProbe.lookback).toBe(50);
        expect(staticProbe.schema.period.default).toBe(14);
        expect(staticProbe.constructor.symbols).toEqual(["EURUSD"]);
        expect(staticProbe.constructor.timeframe).toBe("5m");
        expect(staticProbe.constructor.lookback).toBe(50);
        expect(staticProbe.constructor.params.period.default).toBe(14);
        expect(staticProbe.constructor.indicators.trend.type).toBe("EMA");
        staticProbe._ensureInitialized();
        expect(staticProbe._indicatorManager.indicatorNames).toContain("trend");
    });

    test.each(contract.members.map((member) => [member.conformanceTest, member]))("%s", (_testId, member) => {
        expect(member.implemented).toBe(true);
        expect(member.owner).toMatch(/^src\//);
        expect(member.owner).toBe(expectedOwnerForMember(member));
        expect(fs.existsSync(path.join(packageRoot, member.owner))).toBe(true);
        switch (member.owner) {
            case "src/Strategy.js":
                if (member.kind === "static") {
                    expect(staticProbe.constructor[member.name]).toBeDefined();
                } else {
                    expect(typeof Strategy.prototype[member.name]).toBe("function");
                }
                break;
            case "src/StrategyRuntimeUtils.js":
                expect(typeof StrategyRuntimeUtils[member.name]).toBe("function");
                expect(Strategy.prototype[member.name]).toBe(StrategyRuntimeUtils[member.name]);
                break;
            case "src/ContextBuilder.js":
                expect(typeof ContextBuilder.prototype._buildPersistentCtx).toBe("function");
                expect(Object.keys(context)).toContain(member.name.slice(4).split(".")[0]);
                break;
            case "src/ta.js":
                expect(typeof ta[member.name.split(".")[2]]).toBe("function");
                break;
            case "src/util.js":
                expect(typeof util[member.name.split(".")[2]]).toBe("function");
                break;
            case "src/ParamSchema.js":
                expect(typeof ParamSchema.collectFromClass).toBe("function");
                expect(ParamSchema.collectFromClass(staticProbe.constructor).period)
                    .toEqual(staticProbe.constructor.params.period);
                break;
            case "src/IndicatorManager.js":
                expect(typeof IndicatorManager).toBe("function");
                staticProbe._ensureInitialized();
                expect(staticProbe._indicatorManager).toBeInstanceOf(IndicatorManager);
                expect(staticProbe._indicatorManager._staticIndicators).toEqual(staticProbe.constructor.indicators);
                break;
            default:
                throw new Error("Contract entry references an unverified owner module: " + member.owner);
        }
        if (member.name.startsWith("ctx.ta.") || member.name.startsWith("ctx.util.")) {
            const parts = member.name.split(".");
            const implementation = parts[1] === "ta" ? ta[parts[2]] : util[parts[2]];
            const implementationParams = Function.prototype.toString.call(implementation).match(/^[^(]*\(([^)]*)\)/)?.[1];
            const contractParams = member.signature.match(/\((.*)\)$/)?.[1];
            expect(implementationParams).toBeDefined();
            expect(contractParams).toBeDefined();
            expect(contractParams.replace(/\s/g, "")).toBe(implementationParams.replace(/\s/g, ""));
        }
        if (member.kind === "hook" || member.kind === "method") {
            expect(typeof strategy[member.name]).toBe("function");
        } else if (member.kind === "static") {
            expect(staticProbe.constructor[member.name]).toBeDefined();
        } else if (member.kind === "contextField") {
            expect(context[member.name.slice(4)]).toBeDefined();
        } else if (member.kind === "command") {
            const parts = member.name.split(".");
            const callable = parts[1] === "go" ? context.go[parts[2]] : context[parts[1]];
            expect(typeof callable).toBe("function");
        } else if (member.kind === "helper") {
            const parts = member.name.split(".");
            const namespace = parts[1] === "ta" ? context.ta : parts[1] === "util" ? context.util : context;
            const helperName = parts[2] || parts[1];
            expect(typeof namespace[helperName]).toBe("function");
        } else {
            throw new Error("Unrecognized contract kind: " + member.kind);
        }
    });

    test("every contract entry has a valid classification and complete editor metadata", () => {
        const allowedKinds = new Set(["hook", "method", "command", "contextField", "helper", "static"]);
        const allowedStatuses = new Set(["verified", "verified-with-divergence", "deprecated"]);
        const allowedStability = new Set(["stable", "experimental", "deprecated"]);
        const allowedClassification = new Set(["canonical", "deprecated", "internal"]);
        for (const member of contract.members) {
            expect(allowedKinds.has(member.kind)).toBe(true);
            expect(allowedStatuses.has(member.implementationStatus)).toBe(true);
            expect(allowedStability.has(member.stability)).toBe(true);
            expect(allowedClassification.has(member.classification)).toBe(true);
            expect(member.stability).not.toBe("internal");
            if (member.classification === "internal") {
                expect(["stable", "experimental"]).toContain(member.stability);
            }
            expect(typeof member.implemented).toBe("boolean");
            expect(member.owner.startsWith("src/")).toBe(true);
            expect(member.conformanceTest).toBeTruthy();
            expect(member.docsAnchor).toContain("#");
            expect(member.editor).toHaveProperty("visible");
            expect(member.editor.docs).toBe(member.docsAnchor);
            if (member.deprecated) {
                expect(member.classification).toBe("deprecated");
                expect(member.replacedBy).toBeTruthy();
                expect(member.editor.deprecationMessage).toBeTruthy();
            }
        }
        expect(contract.authoring.members.every((member) => member.classification !== "internal")).toBe(true);
        expect(contract.editor.members.every((member) => member.classification !== "internal" && !member.deprecated)).toBe(true);
    });

    test.each(contract.indicators.types.map((indicator) => [indicator.conformanceTest, indicator]))("%s", (_testId, indicator) => {
        expect(indicator.conformanceTest).toBeTruthy();
        expect(typeof globalIndicatorRegistry.get(indicator.type)).toBe("function");
    });
});

describe("StrategyValidator consumes the generated contract", () => {
    test.each(contract.authoring.hooks.map((hook) => [hook.name, hook.name]))(
        "uses the contract lifecycle registry to reject async %s hooks",
        (_label, hookName) => {
            const source = { toString: () => "class AsyncProbe { async " + hookName + "() {} }" };
            const errors = [];
            StrategyValidator._checkAntiPatterns(source, errors, []);
            expect(errors.some((issue) => issue.code === "ASYNC_HOOK")).toBe(true);
        }
    );
    test("accepts an implemented data hook rather than inherited base dispatch methods", () => {
        class ValidStrategy extends Strategy {
            static symbols = ["EURUSD"];
            onBar(ctx, bar) { return null; }
        }
        const result = StrategyValidator.validate(ValidStrategy);
        expect(result.errors.some((issue) => issue.code === "MISSING_ENTRYPOINT")).toBe(false);
    });

    test("does not treat inherited base hooks as user-implemented entrypoints", () => {
        class MissingHookStrategy extends Strategy {
            static symbols = ["EURUSD"];
        }
        const result = StrategyValidator.validate(MissingHookStrategy);
        expect(result.errors.some((issue) => issue.code === "MISSING_ENTRYPOINT")).toBe(true);
    });

    test("validates declared indicator types against IndicatorRegistry", () => {
        class ValidIndicatorStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static indicators = { trend: { type: "EMA", period: 10 } };
            onBar(ctx, bar) { return null; }
        }
        const result = StrategyValidator.validate(ValidIndicatorStrategy);
        expect(result.info.some((issue) => issue.code === "INDICATOR_USED" && issue.message.includes("EMA"))).toBe(true);
        expect(result.warnings.some((issue) => issue.code === "UNKNOWN_INDICATOR")).toBe(false);
    });

    test("reports indicator types absent from IndicatorRegistry", () => {
        class InvalidIndicatorStrategy extends Strategy {
            static symbols = ["EURUSD"];
            static indicators = { trend: { type: "NOT_A_COREX_INDICATOR" } };
            onBar(ctx, bar) { return null; }
        }
        const result = StrategyValidator.validate(InvalidIndicatorStrategy);
        expect(result.warnings.some((issue) => issue.code === "UNKNOWN_INDICATOR")).toBe(true);
    });

    test("retains legacy generateSignal compatibility with a deprecation warning", () => {
        class LegacyStrategy extends Strategy {
            static symbols = ["EURUSD"];
            generateSignal(packet) { return null; }
        }
        const result = StrategyValidator.validate(LegacyStrategy);
        expect(result.errors.some((issue) => issue.code === "MISSING_ENTRYPOINT")).toBe(false);
        expect(result.warnings.some((issue) => issue.code === "DEPRECATED_GENERATE_SIGNAL")).toBe(true);
    });
});
