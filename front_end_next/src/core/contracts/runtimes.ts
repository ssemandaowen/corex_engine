import { z } from "zod";

const RuntimeDeliverySchema = z.object({
  receivedTicks: z.number().default(0),
  processedTicks: z.number().default(0),
  failedTicks: z.number().default(0),
  lastTickAt: z.number().default(0),
});

const RuntimeSchema = z.object({
  runtimeId: z.string().min(1),
  strategyId: z.string().min(1),
  strategyName: z.string().min(1),
  accountId: z.string().nullable(),
  symbol: z.string(),
  mode: z.string(),
  state: z.string(),
  status: z.string(),
  startedAt: z.number(),
  uptimeSeconds: z.number(),
  dataDelivery: RuntimeDeliverySchema,
});

export const RuntimeListSchema = z.object({
  success: z.literal(true),
  payload: z.array(RuntimeSchema),
});

export type RuntimeSummary = z.infer<typeof RuntimeSchema>;
