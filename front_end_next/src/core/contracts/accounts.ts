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
});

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

export const AccountSnapshotPositionSchema = z.object({
  symbol: z.string(),
  instrumentId: z.string(),
  side: z.enum(["long", "short"]),
  quantity: z.string(),
  signedQuantity: z.string(),
  entryPrice: z.string().nullable(),
  markPrice: z.string().nullable(),
  markCurrency: z.string().nullable(),
  marketValue: z.string().nullable(),
  functionalMarketValue: z.string().nullable(),
  unrealizedPnl: z.string().nullable(),
  valuationStatus: z.enum(["FRESH", "STALE", "MISSING"]),
}).passthrough();

export const AccountSnapshotSchema = z.object({
  accountId: z.string().nullable(),
  bookId: z.string(),
  mode: z.enum(["PAPER", "LIVE", "BACKTEST"]),
  currency: z.string(),
  balance: z.string().nullable(),
  cashByCurrency: z.record(z.string(), z.string()),
  equity: z.string().nullable(),
  usedMargin: z.string().nullable(),
  availableMargin: z.string().nullable(),
  marginLevel: z.string().nullable(),
  positions: z.record(z.string(), AccountSnapshotPositionSchema),
  openCount: z.number(),
  totalUnrealized: z.string().nullable(),
  valuationStatus: z.enum(["FRESH", "STALE", "MISSING"]),
}).passthrough();

export const AccountSnapshotResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountSnapshotSchema,
});

const DecimalValueSchema = z
  .union([z.string(), z.number()])
  .transform((value) => (typeof value === "number" ? String(value) : value))
  .nullable()
  .optional();

export const AccountingPositionSchema = z.object({
  instrumentId: z.string().optional(),
  symbol: z.string().optional(),
  side: z.string().nullable().optional(),
  quantity: DecimalValueSchema,
  signedQuantity: DecimalValueSchema,
  entryPrice: DecimalValueSchema,
  markPrice: DecimalValueSchema,
  markCurrency: z.string().nullable().optional(),
  marketValue: DecimalValueSchema,
  functionalMarketValue: DecimalValueSchema,
  unrealizedPnl: DecimalValueSchema,
  valuationStatus: z.string().nullable().optional(),
}).passthrough();

export const AccountingSnapshotSchema = z.object({
  accountId: z.string().min(1),
  bookId: z.string().nullable().optional(),
  mode: z.string().nullable().optional(),
  currency: z.string().nullable().optional(),
  balance: DecimalValueSchema,
  cashByCurrency: z.record(z.string(), DecimalValueSchema).default({}),
  equity: DecimalValueSchema,
  usedMargin: DecimalValueSchema,
  availableMargin: DecimalValueSchema,
  marginLevel: DecimalValueSchema,
  positions: z.union([
    z.record(z.string(), AccountingPositionSchema),
    z.array(AccountingPositionSchema),
  ]).default({}),
  openCount: z.number().nullable().optional(),
  totalUnrealized: DecimalValueSchema,
  valuationStatus: z.string().nullable().optional(),
  projectionVersion: z.number().nullable().optional(),
  journalCount: z.number().nullable().optional(),
  lineCount: z.number().nullable().optional(),
}).passthrough();

export const AccountingSnapshotResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountingSnapshotSchema,
});

export const AccountSettingDescriptorSchema = z.object({
  key: z.string().optional(),
  id: z.string().optional(),
  name: z.string().optional(),
  field: z.string().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  scope: z.string().optional(),
  section: z.string().optional(),
  group: z.string().optional(),
  type: z.string().default("number"),
  unit: z.string().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  default: z.union([z.number(), z.string(), z.boolean()]).optional(),
  mutability: z.string().optional(),
  applyPolicy: z.string().optional(),
  authority: z.string().optional(),
}).passthrough();

export const AccountSettingsSchema = z.object({
  schemaVersion: z.union([z.number(), z.string()]),
  settingsVersion: z.number().int(),
  values: z.record(z.string(), z.unknown()).default({}),
  effective: z.object({
    maxDrawdownPct: z.number().nullable().optional(),
    applyPolicy: z.string().optional(),
  }).passthrough().default({}),
  provenance: z.record(z.string(), z.string()).default({}),
  updatedAt: z.union([z.string(), z.number()]).nullable().optional(),
  schema: z.array(AccountSettingDescriptorSchema).default([]),
}).passthrough();

export const AccountSettingsResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountSettingsSchema,
});

export const FundsMovementSchema = z.object({
  id: z.string().optional(),
  movementId: z.string().optional(),
  accountId: z.string().optional(),
  type: z.string().optional(),
  direction: z.string().optional(),
  kind: z.string().optional(),
  amount: DecimalValueSchema,
  currency: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  reference: z.string().nullable().optional(),
  journalId: z.string().nullable().optional(),
  journalEntryId: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  createdAt: z.union([z.string(), z.number()]).nullable().optional(),
}).passthrough();

export const FundsMovementsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    movements: z.array(FundsMovementSchema).default([]),
    limit: z.number().optional(),
  }).passthrough(),
});

export const FundsTransferResultSchema = z.object({
  movement: FundsMovementSchema.nullable().optional(),
  accounting: AccountingSnapshotSchema.nullable().optional(),
  refreshPending: z.boolean().optional(),
}).passthrough();

export const FundsTransferResponseSchema = z.object({
  success: z.literal(true),
  payload: FundsTransferResultSchema,
});

export const AccountDiagnosticsRuntimeRiskSchema = z.object({
  schemaVersion: z.union([z.string(), z.number()]).nullable().optional(),
  settingsVersion: z.number().nullable().optional(),
  maxDrawdownPct: z.number().nullable().optional(),
  initialAllocation: DecimalValueSchema,
  provenance: z.string().nullable().optional(),
  differsFromCurrent: z.boolean().optional(),
}).passthrough();

export const AccountDiagnosticsRuntimeSchema = z.object({
  runtimeId: z.string().min(1),
  strategyName: z.string().nullable().optional(),
  symbol: z.string().nullable().optional(),
  mode: z.string().nullable().optional(),
  actualState: z.string().nullable().optional(),
  startedAt: z.union([z.string(), z.number()]).nullable().optional(),
  risk: AccountDiagnosticsRuntimeRiskSchema.nullable().optional(),
  riskSnapshot: AccountDiagnosticsRuntimeRiskSchema.nullable().optional(),
  dataConnectionId: z.string().nullable().optional(),
  dataConnectionPin: z.unknown().optional(),
}).passthrough();

export const AccountDiagnosticsAccountingSchema = z.object({
  status: z.string().optional(),
  valuationStatus: z.string().nullable().optional(),
  currency: z.string().nullable().optional(),
  bookId: z.string().nullable().optional(),
  asOf: z.union([z.string(), z.number()]).nullable().optional(),
}).passthrough();

export const AccountDiagnosticsSchema = z.object({
  generatedAt: z.union([z.string(), z.number()]).nullable().optional(),
  account: z.object({
    accountId: z.string().optional(),
    type: z.string().optional(),
    label: z.string().nullable().optional(),
    status: z.string().optional(),
    isDefault: z.boolean().optional(),
  }).passthrough(),
  settings: z.object({
    schemaVersion: z.union([z.string(), z.number()]).optional(),
    settingsVersion: z.number().optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    effective: z.record(z.string(), z.unknown()).optional(),
    provenance: z.record(z.string(), z.string()).optional(),
    updatedAt: z.union([z.string(), z.number()]).nullable().optional(),
  }).passthrough().optional(),
  connections: z.array(AccountConnectionSchema.partial().passthrough()).default([]),
  runtimes: z.array(AccountDiagnosticsRuntimeSchema).default([]),
  accounting: AccountDiagnosticsAccountingSchema.optional(),
}).passthrough();

export const AccountDiagnosticsResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountDiagnosticsSchema,
});

export type TradingAccount = z.infer<typeof TradingAccountSchema>;
export type ConnectorCatalogItem = z.infer<typeof ConnectorCatalogItemSchema>;
export type AccountConnection = z.infer<typeof AccountConnectionSchema>;
export type AccountSnapshot = z.infer<typeof AccountSnapshotSchema>;
export type AccountingPosition = z.infer<typeof AccountingPositionSchema>;
export type AccountingSnapshot = z.infer<typeof AccountingSnapshotSchema>;
export type AccountSettingDescriptor = z.infer<typeof AccountSettingDescriptorSchema>;
export type AccountSettings = z.infer<typeof AccountSettingsSchema>;
export type FundsMovement = z.infer<typeof FundsMovementSchema>;
export type FundsTransferResult = z.infer<typeof FundsTransferResultSchema>;
export type AccountDiagnosticsRuntime = z.infer<typeof AccountDiagnosticsRuntimeSchema>;
export type AccountDiagnostics = z.infer<typeof AccountDiagnosticsSchema>;
