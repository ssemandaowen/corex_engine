import type { ParamSpec } from "../../../core/contracts/strategies";
import { paramLabel, paramType } from "../lib/params";
import "../runtime-start.css";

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
    <label className="runtime-parameter-field" htmlFor={id}>
      <span>{paramLabel(name, spec)} <code>{name}</code></span>
      {type === "boolean" ? (
        <input id={id} type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
      ) : spec.enum?.length ? (
        <select id={id} value={value == null ? "" : String(value)} onChange={(event) => onChange(event.target.value)}>
          {spec.enum.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}
        </select>
      ) : type === "array" || type === "object" ? (
        <textarea
          id={id}
          rows={3}
          spellCheck={false}
          value={typeof value === "string" ? value : value == null ? (type === "array" ? "[]" : "{}") : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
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
      {spec.description && <small>{spec.description}</small>}
    </label>
  );
}
