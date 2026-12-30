import test from "node:test";
import assert from "node:assert/strict";
import {
  TradingAccountsResponseSchema,
  ConnectorCatalogResponseSchema,
  AccountConnectionsResponseSchema,
  AccountSnapshotResponseSchema,
} from "../src/core/contracts/accounts.ts";

test("accepts PAPER and LIVE account identities with archive/default metadata", () => {
  const result = TradingAccountsResponseSchema.parse({
    success: true,
    payload: [
      { accountId: "cx_pap_01", userId: "user-1", type: "paper", label: "Research", isDefault: true, status: "active" },
      { accountId: "cx_liv_01", userId: "user-1", type: "live", label: "Broker", isDefault: false, status: "archived" },
    ],
  });
  assert.equal(result.payload[0].isDefault, true);
  assert.equal(result.payload[1].status, "archived");
});

test("accepts a server-defined connector catalog without hardcoded provider names", () => {
  const result = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [{
      connectorType: "future_provider",
      axis: "data",
      schema: {
        config: { endpoint: { type: "string", required: true }, enabled: { type: "boolean", default: true } },
        secrets: ["accessToken"],
      },
    }],
  });
  assert.equal(result.payload[0].connectorType, "future_provider");
  assert.equal(result.payload[0].schema.secrets[0], "accessToken");
});

test("accepts journal-derived account snapshot strings and unavailable valuation", () => {
  const result = AccountSnapshotResponseSchema.parse({
    success: true,
    payload: {
      accountId: "cx_pap_01",
      bookId: "book-1",
      mode: "PAPER",
      currency: "USD",
      balance: "1000.000000000000000000",
      cashByCurrency: { USD: "1000.000000000000000000" },
      equity: null,
      usedMargin: null,
      availableMargin: null,
      marginLevel: null,
      positions: {
        EURUSD: {
          symbol: "EURUSD",
          instrumentId: "fx:EURUSD",
          side: "long",
          quantity: "100",
          signedQuantity: "100",
          entryPrice: null,
          markPrice: null,
          markCurrency: null,
          marketValue: null,
          functionalMarketValue: null,
          unrealizedPnl: null,
          valuationStatus: "MISSING",
        },
      },
      openCount: 1,
      totalUnrealized: null,
      valuationStatus: "MISSING",
    },
  });
  assert.equal(result.payload.balance, "1000.000000000000000000");
  assert.equal(result.payload.equity, null);
  assert.equal(result.payload.positions.EURUSD.valuationStatus, "MISSING");
});

test("normalizes legacy connector axis labels returned by the running API", () => {
  const result = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [
      { connectorType: "legacy_market_feed", axis: "market-data", schema: { config: {}, secrets: [] } },
      { connectorType: "legacy_broker", axis: "broker", schema: { config: {}, secrets: [] } },
    ],
  });
  assert.equal(result.payload[0].axis, "data");
  assert.equal(result.payload[1].axis, "execution");
  const unknownAxis = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [{ connectorType: "future_adapter", axis: "analytics", schema: { config: {}, secrets: [] } }],
  });
  assert.equal(unknownAxis.payload[0].axis, "other");
});

test("connection contract exposes masked credential metadata, never raw secrets", () => {
  const result = AccountConnectionsResponseSchema.parse({
    success: true,
    payload: [{
      connectionId: "connection-1",
      accountId: "cx_pap_01",
      connectorType: "future_provider",
      status: "active",
      settingsVersion: 3,
      hasSecrets: true,
      maskedKeys: { accessToken: "••••abcd" },
      config: { endpoint: "https://provider.example" },
    }],
  });
  assert.equal(result.payload[0].settingsVersion, 3);
  assert.equal(result.payload[0].maskedKeys.accessToken, "••••abcd");
  assert.equal("secrets" in result.payload[0], false);
});
