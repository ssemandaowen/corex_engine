import { RuntimeListSchema } from "../contracts/runtimes";
import { http } from "./http";

export const runtimesApi = {
  async start(strategyId: string, input: { accountId: string; symbol: string; timeframe: string; params?: Record<string, unknown> }) {
    const response = await http.post(`/api/run/start/${encodeURIComponent(strategyId)}`, {
      mode: "PAPER",
      accountId: input.accountId,
      symbol: input.symbol,
      timeframe: input.timeframe,
      params: input.params || {},
    });
    if (!response.data?.success || !response.data?.payload?.runtimeId) {
      throw new Error(response.data?.message || response.data?.error || "Runtime start request failed.");
    }
    return response.data.payload as { runtimeId: string; accountId: string; mode: string; symbol: string };
  },
  async list() {
    const response = await http.get("/api/run/runtimes");
    return RuntimeListSchema.parse(response.data).payload;
  },
  async telemetry(strategyId: string, symbol: string, bars = 600) {
    const response = await http.get(`/api/run/telemetry/${encodeURIComponent(strategyId)}`, {
      params: { symbol, bars },
    });
    if (!response.data?.success || !response.data?.payload) {
      throw new Error(response.data?.message || response.data?.error || "Runtime chart data could not be loaded.");
    }
    return response.data.payload as Record<string, unknown>;
  },
  async stop(strategyId: string, runtimeId: string) {
    const response = await http.post(
      `/api/run/stop/${encodeURIComponent(strategyId)}`,
      { runtimeId },
    );
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Runtime stop request failed.");
    }
  },
  async restart(strategyId: string) {
    const response = await http.post(`/api/run/restart/${encodeURIComponent(strategyId)}`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Runtime restart request failed.");
    }
  },
  async patchParams(strategyId: string, params: Record<string, unknown>) {
    const response = await http.patch(
      `/api/run/params/${encodeURIComponent(strategyId)}`,
      { params },
    );
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Parameter update failed.");
    }
    return response.data as { success: true; message?: string; payload?: Record<string, unknown> };
  },
  async resetParams(strategyId: string) {
    const response = await http.post(`/api/run/params/${encodeURIComponent(strategyId)}/reset`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Parameter reset failed.");
    }
    return response.data as { success: true; payload?: Record<string, unknown> };
  },
};
