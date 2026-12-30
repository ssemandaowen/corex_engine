import {
  AccountConnectionResponseSchema,
  AccountConnectionsResponseSchema,
  AccountDiagnosticsResponseSchema,
  AccountSettingsResponseSchema,
  AccountingSnapshotResponseSchema,
  ConnectorCatalogResponseSchema,
  FundsMovementsResponseSchema,
  FundsTransferResponseSchema,
  TradingAccountResponseSchema,
  TradingAccountsResponseSchema,
} from "../contracts/accounts";
import { http } from "./http";

export interface FundsTransferInput {
  amount: number;
  currency: string;
  reason: string;
  reference?: string;
  idempotencyKey: string;
}

function extractSignal(arg?: AbortSignal | { signal?: AbortSignal }): AbortSignal | undefined {
  if (!arg) return undefined;
  if (typeof (arg as AbortSignal).aborted === "boolean") return arg as AbortSignal;
  return (arg as { signal?: AbortSignal }).signal;
}

export const accountsApi = {
  async list(arg?: AbortSignal | { signal?: AbortSignal }) {
    const response = await http.get("/api/accounts", { signal: extractSignal(arg) });
    return TradingAccountsResponseSchema.parse(response.data).payload;
  },
  async create(type: "paper" | "live", label: string) {
    const response = await http.post("/api/accounts", { type, label: label || undefined });
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async setDefault(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/default`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async archive(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/archive`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async restore(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/restore`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async accounting(accountId: string, signal?: AbortSignal) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/accounting`, { signal });
    return AccountingSnapshotResponseSchema.parse(response.data).payload;
  },
  async getSettings(accountId: string, signal?: AbortSignal) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/settings`, { signal });
    return AccountSettingsResponseSchema.parse(response.data).payload;
  },
  async updateSettings(accountId: string, expectedSettingsVersion: number, settings: Record<string, unknown>) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/settings`, {
      expectedSettingsVersion,
      settings,
    });
    return AccountSettingsResponseSchema.parse(response.data).payload;
  },
  async listFundsMovements(accountId: string, limit = 50, signal?: AbortSignal) {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/funds/movements`, {
      params: { limit: bounded },
      signal,
    });
    return FundsMovementsResponseSchema.parse(response.data).payload;
  },
  async depositFunds(accountId: string, input: FundsTransferInput) {
    const response = await http.post(`/api/accounts/${encodeURIComponent(accountId)}/funds/deposit`, {
      amount: input.amount,
      currency: input.currency,
      reason: input.reason,
      ...(input.reference ? { reference: input.reference } : {}),
      idempotencyKey: input.idempotencyKey,
    });
    return FundsTransferResponseSchema.parse(response.data).payload;
  },
  async withdrawFunds(accountId: string, input: FundsTransferInput) {
    const response = await http.post(`/api/accounts/${encodeURIComponent(accountId)}/funds/withdrawal`, {
      amount: input.amount,
      currency: input.currency,
      reason: input.reason,
      ...(input.reference ? { reference: input.reference } : {}),
      idempotencyKey: input.idempotencyKey,
    });
    return FundsTransferResponseSchema.parse(response.data).payload;
  },
  async diagnostics(accountId: string, signal?: AbortSignal) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/diagnostics`, { signal });
    return AccountDiagnosticsResponseSchema.parse(response.data).payload;
  },
  async connectorCatalog(signal?: AbortSignal) {
    const response = await http.get("/api/accounts/connector-types", { signal });
    return ConnectorCatalogResponseSchema.parse(response.data).payload;
  },
  async connections(accountId: string, signal?: AbortSignal) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/connections`, { signal });
    return AccountConnectionsResponseSchema.parse(response.data).payload;
  },
  async createConnection(accountId: string, connectorType: string, config: Record<string, unknown>, secrets: Record<string, string>) {
    const response = await http.post(`/api/accounts/${encodeURIComponent(accountId)}/connections`, {
      connectorType,
      config,
      secrets,
    });
    return AccountConnectionResponseSchema.parse(response.data).payload;
  },
  async updateConnection(accountId: string, connectionId: string, config: Record<string, unknown>, secrets: Record<string, string>) {
    const response = await http.put(
      `/api/accounts/${encodeURIComponent(accountId)}/connections/${encodeURIComponent(connectionId)}`,
      { config, secrets },
    );
    return AccountConnectionResponseSchema.parse(response.data).payload;
  },
  async deleteConnection(accountId: string, connectionId: string) {
    await http.delete(`/api/accounts/${encodeURIComponent(accountId)}/connections/${encodeURIComponent(connectionId)}`);
  },
};
