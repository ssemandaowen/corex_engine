import { http } from "./http";

export interface BacktestReportSummary {
  id: string;
  timestamp: number;
  size: number;
  strategyId: string | null;
  strategyName: string | null;
  symbol: string | null;
  timeframe: string | null;
}

export interface BacktestUploadSummary {
  id: string;
  symbol: string;
  originalname?: string;
  barsCount?: number | null;
  size?: number;
  sizeLabel?: string;
  createdAt?: number;
  dateLabel?: string;
}

export interface BacktestJobSummary {
  id: string;
  type?: string;
  status: string;
  progress?: {
    stage?: string;
    message?: string;
    pct?: number | null;
    steps?: Array<{ stage: string; message: string; pct?: number | null; ts?: number }>;
  };
  error?: string | null;
  result?: unknown;
  createdAt?: string | number;
  updatedAt?: string | number;
}

export interface BacktestRunRequest {
  symbol: string;
  interval: string;
  initialCapital: number;
  dataSource: "ONLINE" | "OFFLINE";
  uploadId?: string;
  accountId?: string;
  dataConnectionId?: string;
  rangeMode: "points" | "dates";
  rangePoints?: number;
  rangeStart?: string;
  rangeEnd?: string;
  includeTrades: boolean;
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopLossPct: number;
  commissionPct: number;
  slippageBps: number;
  spread: number;
  barBudgetMs: number;
  barBudgetStrikes: number;
  batchSize: number;
  allowOutsideUniverse?: boolean;
  params: Record<string, unknown>;
}

function payload<T>(response: { data?: { success?: boolean; payload?: T; message?: string; error?: string } }, fallback: string): T {
  if (!response.data?.success || response.data.payload === undefined) {
    throw new Error(response.data?.message || response.data?.error || fallback);
  }
  return response.data.payload;
}

export const backtestsApi = {
  async list(): Promise<BacktestReportSummary[]> {
    const response = await http.get("/api/backtest");
    const result = payload<unknown>(response, "Backtest reports could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid backtest report list.");
    return result.filter((item: unknown): item is BacktestReportSummary => {
      if (!item || typeof item !== "object") return false;
      const value = item as Record<string, unknown>;
      return typeof value.id === "string" && typeof value.timestamp === "number";
    });
  },

  async get(reportId: string): Promise<Record<string, unknown>> {
    const response = await http.get(`/api/backtest/${encodeURIComponent(reportId)}`);
    return payload<Record<string, unknown>>(response, "The selected report could not be loaded.");
  },

  async uploads(): Promise<BacktestUploadSummary[]> {
    const response = await http.get("/api/backtest/uploads");
    const result = payload<unknown>(response, "Backtest datasets could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid dataset list.");
    return result as BacktestUploadSummary[];
  },

  async upload(file: File, symbol: string): Promise<BacktestUploadSummary> {
    const form = new FormData();
    form.append("dataset", file);
    form.append("symbol", symbol.trim().toUpperCase());
    const response = await http.post("/api/backtest/uploads", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return payload<BacktestUploadSummary>(response, "The dataset upload failed.");
  },

  async run(strategyId: string, request: BacktestRunRequest): Promise<{ jobId: string; progressJobId: string; status: string; queuedAt?: string }> {
    const response = await http.post(`/api/backtest/${encodeURIComponent(strategyId)}`, request);
    return payload(response, "The backtest could not be queued.");
  },

  async jobs(): Promise<BacktestJobSummary[]> {
    const response = await http.get("/api/backtest/jobs");
    const result = payload<unknown>(response, "Backtest jobs could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid backtest job list.");
    return result as BacktestJobSummary[];
  },

  async job(jobId: string): Promise<BacktestJobSummary> {
    const response = await http.get(`/api/backtest/jobs/${encodeURIComponent(jobId)}`);
    return payload<BacktestJobSummary>(response, "The selected backtest job could not be loaded.");
  },

  async cancel(jobId: string): Promise<{ cancelled: boolean }> {
    const response = await http.post(`/api/backtest/jobs/${encodeURIComponent(jobId)}/cancel`);
    return payload(response, "The backtest cancellation request failed.");
  },

  async deleteUpload(uploadId: string): Promise<void> {
    const response = await http.delete(`/api/backtest/uploads/${encodeURIComponent(uploadId)}`);
    if (!response.data?.success) throw new Error(response.data?.message || response.data?.error || "The dataset could not be deleted.");
  },
};
