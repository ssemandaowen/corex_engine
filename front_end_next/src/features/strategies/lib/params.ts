import type { ParamSpec, ParamSpecMap } from "../../../core/contracts/strategies";

/** Strip the server-internal `userId::` scope from a strategy identity. */
export function publicStrategyId(value: unknown) {
  const raw = String(value ?? "");
  const index = raw.indexOf("::");
  return index >= 0 ? raw.slice(index + 2) : raw;
}

export function defaultParamsFromSchema(schema: ParamSpecMap): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(schema)) {
    if (spec && typeof spec === "object" && "default" in spec && spec.default !== undefined) {
      result[key] = spec.default;
    }
  }
  return result;
}

export function paramDraftFromSchema(
  schema: ParamSpecMap,
  params: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  return { ...defaultParamsFromSchema(schema), ...(params || {}) };
}

export function paramType(spec: ParamSpec): string {
  const raw = String(spec.type || "string").toLowerCase();
  if (["int", "integer"].includes(raw)) return "integer";
  if (["float", "double", "number"].includes(raw)) return "number";
  if (["bool", "boolean"].includes(raw)) return "boolean";
  if (["json", "object", "array"].includes(raw)) return raw === "array" ? "array" : "object";
  return "string";
}

export function paramLabel(key: string, spec: ParamSpec) {
  return spec.label && spec.label !== key ? spec.label : key;
}

export interface ParamCoercion {
  ok: boolean;
  value?: unknown;
  error?: string;
}

function numberInRange(value: number, spec: ParamSpec): string | null {
  if (spec.min !== undefined && value < spec.min) return `Must be at least ${spec.min}.`;
  if (spec.max !== undefined && value > spec.max) return `Must be at most ${spec.max}.`;
  return null;
}

/** Coerce one form value to the schema's declared type. The server remains the authority. */
export function coerceParamValue(spec: ParamSpec, raw: unknown): ParamCoercion {
  const type = paramType(spec);

  if (type === "boolean") {
    if (typeof raw === "boolean") return { ok: true, value: raw };
    const text = String(raw).trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(text)) return { ok: true, value: true };
    if (["false", "0", "no", "off", ""].includes(text)) return { ok: true, value: false };
    return { ok: false, error: "Enter true or false." };
  }

  if (type === "integer" || type === "number") {
    if (raw === "" || raw === null || raw === undefined) {
      return { ok: false, error: "A value is required." };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) return { ok: false, error: "Enter a valid number." };
    if (type === "integer" && !Number.isInteger(value)) return { ok: false, error: "Enter a whole number." };
    const rangeError = numberInRange(value, spec);
    if (rangeError) return { ok: false, error: rangeError };
    return { ok: true, value };
  }

  if (type === "array" || type === "object") {
    if (typeof raw === "object") return { ok: true, value: raw };
    try {
      const parsed = JSON.parse(String(raw));
      const matchesArray = Array.isArray(parsed);
      if (type === "array" && !matchesArray) return { ok: false, error: "Enter a JSON array." };
      if (type === "object" && (matchesArray || parsed === null || typeof parsed !== "object")) {
        return { ok: false, error: "Enter a JSON object." };
      }
      return { ok: true, value: parsed };
    } catch {
      return { ok: false, error: "Enter valid JSON." };
    }
  }

  const value = String(raw ?? "");
  if (spec.enum?.length) {
    const match = spec.enum.find((option) => String(option) === value);
    if (match === undefined) return { ok: false, error: `Choose one of: ${spec.enum.join(", ")}.` };
    return { ok: true, value: match };
  }
  if (spec.minLength !== undefined && value.length < spec.minLength) {
    return { ok: false, error: `Use at least ${spec.minLength} characters.` };
  }
  if (spec.maxLength !== undefined && value.length > spec.maxLength) {
    return { ok: false, error: `Use at most ${spec.maxLength} characters.` };
  }
  if (spec.pattern) {
    try {
      if (!new RegExp(spec.pattern).test(value)) return { ok: false, error: "Value does not match the required pattern." };
    } catch {
      // An invalid server pattern must not block editing; the server validates again.
    }
  }
  return { ok: true, value };
}

export interface ParamValidation {
  values: Record<string, unknown>;
  errors: Record<string, string>;
}

/** Build the patch that will be sent to the server, rejecting obvious invalid input. */
export function validateParamDraft(schema: ParamSpecMap, draft: Record<string, unknown>): ParamValidation {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const raw = draft[key];
    if (raw === undefined) {
      // An absent field must not be transmitted as an unrelated value: only a
      // declared default is safe to apply.
      if (spec.default !== undefined) values[key] = spec.default;
      continue;
    }
    const result = coerceParamValue(spec, raw);
    if (result.ok) {
      values[key] = result.value;
    } else if (raw !== "") {
      errors[key] = result.error || "Invalid value.";
    } else if (spec.default !== undefined) {
      values[key] = spec.default;
    }
  }
  return { values, errors };
}

export function countDiagnostics(diagnostics: { severity: string }[]) {
  let errors = 0;
  let warnings = 0;
  for (const item of diagnostics) {
    const severity = String(item.severity || "error").toLowerCase();
    if (severity === "warning") warnings += 1;
    else if (severity === "info" || severity === "hint") continue;
    else errors += 1;
  }
  return { errors, warnings, total: diagnostics.length };
}

export function formatSourceStats(code: string) {
  const lines = code ? code.split("\n").length : 0;
  return { lines, characters: code.length };
}
