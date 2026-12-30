import type { ParamSpec } from "../../../core/contracts/strategies";
import { paramLabel, paramType } from "../lib/params";

export function RuntimeParameterField({
  name,
  spec,
  value,
  onChange,
}: {
  name: string;
  spec: ParamSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const type = paramType(spec);
  const id = `runtime-param-${name.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  return (
    <label className="grid gap-1.5 text-[12px] text-[var(--cx-text-secondary)]" htmlFor={id}>
      <span className="flex items-center justify-between gap-2 font-medium text-[var(--cx-text)]">
        <span className="truncate">{paramLabel(name, spec)}</span>
        <code className="text-[10.5px] text-[var(--cx-text-muted)] font-mono">{name}</code>
      </span>
      {type === "boolean" ? (
        <span className="flex items-center gap-2 py-1">
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span className="text-[12px]">{value ? "Enabled" : "Disabled"}</span>
        </span>
      ) : spec.enum?.length ? (
        <select
          id={id}
          className="cx-select"
          value={value == null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        >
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
          value={typeof value === "string" ? value : value == null ? (type === "array" ? "[]" : "{}") : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          className="cx-input font-mono"
          type={type === "integer" || type === "number" ? "number" : "text"}
          min={spec.min}
          max={spec.max}
          step={spec.step ?? (type === "integer" ? 1 : "any")}
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          value={value == null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {spec.description && <small className="text-[11px] text-[var(--cx-text-muted)]">{spec.description}</small>}
    </label>
  );
}
