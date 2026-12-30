import { useState } from "react";
import { Braces, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { ParamSpec } from "../../../core/contracts/strategies";
import type { OpenStrategyDoc } from "../state/workspace";
import { isDirty } from "../state/workspace";
import {
  paramDraftFromSchema,
  paramLabel,
  paramType,
  validateParamDraft,
} from "../lib/params";

interface ParametersPanelProps {
  doc: OpenStrategyDoc;
  runtimeCount: number;
  applying: boolean;
  resetting: boolean;
  onApply: (params: Record<string, unknown>) => void;
  onReset: () => void;
}

function previewValue(value: unknown) {
  if (value === undefined) return "—";
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.length > 48 ? `${text.slice(0, 45)}…` : text;
  } catch {
    return String(value);
  }
}

function constraints(spec: ParamSpec) {
  const parts: string[] = [];
  if (spec.min !== undefined || spec.max !== undefined) {
    parts.push(`Range ${spec.min ?? "−∞"}…${spec.max ?? "∞"}`);
  }
  if (spec.step !== undefined) parts.push(`Step ${spec.step}`);
  if (spec.enum?.length) parts.push(`Options: ${spec.enum.join(", ")}`);
  if (spec.minLength !== undefined || spec.maxLength !== undefined) {
    parts.push(`Length ${spec.minLength ?? 0}…${spec.maxLength ?? "∞"}`);
  }
  if (spec.pattern) parts.push(`Pattern ${spec.pattern}`);
  return parts;
}

function ParamField({
  name,
  spec,
  value,
  error,
  onChange,
}: {
  name: string;
  spec: ParamSpec;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const type = paramType(spec);
  const id = `param-${name.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const notes = constraints(spec);

  return (
    <div className={`p-3 rounded-lg border grid gap-2 ${error ? "border-[var(--cx-bad)]/50 bg-[var(--cx-bad-soft)]" : "border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]"}`}>
      <div className="flex items-start justify-between gap-2">
        <label htmlFor={id} className="grid gap-0.5 min-w-0 cursor-pointer">
          <span className="text-[12px] font-medium text-[var(--cx-text)]">{paramLabel(name, spec)}</span>
          <code className="text-[10.5px] text-[var(--cx-text-muted)]">{name}</code>
        </label>
        <span className="cx-status-badge text-[10px] font-mono shrink-0">{type}</span>
      </div>

      {spec.description && (
        <p className="text-[11px] text-[var(--cx-text-muted)] m-0">{spec.description}</p>
      )}

      {type === "boolean" ? (
        <label className="flex items-center gap-2 text-[12px] text-[var(--cx-text)] cursor-pointer" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{value ? "Enabled" : "Disabled"}</span>
        </label>
      ) : spec.enum?.length ? (
        <select
          id={id}
          className="cx-select"
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="" disabled>Select a value</option>
          {spec.enum.map((option) => (
            <option key={String(option)} value={String(option)}>{String(option)}</option>
          ))}
        </select>
      ) : type === "array" || type === "object" ? (
        <textarea
          id={id}
          className="cx-textarea font-mono text-[11.5px]"
          rows={3}
          spellCheck={false}
          value={typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
          placeholder={type === "array" ? "[]" : "{}"}
        />
      ) : type === "integer" || type === "number" ? (
        <input
          id={id}
          className="cx-input font-mono"
          type="number"
          min={spec.min}
          max={spec.max}
          step={spec.step ?? (type === "integer" ? 1 : "any")}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          className="cx-input"
          type="text"
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-[var(--cx-text-muted)]">
        <span>Default: <b className="text-[var(--cx-text-secondary)] font-mono">{previewValue(spec.default)}</b></span>
        {notes.map((note) => <span key={note}>{note}</span>)}
      </div>
      {error && <p className="text-[11px] text-[var(--cx-bad)] m-0" role="alert">{error}</p>}
    </div>
  );
}

export function ParametersPanel({
  doc,
  runtimeCount,
  applying,
  resetting,
  onApply,
  onReset,
}: ParametersPanelProps) {
  const [draft, setDraft] = useState<Record<string, unknown>>(
    () => paramDraftFromSchema(doc.schema, doc.params),
  );
  const entries = Object.entries(doc.schema);
  const { values, errors } = validateParamDraft(doc.schema, draft);
  const errorCount = Object.keys(errors).length;
  const dirty = isDirty(doc);

  const schemaTone = doc.schemaStatus === "COMPILE_ERROR" ? "bad" : doc.schemaStatus === "OK" ? "good" : "neutral";

  return (
    <div className="p-3.5 grid gap-3.5">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cx-border)]">
        <div>
          <p className="text-[9.5px] font-semibold uppercase tracking-widest text-[var(--cx-text-muted)] m-0">Definition</p>
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--cx-text)] m-0 mt-0.5">
            <SlidersHorizontal size={14} className="text-[var(--cx-accent)]" /> Parameters
          </h3>
        </div>
        <span className="cx-status-badge" data-tone={schemaTone}>
          {doc.schemaStatus || "UNKNOWN"}
        </span>
      </div>

      {dirty && (
        <p className="p-2.5 rounded-md border border-[var(--cx-warn)]/35 bg-[var(--cx-warn-soft)] text-[11px] text-[var(--cx-warn)] m-0">
          This schema belongs to the last validated source. Validate or save the editor to refresh parameter definitions.
        </p>
      )}

      {!entries.length ? (
        <div className="p-5 rounded-lg border border-dashed border-[var(--cx-border)] text-center grid gap-2">
          <Braces size={20} className="mx-auto text-[var(--cx-text-muted)]" />
          <strong className="text-[12.5px] text-[var(--cx-text)]">
            {doc.schemaStatus === "NO_PARAMS"
              ? "No configurable parameters"
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "Schema unavailable"
                : "No parameter schema loaded"}
          </strong>
          <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">
            {doc.schemaStatus === "NO_PARAMS"
              ? "This strategy's defineSchema() published no parameters."
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "The stored source failed to compile or defineSchema() threw. Fix and validate the source."
                : "Validate or save the source to compile its parameter schema."}
          </p>
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (errorCount || applying || resetting) return;
            onApply(values);
          }}
        >
          <div className="grid gap-2.5">
            {entries.map(([name, spec]) => (
              <ParamField
                key={name}
                name={name}
                spec={spec}
                value={draft[name]}
                error={errors[name]}
                onChange={(next) => setDraft((current) => ({ ...current, [name]: next }))}
              />
            ))}
          </div>

          <div className="pt-3 border-t border-[var(--cx-border)] grid gap-2.5">
            <p className="text-[11px] text-[var(--cx-text-muted)] m-0">
              {runtimeCount
                ? `Applying hot-swaps ${runtimeCount} running instance${runtimeCount === 1 ? "" : "s"} and persists for the next start.`
                : "No instance is running. Values are persisted by the engine for the next start."}
            </p>
            {errorCount > 0 && (
              <p className="text-[11.5px] text-[var(--cx-bad)] m-0" role="alert">
                Fix {errorCount} invalid parameter{errorCount === 1 ? "" : "s"} before applying.
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <button className="cx-btn-ghost text-[11px]" type="button" onClick={onReset} disabled={applying || resetting}>
                <RotateCcw size={12} /> {resetting ? "Restoring…" : "Restore defaults"}
              </button>
              <button className="cx-btn-primary text-[11.5px] py-1.5 px-3" type="submit" disabled={applying || resetting || errorCount > 0}>
                {applying ? "Applying…" : runtimeCount ? "Apply to runtime" : "Save parameters"}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
