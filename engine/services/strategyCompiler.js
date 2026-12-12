"use strict";

/**
 * CoreX Strategy Compiler
 *
 * Two distinct operations:
 *
 * 1. validateAndExtractClass(code, id)
 *    Used at BOOT TIME by strategyLoader.
 *    Compiles code → extracts StrategyClass constructor + schema + metadata.
 *    Destroys the temporary instance immediately. Nothing kept in memory.
 *    Returns: { ok, StrategyClass, schema, metadata, error }
 *
 * 2. compile(code, id)   [KEPT for backwards compat / legacy path]
 *    Full 6-phase pipeline that returns a live instance.
 *    Used ONLY at RUN TIME when instantiation is intentional.
 *    Caller is responsible for calling instance.destroy() when done.
 *
 * The security scan (validateStrategyCode) MUST run before either operation.
 * strategyLoader handles this in its Phase 2 (VALIDATION) — the compiler
 * trusts that security scan has already passed when called.
 */

const { loadStrategyModule } = require("./strategyModuleResolver");
const { bus, EVENTS } = require("@events/bus");
const logger  = require("@utils/logger");
const { getStrategyApi } = require("corex-strategy-engine");
const { TIME } = require("@config/constants");
const { assertSafeInstance } = require("corex-strategy-engine");

const log = logger.createModuleLogger("STRATEGY_COMPILER", {
    category: "strategy",
    ui:       true,
    uiLevels: ["warn", "error"],
});

const METHOD_CANDIDATES = ["next", "onBar", "onTick", "_processData"];

function getDeclaredSymbols(instance) {
    const declared = Array.isArray(instance?.symbols) ? instance.symbols : [];
    const symbols = declared
        .map((symbol) => String(symbol == null ? "" : symbol).trim())
        .filter(Boolean);
    if (symbols.length) return symbols;

    const legacySymbol = typeof instance?.symbol === "string" ? instance.symbol.trim() : "";
    return legacySymbol ? [legacySymbol.toUpperCase()] : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal: load a JS module from a string (no filesystem)
// ─────────────────────────────────────────────────────────────────────────────

function _loadModuleFromString(code, id) {
    return loadStrategyModule(code, id);
}

// ─────────────────────────────────────────────────────────────────────────────
// Result types
// ─────────────────────────────────────────────────────────────────────────────

class CompilationResult {
    constructor(success, instance = null, error = null, metadata = {}) {
        this.success   = success;
        this.instance  = instance;
        this.error     = error;
        this.metadata  = metadata;
        this.timestamp = Date.now();
    }

    static success(instance, metadata = {}) {
        return new CompilationResult(true, instance, null, metadata);
    }

    static failure(error, metadata = {}) {
        return new CompilationResult(false, null, error, metadata);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// StrategyCompiler
// ─────────────────────────────────────────────────────────────────────────────

class StrategyCompiler {
    constructor() {
        this.stats = {
            totalCompilations:     0,
            successfulCompilations: 0,
            failedCompilations:    0,
            averageCompileTimeMs:  0,
            compileTimes:          [],
        };
        log.info("StrategyCompiler initialized");
    }

    // ─────────────────────────────────────────────────────────────────────────
    // PRIMARY: Boot-time class extraction — NO persistent instance
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Load strategy code, extract the constructor function and schema.
     * Creates a TEMPORARY instance to read schema/metadata, then destroys it.
     * The StrategyClass constructor is returned for later use by startStrategy().
     *
    /**
     * @deprecated Use StrategyCompiler.compile() instead.
     * This method creates a throwaway instance which triggers the BaseStrategy
     * constructor fully (including StrategyStateStore init) and was never
     * called by any internal code path after Round 6. Kept for API compat only.
     *
     * @param {string} code - Strategy source (already security-scanned)
     * @param {string} id   - Strategy identifier
     * @returns {{ ok, StrategyClass, schema, metadata, error }}
     */
    async validateAndExtractClass(code, id) {
        try {
            // Load module → get the constructor
            const StrategyClass = _loadModuleFromString(code, id);

            if (typeof StrategyClass !== "function") {
                return { ok: false, error: "Strategy must export a class or constructor function" };
            }
            if (!StrategyClass.prototype) {
                return { ok: false, error: "Strategy export must be a class with a prototype" };
            }

            // Create a TEMPORARY instance to extract metadata
            const tmp = new StrategyClass();
            assertSafeInstance(tmp, StrategyClass);

            // Validate required fields
            // Empty universes are valid for strategies that bind their symbol at runtime.
            const symbols = getDeclaredSymbols(tmp);

            const hasMethod = METHOD_CANDIDATES.some(m => typeof tmp[m] === "function");
            if (!hasMethod) {
                return {
                    ok:    false,
                    error: `Strategy must implement one of: ${METHOD_CANDIDATES.join(", ")}`
                };
            }

            // Extract schema. A throwing defineSchema() must not fail the
            // compile, but it has to be observable: an empty schema otherwise
            // looks identical to "this strategy has no parameters".
            let schema = {};
            let schemaError = null;
            try {
                if (typeof tmp.defineSchema === "function") {
                    schema = tmp.defineSchema() || {};
                } else if (tmp.schema && typeof tmp.schema === "object") {
                    schema = { ...tmp.schema };
                }
            } catch (e) {
                schemaError = e.message || String(e);
                log.warn(`[${id}] Schema extraction failed: ${schemaError}`);
            }

            // Collect metadata
            const metadata = {
                symbols:          symbols,
                timeframe:        tmp.timeframe || "1m",
                lookback:         Number(tmp.lookback || 0),
                max_data_history: Number(tmp.max_data_history || 500),
                className:        StrategyClass.name || id,
                compiledAt:       Date.now(),
                codeLength:       code.length,
                schemaError,
            };

            // ── Destroy temporary instance now ────────────────────────────────
            if (typeof tmp.destroy === "function") {
                try { tmp.destroy(); } catch (_) {}
            }
            // Explicitly null any refs the tmp held
            // (GC will handle the rest, but this signals intent)

            return { ok: true, StrategyClass, schema, schemaError, metadata };

        } catch (err) {
            return { ok: false, error: `Class extraction failed: ${err.message}` };
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SECONDARY: Full pipeline compile — returns a live instance
    // Used by strategyLoader.startStrategy() internally via _compileToClass,
    // and kept here for any caller that needs a live instance directly.
    // ─────────────────────────────────────────────────────────────────────────

    async compile(code, id) {
        const start = process.hrtime.bigint();
        this.stats.totalCompilations++;

        try {
            const StrategyClass = _loadModuleFromString(code, id);

            if (typeof StrategyClass !== "function") {
                this.stats.failedCompilations++;
                return CompilationResult.failure("Strategy must export a class");
            }

            const instance = new StrategyClass();
            assertSafeInstance(instance, StrategyClass);

            // Extract schema during full compile to unblock loader persistence.
            // A throw is recorded rather than swallowed: callers need to tell
            // "declared no parameters" apart from "defineSchema() is broken".
            let schema = {};
            let schemaError = null;
            try {
                if (typeof instance.defineSchema === "function") {
                    schema = instance.defineSchema() || {};
                } else if (instance.schema && typeof instance.schema === "object") {
                    schema = { ...instance.schema };
                }
            } catch (e) {
                schemaError = e.message || String(e);
                log.warn(`[${id}] schema extraction failed during compile: ${schemaError}`);
            }

            // An empty declared universe is valid: SymbolBinder resolves the
            // selected instrument at runtime for dynamic-registration strategies.
            // Normalize legacy singular `symbol` declarations into the shared array.
            const symbols = getDeclaredSymbols(instance);
            instance.symbols = symbols;

            const hasMethod = METHOD_CANDIDATES.some(m => typeof instance[m] === "function");
            if (!hasMethod) {
                if (typeof instance.destroy === "function") instance.destroy();
                this.stats.failedCompilations++;
                return CompilationResult.failure(
                    `Must implement one of: ${METHOD_CANDIDATES.join(", ")}`
                );
            }

            if (!instance.timeframe) instance.timeframe = TIME.DEFAULT_TIMEFRAMES?.[0] || "1m";

            const methods = getStrategyApi(instance);
            instance.__corexCompiled = true;
            instance.__corexCompiledAt = Date.now();

            const end    = process.hrtime.bigint();
            const timeMs = Number(end - start) / 1e6;

            this.stats.successfulCompilations++;
            this.stats.compileTimes.push(timeMs);
            if (this.stats.compileTimes.length > 100) this.stats.compileTimes.shift();
            this.stats.averageCompileTimeMs =
                this.stats.compileTimes.reduce((a, b) => a + b, 0) / this.stats.compileTimes.length;

            log.info(`[COMPILE] ${id} OK in ${timeMs.toFixed(2)}ms`);

            return CompilationResult.success(instance, {
                id,
                className:  StrategyClass.name || id,
                methods:    methods,
                symbols,
                timeframe:  instance.timeframe,
                schema,
                schemaError,
                compiledAt: Date.now(),
                compileTimeMs: timeMs,
            });

        } catch (err) {
            this.stats.failedCompilations++;
            log.error(`[COMPILE] ${id} failed: ${err.message}`);
            bus.emit(EVENTS.SYSTEM.ERROR, {
                source:     "strategy_compiler",
                strategyId: id,
                message:    err.message,
            });
            return CompilationResult.failure(err.message, { id, exception: err.stack });
        }
    }

    getStats() {
        return { ...this.stats };
    }
}

module.exports = {
    StrategyCompiler,
};