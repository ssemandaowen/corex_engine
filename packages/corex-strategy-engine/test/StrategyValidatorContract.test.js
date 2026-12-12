"use strict";

const StrategyValidator = require("../src/validation/StrategyValidator");
const { Strategy } = require("../src/Strategy");

function codes(result) {
    return [...result.errors, ...result.warnings].map((issue) => issue.code);
}

describe("StrategyValidator contract (R2)", () => {
    test("does not require nonexistent safeRule or isWarmedUp members", () => {
        class PlainStrategy extends Strategy {
            onBar() {
                if (!this.getLatestCandle()) throw new Error("no candle");
                return null;
            }
        }

        const result = StrategyValidator.validate(PlainStrategy);

        expect(codes(result)).not.toContain("UNGUARDED_THROW");
        expect(codes(result)).not.toContain("MISSING_WARMUP_GUARD");
    });

    test("reports async lifecycle hooks with a stable actionable code", () => {
        class AsyncStrategy extends Strategy {
            async onBar() { return null; }
        }

        const result = StrategyValidator.validate(AsyncStrategy);

        expect(result.valid).toBe(false);
        expect(codes(result)).toContain("ASYNC_HOOK");
    });

    test("issues carry a stable code, severity and message shape", () => {
        class AsyncStrategy extends Strategy {
            async onTick() { return null; }
        }

        const result = StrategyValidator.validate(AsyncStrategy);
        const issue = result.errors.find((entry) => entry.code === "ASYNC_HOOK");

        expect(issue).toMatchObject({ code: "ASYNC_HOOK", severity: "error" });
        expect(typeof issue.message).toBe("string");
        expect(issue.message.length).toBeGreaterThan(0);
    });
});
