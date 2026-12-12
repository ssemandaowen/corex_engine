import client from './client';

export interface BacktestSettings {
  symbol: string;
  timeframe: string;
  initialCapital: number;
  rangePoints: number;
  includeTrades: boolean;
}

export interface BacktestRunRequest {
  symbol: string;
  interval: string;
  initialCapital: number;
  dataSource: 'ONLINE' | 'OFFLINE';
  uploadId?: string;
  rangeMode: 'points' | 'dates';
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

export const backtestApi = {
  run: (strategyId: string, request: BacktestRunRequest) =>
    client.post(`/api/backtest/${strategyId}`, request).then(res => res.data),
  getProgress: (jobId: string) => client.get(`/api/backtest/progress/${jobId}`).then(res => res.data),
  getReport: (jobId: string) => client.get(`/api/backtest/${jobId}`).then(res => res.data),
  list: () => client.get('/api/backtest').then(res => res.data),
  delete: (jobId: string) => client.delete(`/api/backtest/${jobId}`).then(res => res.data),
  getUploads: () => client.get('/api/backtest/uploads').then(res => res.data),
  deleteUpload: (id: string) => client.delete(`/api/backtest/uploads/${id}`).then(res => res.data),
  getSettings: () => client.get('/api/backtest/settings').then(res => res.data),
  updateSettings: (settings: Partial<BacktestSettings>) =>
    client.patch('/api/backtest/settings', { settings }).then(res => res.data),
  upload: (file: File, symbol: string) => {
    const form = new FormData();
    form.append('dataset', file);
    form.append('symbol', symbol);
    return client.post('/api/backtest/uploads', form).then(res => res.data);
  },
};
