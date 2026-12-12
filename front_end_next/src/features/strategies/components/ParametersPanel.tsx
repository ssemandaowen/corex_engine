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
    <div className={`param-field ${error ? "invalid" : ""}`}>
      <div className="param-field-heading">
        <label htmlFor={id}>
          <span>{paramLabel(name, spec)}</span>
          <code>{name}</code>
        </label>
        <span className={`param-type ${type}`}>{type}</span>
      </div>
      {spec.description && <p className="param-description">{spec.description}</p>}

      {type === "boolean" ? (
        <label className="param-checkbox" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{value ? "Enabled" : "Disabled"}</span>
        </label>
      ) : spec.enum?.length ? (
        <select id={id} value={value === undefined || value === null ? "" : String(value)} onChange={(event) => onChange(event.target.value)}>
          <option value="" disabled>Select a value</option>
          {spec.enum.map((option) => (
            <option key={String(option)} value={String(option)}>{String(option)}</option>
          ))}
        </select>
      ) : type === "array" || type === "object" ? (
        <textarea
          id={id}
          rows={3}
          spellCheck={false}
          value={typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
          placeholder={type === "array" ? "[]" : "{}"}
        />
      ) : type === "integer" || type === "number" ? (
        <input
          id={id}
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
          type="text"
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}

      <div className="param-field-meta">
        <span>Default: <b>{previewValue(spec.default)}</b></span>
        {notes.map((note) => <span key={note}>{note}</span>)}
      </div>
      {error && <p className="param-error" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Renders the parameter contract the engine actually published for this
 * strategy. Values are coerced and checked locally for fast feedback, then the
 * authoritative ParamSchema on the server validates and persists the patch.
 */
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

  return (
    <div className="parameters-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">DEFINITION</p>
          <h3><SlidersHorizontal size={14} /> Parameters</h3>
        </div>
        <span className={`status-tag ${doc.schemaStatus === "COMPILE_ERROR" ? "bad" : doc.schemaStatus === "OK" ? "good" : "neutral"}`}>
          {doc.schemaStatus || "UNKNOWN"}
        </span>
      </div>

      {dirty && (
        <p className="panel-hint warn">
          This schema belongs to the last validated source. Validate the editor
          to refresh parameter definitions before tuning.
        </p>
      )}

      {!entries.length ? (
        <div className="panel-empty">
          <Braces size={20} />
          <strong>
            {doc.schemaStatus === "NO_PARAMS"
              ? "No configurable parameters"
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "Schema unavailable"
                : "No parameter schema loaded"}
          </strong>
          <p>
            {doc.schemaStatus === "NO_PARAMS"
              ? "This strategy's defineSchema() published no parameters. That is the real contract reported by the engine."
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "The stored source failed to compile or defineSchema() threw, so no parameter contract can be shown. Fix and validate the source."
                : "No schema has been published for this strategy yet. Validate the source to compile it."}
          </p>
        </div>
      ) : (
        <form
          className="parameters-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (errorCount || applying || resetting) return;
            onApply(values);
          }}
        >
          <div className="param-list">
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

          <div className="parameters-footer">
            <p className="panel-hint">
              {runtimeCount
                ? `Applying hot-swaps ${runtimeCount} running instance${runtimeCount === 1 ? "" : "s"} and persists for the next start.`
                : "No instance is running. Values are persisted by the engine for the next start."}
            </p>
            {errorCount > 0 && (
              <p className="form-error" role="alert">
                Fix {errorCount} invalid parameter{errorCount === 1 ? "" : "s"} before applying.
              </p>
            )}
            <div className="parameters-actions">
              <button className="quiet-button" type="button" onClick={onReset} disabled={applying || resetting}>
                <RotateCcw size={13} /> {resetting ? "Restoring…" : "Restore defaults"}
              </button>
              <button className="primary-button compact" type="submit" disabled={applying || resetting || errorCount > 0}>
                {applying ? "Applying…" : runtimeCount ? "Apply to runtime" : "Save parameters"}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
