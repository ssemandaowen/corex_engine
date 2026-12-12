import { z } from "zod";

export const TradingAccountSchema = z.object({
  accountId: z.string().min(1),
  userId: z.string().min(1),
  type: z.enum(["paper", "live"]),
  label: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export const TradingAccountsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(TradingAccountSchema),
});

export const TradingAccountResponseSchema = z.object({
  success: z.literal(true),
  payload: TradingAccountSchema,
});

export const ConnectorFieldSchema = z.object({
  type: z.string().optional(),
  required: z.boolean().optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  description: z.string().optional(),
}).passthrough();

const ConnectorAxisSchema = z.string().transform((value) => {
  const normalized = value.trim().toLowerCase().replaceAll("_", "-").replaceAll(" ", "-");
  if (["data", "market", "market-data", "marketdata", "feed", "data-provider", "data-source", "historical-data"].includes(normalized) || normalized.includes("market") || normalized.includes("feed")) return "data" as const;
  if (["execution", "broker", "trade", "execution-provider", "trading", "order-routing"].includes(normalized) || normalized.includes("broker") || normalized.includes("execution") || normalized.includes("trade")) return "execution" as const;
  return "other" as const;
},);

export const ConnectorCatalogItemSchema = z.object({
  connectorType: z.string().min(1),
  axis: ConnectorAxisSchema,
  schema: z.object({
    config: z.record(z.string(), ConnectorFieldSchema).default({}),
    secrets: z.array(z.string()).default([]),
  }).passthrough(),
});

export const ConnectorCatalogResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(ConnectorCatalogItemSchema),
});

export const AccountConnectionSchema = z.object({
  connectionId: z.string().min(1),
  accountId: z.string().min(1),
  connectorType: z.string().min(1),
  axis: ConnectorAxisSchema.nullable().optional(),
  status: z.string(),
  settingsVersion: z.number(),
  hasSecrets: z.boolean(),
  maskedKeys: z.record(z.string(), z.string()),
  config: z.record(z.string(), z.unknown()),
});

export const AccountConnectionsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(AccountConnectionSchema),
});

export const AccountConnectionResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountConnectionSchema,
});

export type TradingAccount = z.infer<typeof TradingAccountSchema>;
export type ConnectorCatalogItem = z.infer<typeof ConnectorCatalogItemSchema>;
export type AccountConnection = z.infer<typeof AccountConnectionSchema>;
