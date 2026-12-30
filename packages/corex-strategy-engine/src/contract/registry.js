"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { version: PACKAGE_VERSION } = require("../../package.json");
const { Strategy, MAX_ALLOWED_LOOKBACK } = require("../Strategy");
const { ContextBuilder } = require("../ContextBuilder");
const { getStrategyApi } = require("../StrategyIntrospection");
const ta = require("../ta");
const util = require("../util");
const { globalIndicatorRegistry } = require("../IndicatorRegistry");
const { PARAMETER_DIALECT } = require("../params/spec");
const { PARAMETER_RESOLUTION_ORDER } = require("../params/resolve");

const API_VERSION = "1.0.0";
const MANIFEST_SCHEMA_VERSION = "1.0.0";
const SUPPORTED_API_VERSIONS = ">=1.0.0 <2.0.0";
let contractCache = null;

function deepFreeze(value) {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
    for (const child of Object.values(value)) deepFreeze(child);
    return Object.freeze(value);
}

const D = [
["hook.onStart","onStart","hook","src/Strategy.js","onStart(ctx)","Runtime initialization hook.","Runs once after warmup and state restore, immediately before the first selected data hook.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{snippet:"onStart(ctx) {\n  \n}"}],
["hook.onBar","onBar","hook","src/Strategy.js","onBar(ctx, bar)","Completed-bar decision hook.","Runs for each accepted completed bar in candle-based processing.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{role:"data-entrypoint",snippet:"onBar(ctx, bar) {\n  return null;\n}"}],
["hook.onTick","onTick","hook","src/Strategy.js","onTick(ctx, tick)","Tick decision hook.","Runs for accepted tick packets when tick processing is selected; configured indicators advance on completed bars.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{role:"data-entrypoint",snippet:"onTick(ctx, tick) {\n  return null;\n}"}],
["hook.onFill","onFill","hook","src/Strategy.js","onFill(ctx, fill)","Confirmed-fill notification hook.","Runs once for a host-confirmed fill; the original fill payload is passed through and the hook must not return a signal.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{snippet:"onFill(ctx, fill) {\n  \n}"}],
["hook.onStop","onStop","hook","src/Strategy.js","onStop(ctx)","Runtime teardown hook.","Runs at most once during teardown and may run even when onStart never ran.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{snippet:"onStop(ctx) {\n  \n}"}],
["hook.onPlot","onPlot","hook","src/Strategy.js","onPlot(ctx, bar)","Optional plotting-only surface.","Runs for historical and live completed bars to publish explicit chart values through ctx.plot(); it cannot submit orders or mutate trading state.","AUTHORING_GUIDE.md#optional-plotting-only-onplot",{role:"plotting-only",snippet:"onPlot(ctx, bar) {\n  ctx.plot(\"fastEma\", ctx.indicators.fastEma.value, { placement: \"overlay\", type: \"line\" });\n}"}],

["static.symbols","symbols","static","src/Strategy.js","static symbols: string[]","Default strategy symbol universe.","Declares default symbols; the host may supply runtime symbol binding.","AUTHORING_GUIDE.md#3-static-strategy-declarations",{snippet:"static symbols = [\"EURUSD\"];"}],
["static.timeframe","timeframe","static","src/Strategy.js","static timeframe: string","Default strategy timeframe.","Declares the default timeframe used when the host does not supply one.","AUTHORING_GUIDE.md#3-static-strategy-declarations",{snippet:"static timeframe = \"1m\";"}],
["static.lookback","lookback","static","src/Strategy.js","static lookback: number","Required history depth.","Declares a positive finite history requirement; the runtime enforces the 100,000-bar maximum.","AUTHORING_GUIDE.md#3-static-strategy-declarations",{snippet:"static lookback = 100;"}],
["static.params","params","static","src/ParamSchema.js","static params: ParameterSchema","Strategy parameter schema.","Declares parameter keys and values using the package-owned parameter dialect.","AUTHORING_GUIDE.md#4-parameters-schema-defaults-and-runtime-values",{snippet:"static params = { period: { type: \"integer\", default: 14, min: 1 } };"}],
["static.indicators","indicators","static","src/IndicatorManager.js","static indicators: IndicatorDefinitions","Configured incremental indicators.","Declares named indicator instances; each type is resolved through IndicatorRegistry.","AUTHORING_GUIDE.md#7-configured-indicators",{snippet:"static indicators = { trend: { type: \"EMA\", period: 20 } };"}],

["method.entryLong","entryLong","method","src/Strategy.js","entryLong(params = {})","Create a long-entry signal.","Creates a normalized ENTER/LONG signal and updates package-local position state; it does not place an order.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"entryLong({ quantity: 1, price: ctx.close })"}],
["method.entryShort","entryShort","method","src/Strategy.js","entryShort(params = {})","Create a short-entry signal.","Creates a normalized ENTER/SHORT signal and updates package-local position state; it does not place an order.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"entryShort({ quantity: 1, price: ctx.close })"}],
["method.exitLong","exitLong","method","src/Strategy.js","exitLong(params = {})","Create a long-exit signal.","Creates an EXIT/LONG signal and updates package-local position state.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"exitLong({ price: ctx.close })"}],
["method.exitShort","exitShort","method","src/Strategy.js","exitShort(params = {})","Create a short-exit signal.","Creates an EXIT/SHORT signal and updates package-local position state.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"exitShort({ price: ctx.close })"}],
["method.exitAll","exitAll","method","src/Strategy.js","exitAll(params = {})","Create a flat/close signal.","Creates an EXIT/FLAT signal; the host remains responsible for routing and execution.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"exitAll({ price: ctx.close })"}],
["method.flipToLong","flipToLong","method","src/Strategy.js","flipToLong(params = {})","Queue a long reversal.","Queues an opposite-side entry for the next processing step after the current exposure is exited.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{}],
["method.flipToShort","flipToShort","method","src/Strategy.js","flipToShort(params = {})","Queue a short reversal.","Queues an opposite-side entry for the next processing step after the current exposure is exited.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{}],
["method.series","series","method","src/Strategy.js","series(symbol, field = \"close\", n = null)","Read trailing numeric history.","Returns a trailing series for the requested symbol and candle field.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{snippet:"series(ctx.symbol, \"close\", 50)"}],
["method.getActiveCandle","getActiveCandle","method","src/Strategy.js","getActiveCandle(symbol = this.symbols[0])","Read the active candle.","Returns the active candle currently held by the strategy data manager.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{}],
["method.getLatestCandle","getLatestCandle","method","src/Strategy.js","getLatestCandle(symbol = this.symbols[0])","Read the latest stored candle.","Returns the latest stored candle for the requested symbol.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{}],
["method.getPlotDelta","getPlotDelta","method","src/Strategy.js","getPlotDelta()","Read pending plot telemetry.","Returns plot-buffer series and mark deltas for the host telemetry consumer.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{}],
["method.updateParams","updateParams","method","src/Strategy.js","updateParams(newParams = {})","Apply a validated parameter patch.","Validates a parameter patch and reseeds configured indicators when accepted values change.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{}],
["method.pos","pos","method","src/Strategy.js","pos(state, symbol, set = false)","Read or update local position state.","Reads or mutates the package-local position manager; it is not an account ledger or risk authority.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{}],
["method.sizePosition","sizePosition","method","src/StrategyRuntimeUtils.js","sizePosition({ price, symbol, riskPct = 1, minQty = 0, maxQty, step, fallbackQty = 1 })","Internal indicative quantity calculator.","Uses an attached broker snapshot for package-owned default sizing; it is not an author-facing or authoritative risk check.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{classification:"internal",stability:"stable",editorVisible:false,implementationStatus:"verified-with-divergence",divergence:"Reads broker account snapshot through the package runtime attachment; host risk remains authoritative."}],

["method.buy","buy","method","src/Strategy.js","buy(params)","Deprecated long-entry alias.","Compatibility alias for entryLong; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"entryLong",deprecationMessage:"Use entryLong() or ctx.go.long()."}],
["method.sell","sell","method","src/Strategy.js","sell(params)","Deprecated short-entry alias.","Compatibility alias for entryShort; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"entryShort",deprecationMessage:"Use entryShort() or ctx.go.short()."}],
["method.exit","exit","method","src/Strategy.js","exit(params)","Deprecated flat-exit alias.","Compatibility alias for exitAll; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"exitAll",deprecationMessage:"Use exitAll() or ctx.flat()."}],
["method.long","long","method","src/Strategy.js","long(params)","Deprecated long-entry alias.","Compatibility alias for entryLong; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"entryLong",deprecationMessage:"Use entryLong() or ctx.go.long()."}],
["method.short","short","method","src/Strategy.js","short(params)","Deprecated short-entry alias.","Compatibility alias for entryShort; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"entryShort",deprecationMessage:"Use entryShort() or ctx.go.short()."}],
["method.close","close","method","src/Strategy.js","close(params)","Deprecated flat-exit alias.","Compatibility alias for exitAll; retained for existing strategies.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{deprecated:true,replacedBy:"exitAll",deprecationMessage:"Use exitAll() or ctx.flat()."}],
["method.generateSignal","generateSignal","method","src/Strategy.js","generateSignal(packet, context = {})","Deprecated signal-generation override.","Legacy override fallback retained for compatibility; new strategies should implement onBar or onTick.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{deprecated:true,replacedBy:"onBar/onTick",deprecationMessage:"Use onBar(ctx, bar) or onTick(ctx, tick)."}],

["internal.applyFlip","applyFlip","method","src/Strategy.js","applyFlip(symbol)","Internal queued reversal processor.","Applies the reversal queued by flipToLong or flipToShort; not an author entrypoint.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.getAccountSnapshot","getAccountSnapshot","method","src/StrategyRuntimeUtils.js","getAccountSnapshot()","Internal safe account snapshot accessor.","Returns only immutable balance/equity fields supplied by the trusted runtime host; it does not retain or expose a broker/driver reference.","AUTHORING_GUIDE.md#12-security-and-ownership-boundaries",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.getLookbackWindow","getLookbackWindow","method","src/StrategyRuntimeUtils.js","getLookbackWindow(symbol)","Internal lookback-window accessor.","Returns the strategy data manager's lookback window; use series() for the authoring surface.","AUTHORING_GUIDE.md#10-strategy-methods-and-helpers",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.getStateSnapshot","getStateSnapshot","method","src/Strategy.js","getStateSnapshot()","Internal runtime status snapshot.","Returns runtime identity/status metadata for host consumers; not an authoring method.","AUTHORING_GUIDE.md#12-security-and-ownership-boundaries",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.isWarmedUp","isWarmedUp","method","src/StrategyRuntimeUtils.js","isWarmedUp(symbol)","Internal warmup status helper.","Reads the package data manager warmup state; author code should use ctx.hasBars() or ctx.requireBars().","AUTHORING_GUIDE.md#6-context-object-reference",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.resetState","resetState","method","src/Strategy.js","resetState()","Internal state reset operation.","Clears runtime-local history and position state during teardown; not an authoring method.","AUTHORING_GUIDE.md#12-security-and-ownership-boundaries",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.destroy","destroy","method","src/Strategy.js","destroy()","Internal strategy teardown operation.","Performs idempotent package teardown and bounded state flush; host lifecycle owns invocation.","AUTHORING_GUIDE.md#12-security-and-ownership-boundaries",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.onMarketData","onMarketData","method","src/Strategy.js","onMarketData(packet, context = {})","Internal host dispatch entrypoint.","Routes host packets to the selected data hook; it is not an author lifecycle hook.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.processData","_processData","method","src/Strategy.js","_processData(packet, meta = {})","Internal packet processing pipeline.","Normalizes packets, updates history/context/indicators and invokes captured user hooks.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.captureHooks","_captureAndShadowHooks","method","src/Strategy.js","_captureAndShadowHooks()","Internal hook capture and dispatch wiring.","Captures subclass hook implementations and installs runtime dispatch wrappers.","AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.evaluatePlotHistorical","_evaluatePlotHistorical","method","src/Strategy.js","_evaluatePlotHistorical(frames)","Internal historical plot evaluation.","Advances no trading hooks and invokes only the optional plotting surface while walking historical frames.","AUTHORING_GUIDE.md#optional-plotting-only-onplot",{classification:"internal",stability:"stable",editorVisible:false}],
["internal.evaluatePlotLive","_evaluatePlotLive","method","src/Strategy.js","_evaluatePlotLive(packet, isBar, indicatorFrame)","Internal live plot evaluation.","Invokes the optional plotting surface after indicator updates on a completed live bar.","AUTHORING_GUIDE.md#optional-plotting-only-onplot",{classification:"internal",stability:"stable",editorVisible:false}],

["context.position","ctx.position","contextField","src/ContextBuilder.js","ctx.position: PositionSnapshot","Package-local position snapshot.","Contains side, entryPrice, size and unrealizedPnL; it is not the authoritative account ledger.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.engine","ctx.engine","contextField","src/ContextBuilder.js","ctx.engine: RuntimeTelemetry","Runtime telemetry.","Contains mode, barsReceived and connected; barsReceived currently reports 0/1 rather than a cumulative count.","AUTHORING_GUIDE.md#6-context-object-reference",{implementationStatus:"verified-with-divergence",divergence:"barsReceived is assigned as 0/1 from currentBar presence, not incremented as a count."}],
["context.params","ctx.params","contextField","src/ContextBuilder.js","ctx.params: object","Resolved strategy parameters.","Exposes the effective strategy parameter object to hooks.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.state","ctx.state","contextField","src/ContextBuilder.js","ctx.state: StrategyStateStore","Strategy-local persistent state store.","Provides key-value state scoped to the strategy runtime.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.indicators","ctx.indicators","contextField","src/ContextBuilder.js","ctx.indicators: Record<string, Indicator>","Configured indicator instances.","Exposes configured package indicators by the keys declared in static indicators.","AUTHORING_GUIDE.md#7-configured-indicators",{}],
["context.ta","ctx.ta","contextField","src/ContextBuilder.js","ctx.ta: TAHelpers","Technical-analysis helper namespace.","Provides the small package-owned TA helper set.","AUTHORING_GUIDE.md#8-ta-and-utility-helpers",{}],
["context.util","ctx.util","contextField","src/ContextBuilder.js","ctx.util: UtilityHelpers","Utility helper namespace.","Provides rounding and simple quantity calculation helpers.","AUTHORING_GUIDE.md#8-ta-and-utility-helpers",{}],
["context.symbol","ctx.symbol","contextField","src/ContextBuilder.js","ctx.symbol: string","Current packet symbol.","Uses the current packet symbol or the strategy default.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.price","ctx.price","contextField","src/ContextBuilder.js","ctx.price: number","Current packet price.","For fill hooks, reflects the confirmed fill price.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.close","ctx.close","contextField","src/ContextBuilder.js","ctx.close: number","Current packet close.","Contains the current packet close value.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.time","ctx.time","contextField","src/ContextBuilder.js","ctx.time: number","Current packet timestamp.","For fill hooks, reflects fill time or the host's current-time fallback.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.isBar","ctx.isBar","contextField","src/ContextBuilder.js","ctx.isBar: boolean","Current packet type flag.","True when the current hook context represents a completed bar.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.barTime","ctx.barTime","contextField","src/ContextBuilder.js","ctx.barTime: number","Current completed-bar timestamp.","Uses the packet timestamp for bars and current completed-bar time or zero for non-bar packets.","AUTHORING_GUIDE.md#6-context-object-reference",{}],
["context.go","ctx.go","contextField","src/ContextBuilder.js","ctx.go: StrategyCommands","Strategy command namespace.","Contains the long, short, scale and protect intent helpers.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{}],
["context.flat","ctx.flat","command","src/ContextBuilder.js","ctx.flat(qty?, price?)","Create a flat/close intent.","Calls the strategy close helper using the current symbol and supplied or current close price.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"ctx.flat()"}],
["context.hasBars","ctx.hasBars","helper","src/ContextBuilder.js","ctx.hasBars(count = 1, symbol = ctx.symbol)","Check completed-bar history depth.","Returns true when the requested completed-bar history exists.","AUTHORING_GUIDE.md#6-context-object-reference",{snippet:"ctx.hasBars(20)"}],
["context.requireBars","ctx.requireBars","helper","src/ContextBuilder.js","ctx.requireBars(count = 1, indicatorName = null, symbol = ctx.symbol)","Guard history and indicator readiness.","Returns false when history is insufficient or the requested indicator is not ready.","AUTHORING_GUIDE.md#6-context-object-reference",{snippet:"ctx.requireBars(20, \"trend\")"}],
["context.plot","ctx.plot","helper","src/ContextBuilder.js","ctx.plot(name, value)","Append a plot point.","Writes strategy telemetry to the bounded plot buffer; it does not place orders.","AUTHORING_GUIDE.md#6-context-object-reference",{snippet:"ctx.plot(\"close\", bar.close)"}],
["context.mark","ctx.mark","helper","src/ContextBuilder.js","ctx.mark(name, message)","Append a telemetry marker.","Writes a timestamped marker to the bounded plot buffer.","AUTHORING_GUIDE.md#6-context-object-reference",{snippet:"ctx.mark(\"signal\", \"Long setup\")"}],

["command.goLong","ctx.go.long","command","src/ContextBuilder.js","ctx.go.long(qty?, price?)","Create a long-entry intent.","Calls the strategy long-entry helper; quantity defaults to 1 and price defaults to ctx.close.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"ctx.go.long()"}],
["command.goShort","ctx.go.short","command","src/ContextBuilder.js","ctx.go.short(qty?, price?)","Create a short-entry intent.","Calls the strategy short-entry helper; quantity defaults to 1 and price defaults to ctx.close.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"ctx.go.short()"}],
["command.goScale","ctx.go.scale","command","src/ContextBuilder.js","ctx.go.scale(qty?, price?)","Create a scale-in intent.","Calls the long-entry helper with allowScaling enabled.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{snippet:"ctx.go.scale()"}],
["command.goProtect","ctx.go.protect","command","src/ContextBuilder.js","ctx.go.protect({ sl?, tp?, trailPct? })","Experimental protection intent.","Returns a PROTECT object for the current symbol; this value is not part of the canonical INTENTS set and is not normalized by the normal signal path.","AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",{classification:"internal",stability:"experimental",editorVisible:false,implementationStatus:"verified-with-divergence",divergence:"Returns intent PROTECT, which is absent from canonical INTENTS and bypasses normal signal normalization; hidden from authoring/editor until OD-03 is resolved."}]
];

const TA_HELPER_METADATA = {
    crossover: {
        signature: "ctx.ta.crossover(a, b)",
        summary: "Detect an upward crossing.",
        semantics: "Returns true when a moves from less than or equal to b on the previous sample to greater than b on the current sample. Inputs may be scalars or { value, prev } samples."
    },
    crossunder: {
        signature: "ctx.ta.crossunder(a, b)",
        summary: "Detect a downward crossing.",
        semantics: "Returns true when a moves from greater than or equal to b on the previous sample to less than b on the current sample. Inputs may be scalars or { value, prev } samples."
    },
    highest: {
        signature: "ctx.ta.highest(arr, length)",
        summary: "Read a trailing maximum.",
        semantics: "Returns the highest value in the last length elements of an array-like series; returns 0 for empty or non-positive windows."
    },
    lowest: {
        signature: "ctx.ta.lowest(arr, length)",
        summary: "Read a trailing minimum.",
        semantics: "Returns the lowest value in the last length elements of an array-like series; returns 0 for empty or non-positive windows."
    },
    rising: {
        signature: "ctx.ta.rising(arr, length = 1)",
        summary: "Check for consecutive increases.",
        semantics: "Returns true only when each of the last length values is strictly greater than its preceding value."
    },
    falling: {
        signature: "ctx.ta.falling(arr, length = 1)",
        summary: "Check for consecutive decreases.",
        semantics: "Returns true only when each of the last length values is strictly less than its preceding value."
    },
    change: {
        signature: "ctx.ta.change(arr, length = 1)",
        summary: "Calculate a trailing value change.",
        semantics: "Returns the latest series value minus the value length positions earlier; returns 0 when the series is too short."
    }
};
const UTIL_HELPER_METADATA = {
    round: {
        signature: "ctx.util.round(val, decimals = 2)",
        summary: "Round a numeric value.",
        semantics: "Rounds value to the requested number of decimal places, defaulting to two."
    },
    positionSize: {
        signature: "ctx.util.positionSize(capital, riskPct, stopLossPips)",
        summary: "Calculate indicative quantity from a fixed risk amount.",
        semantics: "Returns capital multiplied by riskPct / 100 and divided by stopLossPips; returns 1 when stopLossPips is missing or non-positive. This helper is not a host risk control."
    }
};

for (const name of Object.keys(ta).sort()) {
    const metadata = TA_HELPER_METADATA[name];
    if (!metadata) throw new Error("Missing strategy contract metadata for TA helper: " + name);
    D.push(["helper.ta." + name, "ctx.ta." + name, "helper", "src/ta.js", metadata.signature, metadata.summary, metadata.semantics, "AUTHORING_GUIDE.md#8-ta-and-utility-helpers", { snippet: "ctx.ta." + name + "(...)" }]);
}
for (const name of Object.keys(util).sort()) {
    const metadata = UTIL_HELPER_METADATA[name];
    if (!metadata) throw new Error("Missing strategy contract metadata for utility helper: " + name);
    D.push(["helper.util." + name, "ctx.util." + name, "helper", "src/util.js", metadata.signature, metadata.summary, metadata.semantics, "AUTHORING_GUIDE.md#8-ta-and-utility-helpers", { snippet: "ctx.util." + name + "(...)" }]);
}

function defineMember(row) {
    const [id, name, kind, owner, signature, summary, semantics, docsAnchor, options = {}] = row;
    const deprecated = options.deprecated === true;
    const stability = options.stability || (deprecated ? "deprecated" : "stable");
    const classification = options.classification || (deprecated ? "deprecated" : "canonical");
    return {
        id, name, kind, owner, signature, summary, semantics,
        implemented: true,
        implementationStatus: options.implementationStatus || (deprecated ? "deprecated" : "verified"),
        classification,
        stability,
        since: "1.0.0",
        deprecated,
        replacedBy: options.replacedBy || null,
        conformanceTest: "contract." + id.replace(/[^A-Za-z0-9]+/g, "."),
        docsAnchor,
        editor: {
            visible: options.editorVisible !== false && !deprecated && classification !== "internal",
            ...(options.snippet ? { snippet: options.snippet } : {}),
            docs: docsAnchor,
            ...(options.deprecationMessage ? { deprecationMessage: options.deprecationMessage } : {})
        },
        ...(options.role ? { role: options.role } : {}),
        ...(options.divergence ? { divergence: options.divergence } : {})
    };
}

const MEMBERS = D.map(defineMember);

function createContextProbe() {
    const strategy = {
        env: { mode: "PAPER" }, symbols: ["EURUSD"], params: {}, state: {},
        currentBar: null, dataManager: { isWarmedUp: () => false },
        positions: { get: () => null }, series: () => [],
        buy: () => null, sell: () => null, close: () => null,
        plotBuffer: { plot() {}, mark() {} }
    };
    const builder = new ContextBuilder(strategy, null);
    builder.ensureInitialized();
    return builder.ctx;
}

function normalizeIndicatorType(value) {
    const normalized = String(value || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    return normalized === "ICHIMOKUCLOUDBOUNDS" ? "ICHIMOKU" : normalized;
}

function readIndicatorDivergences() {
    const reportPath = path.resolve(__dirname, "../../test/reference/DIVERGENCE.md");
    const lines = fs.readFileSync(reportPath, "utf8").split(/\r?\n/);
    return lines.filter((line) => line.trim().startsWith("|"))
        .map((line) => {
            const cells = line.split("|");
            return [cells[1], cells[2], cells[3], cells[4], cells.slice(5, -1).join("|")].map((cell) => String(cell || "").trim());
        })
        .filter((cells) => cells.length === 5 && cells[0] && cells[0] !== "Type" && !/^-+$/.test(cells[0]))
        .map(([type, production, reference, delta, detail]) => ({
            type,
            production,
            reference,
            delta,
            detail,
            evidence: ["docs/KNOWN_ISSUES.md#2-indicator-correctness-and-parity-follow-ups", "test/reference/DIVERGENCE.md"]
        }));
}

function getRuntimeSurface() {
    const context = createContextProbe();
    return {
        strategyMethods: getStrategyApi(Strategy.prototype),
        privateDispatchMethods: ["_processData", "_captureAndShadowHooks", "_evaluatePlotHistorical", "_evaluatePlotLive"].filter((name) => typeof Strategy.prototype[name] === "function").sort(),
        contextFields: Object.keys(context).sort(),
        contextCommands: Object.keys(context.go || {}).sort(),
        taHelpers: Object.keys(context.ta || {}).filter((name) => typeof context.ta[name] === "function").sort(),
        utilHelpers: Object.keys(context.util || {}).filter((name) => typeof context.util[name] === "function").sort(),
        indicatorTypes: globalIndicatorRegistry.listMetadata().map((entry) => entry.type).sort()
    };
}

function stableStringify(value) {
    if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
    if (value && typeof value === "object") {
        return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + stableStringify(value[key])).join(",") + "}";
    }
    return JSON.stringify(value);
}

function isRuntimeMember(entry, surface) {
    if (entry.kind === "hook" || entry.kind === "method" || entry.kind === "plot") {
        return surface.strategyMethods.includes(entry.name) || surface.privateDispatchMethods.includes(entry.name);
    }
    if (entry.kind === "contextField") return surface.contextFields.includes(entry.name.split(".")[1]);
    if (entry.kind === "command") {
        const parts = entry.name.split(".");
        return parts[1] === "go"
            ? surface.contextCommands.includes(parts[2])
            : surface.contextFields.includes(parts[1]);
    }
    if (entry.kind === "helper") {
        const parts = entry.name.split(".");
        if (parts[1] === "ta") return surface.taHelpers.includes(parts[2]);
        if (parts[1] === "util") return surface.utilHelpers.includes(parts[2]);
        return surface.contextFields.includes(parts[1]);
    }
    return false;
}

function getContractIntegrity(members, surface) {
    const runtimeEntries = members.filter((entry) => entry.kind !== "static");
    const implemented = runtimeEntries.filter((entry) => isRuntimeMember(entry, surface));
    const missingImplementations = runtimeEntries
        .filter((entry) => entry.role !== "plotting-only")
        .filter((entry) => !isRuntimeMember(entry, surface))
        .map((entry) => entry.id);
    const publicStrategyEntries = members.filter((entry) => (entry.kind === "hook" || entry.kind === "method" || entry.kind === "plot") && !entry.name.startsWith("_"));
    const declaredStrategyMethods = new Set(publicStrategyEntries.map((entry) => entry.name));
    const unclassifiedStrategyMethods = surface.strategyMethods.filter((name) => !declaredStrategyMethods.has(name));
    const contextTopLevel = new Set(members.filter((entry) => entry.name.startsWith("ctx.")).map((entry) => entry.name.split(".")[1]));
    const unclassifiedContextFields = surface.contextFields.filter((name) => !contextTopLevel.has(name));
    const declaredCommands = new Set(members.filter((entry) => entry.name.startsWith("ctx.go.")).map((entry) => entry.name.split(".")[2]));
    const unclassifiedContextCommands = surface.contextCommands.filter((name) => !declaredCommands.has(name));
    const declaredTa = new Set(members.filter((entry) => entry.name.startsWith("ctx.ta.")).map((entry) => entry.name.split(".")[2]));
    const unclassifiedTaHelpers = surface.taHelpers.filter((name) => !declaredTa.has(name));
    const declaredUtil = new Set(members.filter((entry) => entry.name.startsWith("ctx.util.")).map((entry) => entry.name.split(".")[2]));
    const unclassifiedUtilHelpers = surface.utilHelpers.filter((name) => !declaredUtil.has(name));
    const declaredPrivate = new Set(members.filter((entry) => entry.name.startsWith("_")).map((entry) => entry.name));
    const unclassifiedPrivateDispatchMethods = surface.privateDispatchMethods.filter((name) => !declaredPrivate.has(name));
    return {
        missingImplementations,
        unclassifiedStrategyMethods,
        unclassifiedContextFields,
        unclassifiedContextCommands,
        unclassifiedTaHelpers,
        unclassifiedUtilHelpers,
        unclassifiedPrivateDispatchMethods,
        runtimeMemberCount: implemented.length
    };
}

function getStrategyContract() {
    if (contractCache) return contractCache;
    const runtimeSurface = getRuntimeSurface();
    const indicatorDivergences = readIndicatorDivergences();
    const divergenceByType = new Map(indicatorDivergences.map((entry) => [normalizeIndicatorType(entry.type), entry]));
    const indicators = globalIndicatorRegistry.listMetadata().map((entry) => {
        const divergence = divergenceByType.get(normalizeIndicatorType(entry.type)) || null;
        return {
            type: entry.type,
            aliases: [...entry.aliases].sort(),
            cost: entry.cost,
            version: entry.version,
            implementationStatus: divergence ? "verified-with-divergence" : "verified",
            verificationScope: "three-seed full-series reference fixture; absolute tolerance 1e-9",
            divergence: divergence ? divergence.detail : null,
            evidence: divergence ? divergence.evidence : [],
            signature: "ctx.indicators.<name> (type: " + entry.type + ")",
            summary: entry.type + " incremental indicator.",
            documentation: "Configured through static indicators and read from ctx.indicators.",
            insertText: "type: \"" + entry.type + "\"",
            conformanceTest: "contract.indicator." + entry.type.replace(/[^A-Za-z0-9]+/g, ".")
        };
    }).sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
    const members = MEMBERS.map((entry) => ({ ...entry, editor: { ...entry.editor } }));
    const runtimeMembers = members.filter((entry) => isRuntimeMember(entry, runtimeSurface));
    const integrity = getContractIntegrity(members, runtimeSurface);
    const driftKeys = Object.keys(integrity).filter((key) => Array.isArray(integrity[key]) && integrity[key].length > 0);
    if (driftKeys.length > 0) {
        const error = new Error("Strategy contract drift detected: " + driftKeys.map((key) => key + "=" + integrity[key].join(",")).join("; "));
        error.code = "STRATEGY_CONTRACT_DRIFT";
        error.integrity = integrity;
        throw error;
    }
    const hooks = runtimeMembers.filter((entry) => entry.kind === "hook" && entry.role !== "plotting-only");
    const dataEntrypoints = hooks.filter((entry) => entry.role === "data-entrypoint").map((entry) => entry.name);
    const methodEntries = runtimeMembers.filter((entry) => entry.kind === "method");
    const contextEntries = runtimeMembers.filter((entry) => entry.kind === "contextField" || entry.kind === "helper");
    const commandEntries = runtimeMembers.filter((entry) => entry.kind === "command");
    const plotEntries = runtimeMembers.filter((entry) => entry.role === "plotting-only");
    const indicatorDivergenceEntries = indicators.filter((entry) => entry.implementationStatus === "verified-with-divergence")
        .map((entry) => ({ id: "indicator." + entry.type, member: entry.type, detail: entry.divergence, evidence: entry.evidence }));
    const memberDivergences = members
        .filter((entry) => entry.implementationStatus === "verified-with-divergence")
        .map((entry) => ({ id: entry.id, member: entry.name, detail: entry.divergence }));
    const divergences = [...memberDivergences, ...indicatorDivergenceEntries];
    const params = {
        dialectVersion: PARAMETER_DIALECT.version,
        types: [...PARAMETER_DIALECT.types],
        constraints: [...PARAMETER_DIALECT.constraints],
        resolution: [...PARAMETER_RESOLUTION_ORDER].reverse()
    };
    const contract = {
        manifestSchemaVersion: MANIFEST_SCHEMA_VERSION,
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        apiVersion: API_VERSION,
        packageVersion: PACKAGE_VERSION,
        package: "corex-strategy-engine",
        generatedFrom: { package: "corex-strategy-engine", commit: null },
        status: "draft",
        sourceFingerprint: null,
        supportedApiVersions: SUPPORTED_API_VERSIONS,
        limits: { maxLookbackBars: MAX_ALLOWED_LOOKBACK, backtestCandleCap: 5000 },
        lifecycle: {
            hooks: hooks.map((entry) => entry.name),
            dispatchEntry: members.find((entry) => entry.id === "internal.onMarketData").name,
            candleBasedDefault: true
        },
        hooks,
        plotSurfaces: plotEntries,
        methods: methodEntries,
        context: contextEntries,
        commands: commandEntries,
        params,
        runtime: { lifecycle: hooks, members: runtimeMembers, surface: runtimeSurface, integrity },
        authoring: {
            module: "CommonJS class extending Strategy; module.exports = StrategyClass",
            statics: members.filter((entry) => entry.kind === "static"),
            hooks,
            members: runtimeMembers.filter((entry) => entry.classification !== "internal"),
            dataEntrypoints
        },
        editor: {
            members: members.filter((entry) => entry.editor.visible && (entry.kind === "static" || runtimeMembers.includes(entry))),
            hidden: members.filter((entry) => !entry.editor.visible).map((entry) => ({ id: entry.id, name: entry.name, classification: entry.classification, stability: entry.stability, deprecated: entry.deprecated, replacedBy: entry.replacedBy }))
        },
        parameters: { dialect: PARAMETER_DIALECT, resolutionOrder: [...PARAMETER_RESOLUTION_ORDER], source: "src/params/spec.js and src/params/resolve.js" },
        indicators: { registrySource: "src/IndicatorRegistry.js", types: indicators, divergences: indicatorDivergenceEntries },
        validation: {
            validator: "src/validation/StrategyValidator.js",
            diagnostics: ["INVALID_CLASS", "MISSING_INHERITANCE", "INVALID_SYMBOLS", "EMPTY_SYMBOLS", "INVALID_LOOKBACK", "ASYNC_HOOK", "INFINITE_LOOP", "UNKNOWN_INDICATOR"]
        },
        security: {
            trustModel: "trusted-server-side",
            sandboxed: false,
            forbidden: ["require", "import", "eval", "Function", "process", "fs", "net", "http", "https", "child_process", "worker_threads", "timers"]
        },
        performance: { status: "unmeasured", evidence: null },
        compatibility: { supportedApiVersions: SUPPORTED_API_VERSIONS, deprecationWindow: "one MINOR apiVersion plus migration evidence" },
        docs: ["docs/AUTHORING_GUIDE.md", "src/strategyTemplate.txt", "test/reference/DIVERGENCE.md"],
        entrypoints: dataEntrypoints,
        removed: [
            { id: "removed.next", name: "next", kind: "method", classification: "removed", reason: "Not implemented by the current Strategy runtime; the legacy manifest entry was phantom." },
            { id: "removed.safeRule", name: "safeRule", kind: "method", classification: "removed", reason: "Not implemented by the current Strategy runtime; the legacy validator expectation was stale." }
        ],
        members,
        divergences
    };
    contract.sourceFingerprint = "sha256:" + crypto.createHash("sha256").update(stableStringify(contract)).digest("hex");
    contractCache = deepFreeze(contract);
    return contractCache;
}

module.exports = { API_VERSION, MANIFEST_SCHEMA_VERSION, getRuntimeSurface, getStrategyContract };
