import {
  AccountConnectionResponseSchema,
  AccountConnectionsResponseSchema,
  ConnectorCatalogResponseSchema,
  TradingAccountResponseSchema,
  TradingAccountsResponseSchema,
} from "../contracts/accounts";
import { http } from "./http";

export const accountsApi = {
  async list() {
    const response = await http.get("/api/accounts");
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
  async connectorCatalog() {
    const response = await http.get("/api/accounts/connector-types");
    return ConnectorCatalogResponseSchema.parse(response.data).payload;
  },
  async connections(accountId: string) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/connections`);
    return AccountConnectionsResponseSchema.parse(response.data).payload;
  },
  async createConnection(accountId: string, connectorType: string, config: Record<string, unknown>, secrets: Record<string, string>) {
    const response = await http.post(`/api/accounts/${encodeURIComponent(accountId)}/connections`, {
      connectorType, config, secrets,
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
  async revokeConnection(accountId: string, connectionId: string) {
    await http.delete(`/api/accounts/${encodeURIComponent(accountId)}/connections/${encodeURIComponent(connectionId)}`);
  },
};
