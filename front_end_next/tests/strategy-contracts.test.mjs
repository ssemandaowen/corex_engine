import test from "node:test";
import assert from "node:assert/strict";
import { StrategyListSchema } from "../src/core/contracts/strategies.ts";
import { StrategyManifestResponseSchema } from "../src/core/contracts/strategyManifest.ts";

test("accepts the observed strategy-list envelope and declared metadata", () => {
  const result = StrategyListSchema.parse({
    success: true,
    payload: [{
      id: "Momentum",
      name: "Momentum",
      symbols: ["EURUSD", "BTCUSD"],
      schema: { period: { type: "number" } },
      schemaStatus: "OK",
      params: { period: 14 },
      lastModified: 1795680000000,
      status: "STOPPED",
    }],
  });
  assert.equal(result.payload[0].symbols[1], "BTCUSD");
  assert.equal(result.payload[0].status, "STOPPED");
});

test("accepts the generated strategy manifest contract and retains removed/internal metadata", () => {
  const result = StrategyManifestResponseSchema.parse({
    success: true,
    payload: {
      apiVersion: "1.0.0",
      manifestSchemaVersion: "1.0",
      sourceFingerprint: "sha256:c15d4d735008b298f69e5459abbd95ca42cd0a8f25340c23774b66d7b64f82bd",
      editor: {
        members: [{ id: "lifecycle.onStart", name: "onStart", kind: "lifecycle", classification: "canonical", stability: "stable", implemented: true, owner: "Strategy", editorVisible: true }],
      },
      removed: ["next", "safeRule"],
    },
  });
  assert.equal(result.payload.editor.members[0].classification, "canonical");
  assert.deepEqual(result.payload.removed, ["next", "safeRule"]);
});

test("rejects malformed strategy identity instead of rendering it", () => {
  assert.throws(() => StrategyListSchema.parse({
    success: true,
    payload: [{ name: "Missing ID" }],
  }));
});
