import { z } from "zod";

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

export const StrategyManifestEnvelopeSchema = z.object({
  success: z.literal(true).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

export type ManifestClassification = "supported" | "deprecated" | "internal" | "removed";

export interface ManifestMember {
  id: string;
  name: string;
  path: string;
  kind: string;
  scope: string;
  signature: string;
  description: string;
  example: string;
  classification: ManifestClassification;
  since: string;
  insertText: string;
}

export interface ManifestIndicator {
  name: string;
  category: string;
  signature: string;
  description: string;
  params: string[];
  outputs: string[];
  classification: ManifestClassification;
  insertText?: string;
}

export interface NormalizedStrategyManifest {
  version: string;
  sourceFingerprint: string;
  generatedAt: string | number | null;
  members: ManifestMember[];
  indicators: ManifestIndicator[];
  paramDialect: Record<string, unknown>;
  compatibility: Record<string, unknown>;
  security: Record<string, unknown>;
  views: Record<string, unknown>;
  etag: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function classifyItem(raw: Record<string, unknown>): ManifestClassification {
  const status = String(raw.status || raw.lifecycle || raw.classification || raw.visibility || "").trim().toLowerCase();
  const editor = asRecord(raw.editor);
  if (raw.removed === true || status === "removed" || status === "deleted") return "removed";
  if (raw.deprecated === true || status === "deprecated" || Boolean(raw.deprecatedSince) || Boolean(raw.deprecationReason)) {
    return "deprecated";
  }
  if (
    raw.internal === true
    || raw.hidden === true
    || raw.authoringVisible === false
    || editor.visible === false
    || status === "internal"
    || status === "hidden"
    || status === "private"
  ) {
    return "internal";
  }
  return "supported";
}

export function isManifestAuthoringAllowed(classification: ManifestClassification): boolean {
  return classification === "supported";
}

function toMember(rawInput: unknown, fallbackName = "", forcedClassification?: ManifestClassification): ManifestMember | null {
  if (typeof rawInput === "string") {
    const clean = rawInput.trim();
    if (!clean) return null;
    return {
      id: clean,
      name: clean,
      path: clean,
      kind: "member",
      scope: "strategy",
      signature: clean,
      description: "",
      example: "",
      classification: forcedClassification ?? "supported",
      since: "",
      insertText: clean,
    };
  }
  const raw = asRecord(rawInput);
  const editor = asRecord(raw.editor);
  const name = String(raw.name || raw.symbol || raw.key || fallbackName || "").trim();
  const path = String(raw.path || raw.qualifiedName || raw.fullName || raw.id || name || "").trim();
  if (!name && !path) return null;
  const resolvedName = name || path;
  const signature = String(raw.signature || raw.syntax || raw.callSignature || resolvedName).trim();
  const insertText = String(editor.snippet || raw.snippet || raw.insertText || resolvedName).trim();
  const example = typeof raw.example === "string"
    ? raw.example
    : Array.isArray(raw.examples) && typeof raw.examples[0] === "string"
      ? raw.examples[0]
      : "";
  return {
    id: String(raw.id || path || resolvedName),
    name: resolvedName,
    path: path || resolvedName,
    kind: String(raw.kind || raw.type || raw.category || "method"),
    scope: String(raw.scope || raw.context || raw.owner || raw.surface || "strategy"),
    signature,
    description: String(raw.summary || raw.description || raw.doc || raw.reason || ""),
    example,
    classification: forcedClassification ?? classifyItem(raw),
    since: String(raw.since || raw.introducedIn || ""),
    insertText,
  };
}

function collectMembers(raw: Record<string, unknown>): ManifestMember[] {
  const seen = new Map<string, ManifestMember>();
  const views = asRecord(raw.views);
  const authoring = asRecord(raw.authoring);
  const sources: Array<{ source: unknown; forcedClassification?: ManifestClassification }> = [
    { source: raw.members },
    { source: raw.api },
    { source: raw.contract },
    { source: authoring.statics },
    { source: authoring.hooks },
    { source: authoring.members },
    { source: authoring.dataEntrypoints },
    { source: asRecord(views.authoring).members },
    { source: asRecord(views.editor).members },
    { source: asRecord(views.runtime).members },
    { source: views.authoring },
    { source: views.runtime },
    { source: raw.removed, forcedClassification: "removed" },
  ];
  for (const { source, forcedClassification } of sources) {
    if (Array.isArray(source)) {
      for (const item of source) {
        const member = toMember(item, "", forcedClassification);
        if (member && !seen.has(member.path)) seen.set(member.path, member);
      }
    } else if (source && typeof source === "object") {
      const rec = asRecord(source);
      if (Array.isArray(rec.members) || Array.isArray(rec.entries)) continue;
      for (const [key, item] of Object.entries(rec)) {
        if (["version", "generatedAt", "sourceFingerprint", "metadata"].includes(key)) continue;
        const member = toMember(item, key, forcedClassification);
        if (member && !seen.has(member.path)) seen.set(member.path, member);
      }
    }
  }
  return Array.from(seen.values());
}

function collectIndicators(raw: Record<string, unknown>): ManifestIndicator[] {
  const views = asRecord(raw.views);
  const rawIndObj = asRecord(raw.indicators);
  const rawIndicators = Array.isArray(raw.indicators)
    ? raw.indicators
    : Array.isArray(rawIndObj.types)
      ? rawIndObj.types
      : Array.isArray(rawIndObj.items)
        ? rawIndObj.items
        : raw.indicators ?? asRecord(views.indicators).items ?? views.indicators;
  const entries: Array<[string, unknown]> = Array.isArray(rawIndicators)
    ? rawIndicators.map((item, idx) => [String(asRecord(item).type || asRecord(item).name || idx), item])
    : rawIndicators && typeof rawIndicators === "object"
      ? Object.entries(asRecord(rawIndicators))
      : [];

  const out: ManifestIndicator[] = [];
  for (const [key, value] of entries) {
    if (typeof value === "string") {
      out.push({
        name: value,
        category: "indicator",
        signature: `${value}()`,
        description: "",
        params: [],
        outputs: [],
        classification: "supported",
      });
      continue;
    }
    const rec = asRecord(value);
    const name = String(rec.type || rec.name || rec.id || key || "").trim();
    if (!name || ["count", "total", "version", "registrySource", "divergences"].includes(name)) continue;
    const params = Array.isArray(rec.params)
      ? rec.params.map((p) => (typeof p === "string" ? p : String(asRecord(p).name || p)))
      : Array.isArray(rec.inputs)
        ? rec.inputs.map((p) => String(p))
        : [];
    const outputs = Array.isArray(rec.outputs)
      ? rec.outputs.map((o) => String(o))
      : [];
    const insertText = typeof rec.insertText === "string" ? rec.insertText.trim() : "";
    out.push({
      name,
      category: String(rec.category || rec.group || (rec.cost ? `cost ${rec.cost}` : "indicator")),
      signature: String(rec.signature || `${name}(${params.join(", ")})`),
      description: String(rec.summary || rec.description || rec.documentation || ""),
      params,
      outputs,
      classification: classifyItem(rec),
      ...(insertText ? { insertText } : {}),
    });
  }
  return out;
}

export function normalizeStrategyManifest(rawInput: unknown, etagHeader?: string | null): NormalizedStrategyManifest {
  const envelope = asRecord(rawInput);
  const raw = envelope.success === true && envelope.payload && typeof envelope.payload === "object"
    ? asRecord(envelope.payload)
    : envelope;
  const views = asRecord(raw.views);

  const sourceFingerprint = String(raw.sourceFingerprint || raw.fingerprint || etagHeader || "").replace(/^"|"$/g, "");
  return {
    version: String(raw.version || raw.apiVersion || raw.contractVersion || "1.0.0"),
    sourceFingerprint,
    generatedAt: (typeof raw.generatedAt === "string" || typeof raw.generatedAt === "number") ? raw.generatedAt : null,
    members: collectMembers(raw),
    indicators: collectIndicators(raw),
    paramDialect: asRecord(raw.paramDialect || raw.parameters || views.parameters),
    compatibility: asRecord(raw.compatibility),
    security: asRecord(raw.security),
    views,
    etag: etagHeader ? String(etagHeader) : (sourceFingerprint ? `"${sourceFingerprint}"` : null),
  };
}
