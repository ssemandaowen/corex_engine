import { z } from "zod";

/**
 * Parameter schema as produced by corex-strategy-engine ParamSchema.serialize /
 * the persisted `schema` JSONB column. Only fields the engine actually emits are
 * modelled; unknown keys are preserved so future additions are not dropped.
 */
export const ParamSpecSchema = z.object({
  type: z.string().optional(),
  default: z.unknown().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
  pattern: z.string().optional(),
}).passthrough();

export const ParamSchemaMap = z.record(z.string(), ParamSpecSchema);

const StrategySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  symbols: z.array(z.string()).default([]),
  schema: ParamSchemaMap.default({}),
  schemaStatus: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.number().nullable().optional(),
  lastModified: z.number().nullable().optional(),
  status: z.string().optional(),
});

export const StrategyListSchema = z.object({
  success: z.literal(true),
  payload: z.array(StrategySchema),
});

export const StrategyDetailSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    id: z.string().min(1),
    code: z.string(),
    description: z.string().nullable().optional(),
    schema: ParamSchemaMap.default({}),
    params: z.record(z.string(), z.unknown()).default({}),
    symbols: z.array(z.string()).optional(),
    schemaStatus: z.string().optional(),
    scriptHash: z.string().nullable().optional(),
    createdAt: z.number().nullable().optional(),
    updatedAt: z.number().nullable().optional(),
  }),
});

export const DiagnosticSchema = z.object({
  severity: z.string().default("error"),
  message: z.string(),
  code: z.string().optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
}).passthrough();

export const DiagnosticsSchema = z.array(DiagnosticSchema);

export const ValidateResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    valid: z.boolean(),
    checkedSource: z.string().default("unsaved"),
    checkedAt: z.number(),
    diagnostics: z.array(DiagnosticSchema).default([]),
    schema: ParamSchemaMap.default({}),
    symbols: z.array(z.string()).default([]),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const StrategySaveResponseSchema = z.object({
  success: z.literal(true),
  message: z.string().optional(),
  payload: z.object({
    id: z.string().min(1),
    code: z.string(),
    description: z.string().nullable().optional(),
    schema: ParamSchemaMap.default({}),
    params: z.record(z.string(), z.unknown()).default({}),
    symbols: z.array(z.string()).optional(),
    schemaStatus: z.string().optional(),
    updatedAt: z.number().nullable().optional(),
  }),
});

export const StrategySchemaStateResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    status: z.string(),
    schema: ParamSchemaMap.default({}),
    symbols: z.array(z.string()).optional(),
    error: z.string().optional(),
  }),
});

export const StrategyMutationResponseSchema = z.object({
  success: z.literal(true),
  message: z.string().optional(),
  payload: z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
    updatedAt: z.number().nullable().optional(),
  }).partial().optional(),
});

export type StrategySummary = z.infer<typeof StrategySchema>;
export type StrategyDetail = z.infer<typeof StrategyDetailSchema>["payload"];
export type ParamSpec = z.infer<typeof ParamSpecSchema>;
export type ParamSpecMap = z.infer<typeof ParamSchemaMap>;
export type StrategyDiagnostic = z.infer<typeof DiagnosticSchema>;
export type ValidateResult = z.infer<typeof ValidateResponseSchema>["payload"];
export type StrategySaveResult = z.infer<typeof StrategySaveResponseSchema>["payload"];
export type StrategySchemaState = z.infer<typeof StrategySchemaStateResponseSchema>["payload"];
