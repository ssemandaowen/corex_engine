"use strict";

const { StrategyCompiler } = require("@core/services/strategyCompiler");

const source = (name, constructorBody = "") => [
    'const { Strategy } = require("corex-strategy-engine");',
    `class ${name} extends Strategy {`,
    `  constructor() { super(); ${constructorBody} }`,
    "  onBar() { return null; }",
    "}",
    `module.exports = ${name};`
].join("\n");

describe("StrategyCompiler dynamic symbol registration", () => {
    test("compiles a strategy with no declared symbols for runtime binding", async () => {
        const compiler = new StrategyCompiler();
        const result = await compiler.compile(source("DynamicSymbolStrategy"), "dynamic-symbol-strategy");

        try {
            expect(result.success).toBe(true);
            expect(result.metadata.symbols).toEqual([]);
            expect(result.instance.symbols).toEqual([]);
        } finally {
            result.instance?.destroy?.();
        }
    });

    test("deprecated class extraction also accepts an empty universe for runtime binding", async () => {
        const compiler = new StrategyCompiler();
        const result = await compiler.validateAndExtractClass(source("DynamicExtractStrategy"), "dynamic-extract-strategy");

        expect(result.ok).toBe(true);
        expect(result.metadata.symbols).toEqual([]);
    });

    test("normalizes a legacy singular symbol into the symbols array", async () => {
        const compiler = new StrategyCompiler();
        const result = await compiler.compile(
            source("LegacySymbolStrategy", 'this.symbol = "gbpusd";'),
            "legacy-symbol-strategy"
        );

        try {
            expect(result.success).toBe(true);
            expect(result.metadata.symbols).toEqual(["GBPUSD"]);
            expect(result.instance.symbols).toEqual(["GBPUSD"]);
        } finally {
            result.instance?.destroy?.();
        }
    });
});
