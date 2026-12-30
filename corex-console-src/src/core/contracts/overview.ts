import { z } from "zod";

const NumericText = z.union([z.string(), z.number()]).nullable().optional();

export const SystemHeartbeatSchema = z.object({
  status: z.string(),
  uptime: z.string(),
  uptimeSeconds: z.number(),
  db: z.string(),
  worker: z.string(),
  resources: z.object({
    cpu: NumericText,
    cpuPct: NumericText,
    ram: NumericText,
    ramUsedMb: NumericText,
    ramTotalMb: NumericText,
    ramPct: NumericText,
  }).passthrough(),
  connectivity: z.object({
    marketData: z.string(),
    marketDataDetail: z.unknown().optional(),
    latency: NumericText,
  }).passthrough(),
}).passthrough();

export const FeedMetricsSchema = z.object({
  broker: z.object({
    provider: z.string().optional(),
    source: z.string().optional(),
    connected: z.boolean(),
    websocketEnabled: z.boolean(),
    state: z.string(),
    lastLatency: NumericText,
    reconnectAttempts: NumericText,
    nextReconnectAt: NumericText,
    lastDisconnectAt: NumericText,
    lastDisconnectReason: z.string().nullable().optional(),
    symbols: z.array(z.string()),
  }).passthrough(),
  engine: z.record(z.string(), z.unknown()),
}).passthrough();

export type SystemHeartbeat = z.infer<typeof SystemHeartbeatSchema>;
export type FeedMetrics = z.infer<typeof FeedMetricsSchema>;
