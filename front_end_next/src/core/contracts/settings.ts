import { z } from "zod";

export const EngineSettingsSchema = z.object({
  userId: z.string().nullable().optional(),
  maxConcurrentStrategies: z.number().int().min(1),
  defaultPaperBalance: z.number().positive(),
  defaultTimeframe: z.string().min(1),
  defaultMode: z.string().min(1),
  riskMaxDailyLossPct: z.number().nullable(),
  riskMaxPositionPct: z.number().nullable(),
  notifications: z.record(z.string(), z.unknown()),
});

export const EngineSettingsResponseSchema = z.object({
  success: z.literal(true),
  payload: EngineSettingsSchema,
});

export type EngineSettings = z.infer<typeof EngineSettingsSchema>;
