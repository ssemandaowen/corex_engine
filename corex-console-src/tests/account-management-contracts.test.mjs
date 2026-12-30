import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  TradingAccountsResponseSchema,
  ConnectorCatalogResponseSchema,
  AccountConnectionsResponseSchema,
  AccountSettingsResponseSchema,
  FundsMovementsResponseSchema,
  FundsTransferResponseSchema,
  AccountDiagnosticsResponseSchema,
} from "../src/core/contracts/accounts.ts";
import { toApiError } from "../src/core/api/errorFormat.ts";
import {
  formatDecimalDisplay,
  isSettingEditable,
  redactObjectSecrets,
  formatMovementDirection,
  descriptorKey,
} from "../src/features/accounts/lib/format.ts";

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

test("account settings contract validates schema-driven risk controls and provenance", () => {
  const result = AccountSettingsResponseSchema.parse({
    success: true,
    payload: {
      schemaVersion: 1,
      settingsVersion: 4,
      values: { maxDrawdownPct: 12.5 },
      effective: { maxDrawdownPct: 12.5, applyPolicy: "NEXT_RUNTIME" },
      provenance: { maxDrawdownPct: "ACCOUNT_SETTING" },
      updatedAt: "2026-12-14T10:00:00.000Z",
      schema: [{
        key: "maxDrawdownPct",
        label: "Max Drawdown (%)",
        type: "number",
        unit: "percent",
        min: 1,
        max: 95,
        default: 20,
        mutability: "editable",
        applyPolicy: "NEXT_RUNTIME",
      }],
    },
  });
  assert.equal(result.payload.settingsVersion, 4);
  assert.equal(result.payload.effective.applyPolicy, "NEXT_RUNTIME");
  assert.equal(result.payload.provenance.maxDrawdownPct, "ACCOUNT_SETTING");
  assert.equal(descriptorKey(result.payload.schema[0]), "maxDrawdownPct");
  assert.equal(isSettingEditable(result.payload.schema[0]), true);
  assert.equal(isSettingEditable({ mutability: "readOnly" }), false);
});

test("funds movements and transfer contracts preserve decimals and refreshPending", () => {
  const history = FundsMovementsResponseSchema.parse({
    success: true,
    payload: {
      limit: 50,
      movements: [{
        movementId: "mov_1",
        type: "deposit",
        amount: "5000.00",
        currency: "USD",
        reason: "Manual account funding",
        reference: "INIT-1",
        journalId: "jrn_99",
        createdAt: "2026-12-14T10:05:00.000Z",
      }],
    },
  });
  assert.equal(history.payload.movements.length, 1);
  assert.equal(formatMovementDirection(history.payload.movements[0]), "DEPOSIT");

  const transfer = FundsTransferResponseSchema.parse({
    success: true,
    payload: {
      movement: history.payload.movements[0],
      accounting: null,
      refreshPending: true,
    },
  });
  assert.equal(transfer.payload.refreshPending, true);
  assert.equal(transfer.payload.accounting, null);
});

test("diagnostics contract supports runtime risk pins and accounting availability", () => {
  const diag = AccountDiagnosticsResponseSchema.parse({
    success: true,
    payload: {
      generatedAt: "2026-12-14T10:10:00.000Z",
      account: { accountId: "cx_pap_01", type: "paper", label: "Research", status: "active", isDefault: true },
      settings: {
        schemaVersion: 1,
        settingsVersion: 2,
        values: { maxDrawdownPct: 10 },
        effective: { maxDrawdownPct: 10 },
        provenance: { maxDrawdownPct: "ACCOUNT_SETTING" },
      },
      connections: [{
        connectionId: "conn_1",
        connectorType: "twelvedata",
        axis: "data",
        hasSecrets: true,
        config: { apiKey: "leak_test", endpoint: "https://api.twelvedata.com" },
      }],
      runtimes: [{
        runtimeId: "rt_1",
        strategyName: "TrendAlpha",
        symbol: "EUR/USD",
        mode: "PAPER",
        actualState: "RUNNING",
        dataConnectionId: "conn_1",
        risk: {
          schemaVersion: 1,
          settingsVersion: 1,
          maxDrawdownPct: 20,
          initialAllocation: "10000.00",
          provenance: "ENGINE_DEFAULT",
          differsFromCurrent: true,
        },
      }],
      accounting: {
        status: "AVAILABLE",
        valuationStatus: "COMPLETE",
        currency: "USD",
        bookId: "book_1",
        asOf: "2026-12-14T10:10:00.000Z",
      },
    },
  });
  assert.equal(diag.payload.runtimes[0].risk?.differsFromCurrent, true);
  assert.equal(diag.payload.accounting?.status, "AVAILABLE");
  const redacted = redactObjectSecrets(diag.payload.connections[0].config);
  assert.equal(redacted.apiKey, "[REDACTED]");
  assert.equal(redacted.endpoint, "https://api.twelvedata.com");
});

test("formatDecimalDisplay preserves null/undefined as Unavailable instead of zero", () => {
  assert.deepEqual(formatDecimalDisplay(null, "USD"), { text: "Unavailable", unavailable: true });
  assert.deepEqual(formatDecimalDisplay(undefined, "USD"), { text: "Unavailable", unavailable: true });
  assert.deepEqual(formatDecimalDisplay("1234.56", "USD"), { text: "1234.56 USD", unavailable: false });
});

test("toApiError extracts runtimeIds on dependent runtime conflicts and handles ERR_NGROK_3200", () => {
  const conflict = toApiError({
    isAxiosError: true,
    response: {
      status: 409,
      data: {
        error: "CONNECTION_HAS_DEPENDENT_RUNTIMES",
        message: "Stop dependent runtimes before deleting connection.",
        runtimeIds: ["rt_101", "rt_102"],
      },
    },
  });
  assert.equal(conflict.code, "CONNECTION_HAS_DEPENDENT_RUNTIMES");
  assert.deepEqual(conflict.runtimeIds, ["rt_101", "rt_102"]);

  const offlineTunnel = toApiError({
    isAxiosError: true,
    response: {
      status: 404,
      data: "ERR_NGROK_3200: The endpoint sanitary-deduct-jab.ngrok-free.dev is offline.",
    },
  });
  assert.equal(offlineTunnel.code, "TUNNEL_UPSTREAM_OFFLINE");
  assert.match(offlineTunnel.message, /ERR_NGROK_3200/);
});

test("accounts workspace uses permanent delete endpoint and exposes no raw JSON account settings editor", () => {
  const apiSource = readFileSync(new URL("../src/core/api/accounts.ts", import.meta.url), "utf8");
  const pageSource = readFileSync(new URL("../src/features/accounts/pages/AccountsPage.tsx", import.meta.url), "utf8");
  const riskSource = readFileSync(new URL("../src/features/accounts/components/AccountRiskSection.tsx", import.meta.url), "utf8");
  assert.equal(apiSource.includes("revokeConnection"), false);
  assert.equal(pageSource.includes("revokeConnection"), false);
  assert.equal(riskSource.includes("<textarea"), false);
});

