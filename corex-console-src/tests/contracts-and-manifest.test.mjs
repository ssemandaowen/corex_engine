import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AccountingSnapshotResponseSchema } from "../src/core/contracts/accounts.ts";
import {
  CapabilityDescriptorSchema,
  IntegrationDescriptorSchema,
  OperationStatusSchema,
} from "../src/core/contracts/integrations.ts";
import {
  isManifestAuthoringAllowed,
  normalizeStrategyManifest,
} from "../src/core/contracts/strategies.ts";

test("AccountingSnapshotResponseSchema preserves decimal strings and keeps null values as null", () => {
  const parsed = AccountingSnapshotResponseSchema.parse({
    success: true,
    payload: {
      accountId: "acc-1",
      bookId: "book-1",
      mode: "PAPER",
      currency: "USD",
      balance: "10000.50000000",
      cashByCurrency: { USD: "10000.50000000", EUR: "0.00" },
      equity: null,
      usedMargin: "0",
      availableMargin: null,
      marginLevel: null,
      openCount: 1,
      totalUnrealized: null,
      valuationStatus: "UNAVAILABLE",
      projectionVersion: 4,
      journalCount: 2,
      lineCount: 4,
      positions: {
        EURUSD: {
          instrumentId: "EURUSD",
          side: "LONG",
          quantity: "1.25",
          signedQuantity: "1.25",
          entryPrice: "1.08540",
          markPrice: null,
          markCurrency: "USD",
          marketValue: null,
          functionalMarketValue: null,
          unrealizedPnl: null,
          valuationStatus: "STALE_PRICE",
        },
      },
    },
  }).payload;

  assert.equal(parsed.balance, "10000.50000000");
  assert.equal(parsed.equity, null);
  assert.equal(parsed.usedMargin, "0");
  assert.equal(parsed.totalUnrealized, null);
  assert.equal(parsed.positions.EURUSD.markPrice, null);
  assert.equal(parsed.positions.EURUSD.valuationStatus, "STALE_PRICE");
});

test("Integration, capability, and operation status contracts parse discovery and single-operation responses", () => {
  const integration = IntegrationDescriptorSchema.parse({
    pluginId: "socketx-mt5",
    name: "Socket_X Bridge",
    status: "available",
    axes: ["data", "execution"],
  });
  assert.equal(integration.pluginId, "socketx-mt5");

  const capability = CapabilityDescriptorSchema.parse({
    pluginId: "socketx-mt5",
    capability: "market.history",
    axis: "data",
    supported: true,
    status: "READY",
  });
  assert.equal(capability.supported, true);

  const op = OperationStatusSchema.parse({
    messageId: "msg-42",
    accountId: "acc-1",
    status: "ACKNOWLEDGED",
    acknowledged: true,
    executed: false,
  });
  assert.equal(op.messageId, "msg-42");
  assert.equal(op.status, "ACKNOWLEDGED");
  assert.equal(op.acknowledged, true);
  assert.equal(op.executed, false);

  const liveIntegration = IntegrationDescriptorSchema.parse({
    id: "twelvedata",
    pluginId: "twelvedata",
    name: "twelvedata",
    axis: "data",
    version: "1.0.0",
    status: "available",
    verified: false,
    capabilities: [{ id: "historical", supported: true }, { id: "replay", supported: false }],
  });
  assert.equal(liveIntegration.capabilities?.length, 2);
});

test("normalizeStrategyManifest classifies supported vs internal/deprecated/removed members and indicators", () => {
  const normalized = normalizeStrategyManifest({
    success: true,
    payload: {
      version: "1.0.0",
      sourceFingerprint: "abc123fingerprint",
      members: [
        { name: "buy", path: "this.buy", kind: "method", signature: "this.buy(qty, opts)" },
        { name: "_internalTick", path: "this._internalTick", kind: "method", internal: true },
        { name: "hiddenMethod", id: "method.hidden", editor: { visible: false } },
        { name: "oldOrder", path: "this.oldOrder", kind: "method", deprecated: true },
        { name: "purgedHook", path: "this.purgedHook", kind: "method", status: "removed" },
      ],
      removed: [
        { id: "removed.next", name: "next", kind: "method", classification: "removed", reason: "Phantom entry removed" },
      ],
      indicators: {
        registrySource: "src/IndicatorRegistry.js",
        types: [
          { type: "AD", cost: "O(n)", summary: "AD indicator", insertText: 'type: "AD"' },
          { type: "LegacyRsi", category: "momentum", deprecated: true },
        ],
      },
    },
  }, "\"abc123fingerprint\"");

  assert.equal(normalized.version, "1.0.0");
  assert.equal(normalized.sourceFingerprint, "abc123fingerprint");
  assert.equal(normalized.members.length, 6);
  const authoringMembers = normalized.members.filter((m) => isManifestAuthoringAllowed(m.classification));
  assert.deepEqual(authoringMembers.map((m) => m.name), ["buy"]);
  assert.equal(normalized.members.filter((m) => m.classification === "removed").length, 2);

  const authoringIndicators = normalized.indicators.filter((i) => isManifestAuthoringAllowed(i.classification));
  assert.deepEqual(authoringIndicators.map((i) => i.name), ["AD"]);
  assert.equal(authoringIndicators[0]?.insertText, 'type: "AD"');
});

test("No nonexistent per-strategy manifest or operation list routes exist in frontend source", () => {
  const strategiesApiSource = readFileSync(new URL("../src/core/api/strategies.ts", import.meta.url), "utf8");
  const integrationsApiSource = readFileSync(new URL("../src/core/api/integrations.ts", import.meta.url), "utf8");

  assert.match(strategiesApiSource, /\/api\/strategies\/manifest/);
  assert.doesNotMatch(strategiesApiSource, /strategies\/\$\{.*\}\/manifest/);
  assert.match(integrationsApiSource, /\/api\/operations\/\$\{encodeURIComponent\(messageId\)\}/);
  assert.doesNotMatch(integrationsApiSource, /http\.get\(["']\/api\/operations["']\)/);
});
