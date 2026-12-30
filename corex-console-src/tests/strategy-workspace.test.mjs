import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import {
  DiagnosticsSchema,
  StrategyDetailSchema,
  StrategyMutationResponseSchema,
  StrategySaveResponseSchema,
  StrategySchemaStateResponseSchema,
  ValidateResponseSchema,
} from "../src/core/contracts/strategies.ts";
import {
  coerceParamValue,
  countDiagnostics,
  defaultParamsFromSchema,
  formatSourceStats,
  paramDraftFromSchema,
  paramType,
  publicStrategyId,
  validateParamDraft,
} from "../src/features/strategies/lib/params.ts";
import { isDirty, useStrategyWorkspace } from "../src/features/strategies/state/workspace.ts";
import { registerStrategyModelDisposer } from "../src/features/strategies/lib/modelDisposalRegistry.ts";
import {
  readWorkspaceSnapshot,
  workspaceStorageKey,
  writeWorkspaceSnapshot,
} from "../src/features/strategies/state/workspacePersistence.ts";

async function loadActivityModule() {
  const entry = fileURLToPath(new URL("../src/features/strategies/lib/activity.ts", import.meta.url));
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

const activity = await loadActivityModule();

function makeDoc(overrides = {}) {
  return {
    id: "Momentum",
    name: "Momentum",
    code: "return 1",
    savedCode: "return 1",
    description: "",
    schema: {},
    params: {},
    symbols: ["EURUSD"],
    schemaStatus: "OK",
    createdAt: 1,
    updatedAt: 10,
    diagnostics: [],
    diagnosticsSource: "saved",
    diagnosticsAt: null,
    validationStatus: "unknown",
    staleAt: null,
    ...overrides,
  };
}

const store = () => useStrategyWorkspace.getState();

test("parses a strategy detail payload including an empty source", () => {
  const parsed = StrategyDetailSchema.parse({
    success: true,
    payload: {
      id: "Momentum",
      code: "",
      description: null,
      schema: { period: { type: "number", default: 14, min: 1 } },
      params: { period: 21 },
      scriptHash: "abc",
      createdAt: 1,
      updatedAt: 2,
    },
  });
  assert.equal(parsed.payload.schema.period.min, 1);
  assert.equal(parsed.payload.params.period, 21);
});

test("validate response models the backend verdict and source label", () => {
  const parsed = ValidateResponseSchema.parse({
    success: true,
    payload: {
      valid: false,
      checkedSource: "unsaved",
      checkedAt: 123,
      diagnostics: [{ severity: "error", message: "Unexpected token", line: 2, column: 7 }],
      schema: {},
      symbols: ["BTCUSD"],
    },
  });
  assert.equal(parsed.payload.valid, false);
  assert.equal(parsed.payload.diagnostics[0].column, 7);
  assert.equal(parsed.payload.symbols[0], "BTCUSD");
});

test("diagnostics reject a non-positive line and default severity", () => {
  assert.throws(() => DiagnosticsSchema.parse([{ message: "x", line: 0 }]));
  const [diag] = DiagnosticsSchema.parse([{ message: "x" }]);
  assert.equal(diag.severity, "error");
});

test("save response keeps the server revision used for stale checks", () => {
  const parsed = StrategySaveResponseSchema.parse({
    success: true,
    payload: { id: "Momentum", code: "return 2", schema: {}, params: {}, updatedAt: 99 },
  });
  assert.equal(parsed.payload.updatedAt, 99);
});

test("schema-state response carries compile errors without inventing a schema", () => {
  const parsed = StrategySchemaStateResponseSchema.parse({
    success: true,
    payload: { status: "COMPILE_ERROR", schema: {}, error: "boom" },
  });
  assert.equal(parsed.payload.status, "COMPILE_ERROR");
  assert.deepEqual(parsed.payload.schema, {});
});

test("mutation response accepts rename, metadata and partial payloads", () => {
  assert.equal(
    StrategyMutationResponseSchema.parse({ success: true, payload: { id: "Next", updatedAt: 5 } }).payload.updatedAt,
    5,
  );
  assert.equal(
    StrategyMutationResponseSchema.parse({ success: true, payload: { description: "hi" } }).payload.description,
    "hi",
  );
  assert.equal(StrategyMutationResponseSchema.parse({ success: true }).payload, undefined);
});

test("publicStrategyId strips only the internal scope prefix", () => {
  assert.equal(publicStrategyId("user-1::Momentum"), "Momentum");
  assert.equal(publicStrategyId("Momentum"), "Momentum");
  assert.equal(publicStrategyId(undefined), "");
  assert.equal(publicStrategyId("a::b::c"), "b::c");
});

test("defaults include falsy declared defaults and saved values win", () => {
  const schema = {
    period: { type: "number", default: 14 },
    enabled: { type: "boolean", default: false },
    offset: { type: "number", default: 0 },
    note: { type: "string" },
  };
  assert.deepEqual(defaultParamsFromSchema(schema), { period: 14, enabled: false, offset: 0 });
  assert.deepEqual(paramDraftFromSchema(schema, { period: 21 }), {
    period: 21,
    enabled: false,
    offset: 0,
  });
});

test("paramType maps engine aliases and falls back to string", () => {
  assert.equal(paramType({ type: "int" }), "integer");
  assert.equal(paramType({ type: "float" }), "number");
  assert.equal(paramType({ type: "bool" }), "boolean");
  assert.equal(paramType({ type: "json" }), "object");
  assert.equal(paramType({ type: "array" }), "array");
  assert.equal(paramType({}), "string");
});

test("coerceParamValue enforces declared constraints but leaves final authority to the server", () => {
  assert.deepEqual(coerceParamValue({ type: "boolean" }, "yes"), { ok: true, value: true });
  assert.equal(coerceParamValue({ type: "integer" }, "1.5").ok, false);
  assert.equal(coerceParamValue({ type: "number", min: 5 }, "3").error, "Must be at least 5.");
  assert.equal(coerceParamValue({ type: "number", max: 5 }, "6").error, "Must be at most 5.");
  assert.deepEqual(coerceParamValue({ type: "string", enum: ["a", 2] }, "2"), { ok: true, value: 2 });
  assert.equal(coerceParamValue({ type: "string", enum: ["a"] }, "b").ok, false);
  assert.equal(coerceParamValue({ type: "string", minLength: 3 }, "ab").ok, false);
  assert.equal(coerceParamValue({ type: "string", maxLength: 2 }, "abc").ok, false);
  assert.equal(coerceParamValue({ type: "string", pattern: "[" }, "anything").ok, true);
  assert.deepEqual(coerceParamValue({ type: "array" }, "[1,2]"), { ok: true, value: [1, 2] });
  assert.equal(coerceParamValue({ type: "object" }, "[1]").ok, false);
});

test("validateParamDraft reports only provided invalid values and fills defaults", () => {
  const schema = {
    period: { type: "number", min: 5, default: 14 },
    label: { type: "string" },
  };
  const result = validateParamDraft(schema, { period: "3", label: "" });
  assert.deepEqual(result.values, { label: "" });
  assert.deepEqual(result.errors, { period: "Must be at least 5." });

  const filled = validateParamDraft(schema, {});
  assert.deepEqual(filled.values, { period: 14 });
  assert.deepEqual(filled.errors, {});
});

test("countDiagnostics and formatSourceStats summarise the buffer", () => {
  assert.deepEqual(
    countDiagnostics([
      { severity: "error" },
      { severity: "warning" },
      { severity: "info" },
      { severity: "warning" },
    ]),
    { errors: 1, warnings: 2, total: 4 },
  );
  assert.deepEqual(formatSourceStats("a\nb"), { lines: 2, characters: 3 });
  assert.deepEqual(formatSourceStats(""), { lines: 0, characters: 0 });
});

test("eventTitle labels known server events and humanises unknown ones", () => {
  assert.equal(activity.eventTitle("STRATEGY_START"), "Strategy started");
  assert.equal(activity.eventTitle("SOMETHING_NEW"), "something new");
});

test("eventDetail prefers server-provided detail and truncates long objects", () => {
  assert.equal(activity.eventDetail({ type: "X", payload: { message: "done" } }), "done");
  assert.equal(activity.eventDetail({ type: "X", payload: {} }), "Server event received");
  const long = activity.eventDetail({ type: "X", payload: { message: { text: "x".repeat(300) } } });
  assert.ok(long.length <= 160);
  assert.ok(long.endsWith("…"));
});

test("eventMatchesStrategy uses only server-stamped identity", () => {
  const matches = activity.eventMatchesStrategy;
  assert.equal(matches({ type: "X", payload: {}, meta: { strategyId: "Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: {}, meta: { strategyId: "u-1::Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: { strategyName: "Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: {}, meta: { runtimeId: "rt-9" } }, "Momentum", ["rt-9"]), true);
  assert.equal(matches({ type: "X", payload: { message: "unrelated" } }, "Momentum", []), false);
  assert.equal(matches({ type: "X", payload: {} }, "", []), false);
});

test("isRuntimeEvent distinguishes instance lifecycle from console noise", () => {
  assert.equal(activity.isRuntimeEvent({ type: "STRATEGY_START", payload: {} }), true);
  assert.equal(activity.isRuntimeEvent({ type: "ORDER_FILLED", payload: {} }), true);
  assert.equal(activity.isRuntimeEvent({ type: "SYSTEM_LOG", payload: {} }), false);
  assert.equal(activity.isRuntimeEvent({ type: "STRATEGY_METRICS_TICK", payload: {} }), false);
  assert.equal(activity.isRuntimeEvent({ type: "STRATEGY_PLOT_UPDATE", payload: {} }), false);
});

test("workspace snapshots are isolated by user and validate their versioned shape", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const snapshotA = {
    version: 1,
    openStrategyIds: ["Momentum", "Breakout"],
    activeStrategyId: "Breakout",
    inspectorTab: "properties",
    dockTab: "runtime",
    dockOpen: false,
    explorerOpen: false,
    inspectorOpen: true,
    editorStates: {
      Momentum: { lineNumber: 42, column: 9, scrollTop: 812, scrollLeft: 0 },
      Breakout: { lineNumber: 7, column: 2, scrollTop: 0, scrollLeft: 0 },
    },
    editorPreferences: { fontSize: 15, minimap: false, wordWrap: "on" },
  };
  const snapshotB = {
    ...snapshotA,
    openStrategyIds: ["MeanReversion"],
    activeStrategyId: "MeanReversion",
  };
  assert.equal(writeWorkspaceSnapshot("user-a", snapshotA, storage), true);
  assert.equal(writeWorkspaceSnapshot("user-b", snapshotB, storage), true);
  assert.equal(workspaceStorageKey("user-a") === workspaceStorageKey("user-b"), false);
  assert.deepEqual(readWorkspaceSnapshot("user-a", storage), snapshotA);
  assert.deepEqual(readWorkspaceSnapshot("user-b", storage), snapshotB);
  values.set(workspaceStorageKey("user-a"), JSON.stringify({ ...snapshotA, version: 99 }));
  assert.equal(readWorkspaceSnapshot("user-a", storage), null);
});

test("workspace: opening an already-open document never clobbers unsaved edits", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().openDoc(makeDoc({ code: "server copy", savedCode: "server copy" }));
  assert.equal(store().docs.Momentum.code, "return 2");
  assert.equal(store().order.length, 1);
  assert.equal(store().activeId, "Momentum");
  assert.equal(isDirty(store().docs.Momentum), true);
});

test("workspace: closing the active tab selects its neighbour", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "A" }));
  store().openDoc(makeDoc({ id: "B" }));
  store().openDoc(makeDoc({ id: "C" }));
  store().closeDoc("B");
  assert.equal(store().activeId, "C");
  store().closeDoc("C");
  assert.equal(store().activeId, "A");
  store().closeDoc("A");
  assert.equal(store().activeId, null);
  assert.deepEqual(store().order, []);
});

test("workspace: saving records the new revision and clears stale/diagnostics", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().setDiagnostics("Momentum", [{ severity: "error", message: "x" }], "unsaved", "invalid");
  store().setStale("Momentum", 50);
  store().setSaved("Momentum", { code: "return 2", updatedAt: 60 });
  const doc = store().docs.Momentum;
  assert.equal(doc.savedCode, "return 2");
  assert.equal(doc.updatedAt, 60);
  assert.equal(doc.staleAt, null);
  assert.deepEqual(doc.diagnostics, []);
  assert.equal(doc.validationStatus, "valid");
  assert.equal(isDirty(doc), false);
});

test("workspace: a validation verdict does not resolve a stale conflict", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().setStale("Momentum", 50);
  store().setDiagnostics("Momentum", [], "unsaved", "valid", {});
  assert.equal(store().docs.Momentum.staleAt, 50);
  store().setSaved("Momentum", { code: "return 1", updatedAt: 60 });
  assert.equal(store().docs.Momentum.staleAt, null);
});

test("workspace: an explicit empty schema replaces the previous one", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ schema: { period: { type: "number" } } }));
  store().setDiagnostics("Momentum", [], "saved", "valid", {}, undefined);
  assert.deepEqual(store().docs.Momentum.schema, {});
  store().setSchema("Momentum", { size: { type: "number" } });
  store().setDiagnostics("Momentum", [], "saved", "valid");
  assert.deepEqual(store().docs.Momentum.schema, { size: { type: "number" } });
});

test("workspace: rename remaps identity, order and active tab", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "Old", name: "Old" }));
  store().openDoc(makeDoc({ id: "Other", name: "Other" }));
  store().updateCode("Old", "return 3");
  store().renameDoc("Old", "New", 77);
  assert.equal(store().docs.Old, undefined);
  assert.equal(store().docs.New.name, "New");
  assert.equal(store().docs.New.code, "return 3");
  assert.equal(store().docs.New.updatedAt, 77);
  assert.deepEqual(store().order, ["New", "Other"]);
  assert.equal(store().activeId, "Other");
  store().setActive("New");
  store().renameDoc("New", "Newer");
  assert.equal(store().activeId, "Newer");
  assert.equal(store().docs.Newer.updatedAt, 77, "rename without a revision keeps the old one");
});

test("workspace: metadata save bumps the revision without dirtying the source", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().applyMetadata("Momentum", "updated description", 80);
  const doc = store().docs.Momentum;
  assert.equal(doc.description, "updated description");
  assert.equal(doc.updatedAt, 80);
  assert.equal(doc.savedCode, "return 1");
  assert.equal(isDirty(doc), true);
});

test("workspace: reloading replaces the buffer and forgets unverified state", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "local edit");
  store().setDiagnostics("Momentum", [{ severity: "error", message: "x" }], "unsaved", "invalid");
  store().setStale("Momentum", 55);
  store().reloadedDoc("Momentum", {
    code: "server edit",
    description: "d",
    schema: {},
    params: {},
    updatedAt: 90,
  });
  const doc = store().docs.Momentum;
  assert.equal(doc.code, "server edit");
  assert.equal(doc.savedCode, "server edit");
  assert.equal(doc.schemaStatus, "OK", "schema status is untouched when not supplied");
  assert.equal(doc.updatedAt, 90);
  assert.equal(doc.staleAt, null);
  assert.equal(doc.validationStatus, "unknown");
  assert.deepEqual(doc.diagnostics, []);
});

test("workspace: inspector visibility toggles independently from the output dock", () => {
  store().clearWorkspace();
  assert.equal(store().inspectorOpen, true);
  store().toggleInspector();
  assert.equal(store().inspectorOpen, false);
  assert.equal(store().dockOpen, true);
  store().toggleInspector();
  assert.equal(store().inspectorOpen, true);
});

test("workspace: dock tabs open the dock and clearing resets all state", () => {
  store().clearWorkspace();
  store().toggleDock();
  assert.equal(store().dockOpen, false);
  store().setDockTab("runtime");
  assert.equal(store().dockOpen, true);
  assert.equal(store().dockTab, "runtime");
  store().openDoc(makeDoc());
  store().clearWorkspace();
  assert.deepEqual(store().docs, {});
  assert.equal(store().activeId, null);
  assert.equal(store().inspectorTab, "parameters");
  assert.deepEqual(store().editorStates, {});
});

test("workspace: editor cursor and scroll state survives tab changes and follows renamed tabs", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "Momentum" }));
  const viewState = { lineNumber: 18, column: 6, scrollTop: 420, scrollLeft: 12 };
  store().setEditorViewState("Momentum", viewState);
  assert.deepEqual(store().editorStates.Momentum, viewState);

  store().renameDoc("Momentum", "MomentumV2");
  assert.deepEqual(store().editorStates.MomentumV2, viewState);
  assert.equal(store().editorStates.Momentum, undefined);

  store().closeDoc("MomentumV2");
  assert.equal(store().editorStates.MomentumV2, undefined);
});

test("workspace: editor preferences are per-user workspace state and reset on identity clear", () => {
  store().clearWorkspace();
  store().setEditorPreferences({ fontSize: 16, minimap: false, wordWrap: "on" });
  assert.deepEqual(store().editorPreferences, { fontSize: 16, minimap: false, wordWrap: "on" });

  store().clearWorkspace();
  assert.deepEqual(store().editorPreferences, { fontSize: 13, minimap: true, wordWrap: "off" });
});

test("workspace: closing, renaming, or clearing tabs triggers registered Monaco model disposal", () => {
  const disposed = [];
  let clearedAll = 0;
  const unregister = registerStrategyModelDisposer(
    (id) => disposed.push(id),
    () => { clearedAll += 1; },
  );
  try {
    store().clearWorkspace();
    assert.equal(clearedAll, 1);

    store().openDoc(makeDoc({ id: "Alpha" }));
    store().openDoc(makeDoc({ id: "Beta" }));
    store().renameDoc("Alpha", "AlphaV2");
    store().closeDoc("Beta");
    store().clearWorkspace();

    assert.deepEqual(disposed, ["Alpha", "Beta"]);
    assert.equal(clearedAll, 2);
  } finally {
    unregister();
  }
});
