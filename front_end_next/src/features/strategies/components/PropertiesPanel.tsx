import { useEffect, useState } from "react";
import { Fingerprint, Info, Pencil, Save } from "lucide-react";
import { isDirty, type OpenStrategyDoc } from "../state/workspace";
import { publicStrategyId } from "../lib/params";

interface PropertiesPanelProps {
  doc: OpenStrategyDoc;
  runtimeCount: number;
  savingDescription: boolean;
  onSaveDescription: (description: string) => void;
  onRename: () => void;
}

function formatDate(value: number | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString();
}

export function PropertiesPanel({
  doc,
  runtimeCount,
  savingDescription,
  onSaveDescription,
  onRename,
}: PropertiesPanelProps) {
  const [description, setDescription] = useState(doc.description);
  useEffect(() => setDescription(doc.description), [doc.description]);
  const descriptionChanged = description !== doc.description;

  return (
    <div className="p-3.5 grid gap-4">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--cx-border)]">
        <div>
          <p className="text-[9.5px] font-semibold uppercase tracking-widest text-[var(--cx-text-muted)] m-0">Definition</p>
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--cx-text)] m-0 mt-0.5">
            <Fingerprint size={14} className="text-[var(--cx-accent)]" /> Properties
          </h3>
        </div>
        <button className="cx-btn-ghost py-1 px-2 text-[11px]" type="button" onClick={onRename}>
          <Pencil size={12} /> Rename
        </button>
      </div>

      <dl className="m-0 grid gap-2 text-[12px]">
        {[
          { label: "Name", value: <code>{publicStrategyId(doc.id)}</code> },
          { label: "Source of truth", value: "CoreX strategy database" },
          { label: "Created", value: formatDate(doc.createdAt) },
          { label: "Last modified", value: formatDate(doc.updatedAt) },
          { label: "Schema status", value: doc.schemaStatus || "Unknown" },
          {
            label: "Declared symbols",
            value: doc.symbols.length ? (
              <div className="flex flex-wrap gap-1">
                {doc.symbols.map((sym) => (
                  <span key={sym} className="cx-status-badge text-[10.5px] font-mono">{sym}</span>
                ))}
              </div>
            ) : "None reported by the engine",
          },
          { label: "Runtime instances", value: runtimeCount ? `${runtimeCount} registered` : "None registered" },
          { label: "Editor state", value: isDirty(doc) ? "Unsaved changes in this tab" : "Tab matches the saved source" },
        ].map((row) => (
          <div key={row.label} className="flex flex-col gap-0.5 pb-2 border-b border-[var(--cx-border)]/60">
            <dt className="text-[11px] text-[var(--cx-text-muted)]">{row.label}</dt>
            <dd className="m-0 text-[var(--cx-text)] font-medium break-words">{row.value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-2">
        <div className="flex items-center justify-between text-[11.5px]">
          <label htmlFor="strategy-description" className="font-medium text-[var(--cx-text-secondary)]">Description</label>
          <span className="font-mono text-[10.5px] text-[var(--cx-text-muted)]">{description.length}/2000</span>
        </div>
        <textarea
          id="strategy-description"
          className="cx-textarea text-[12px]"
          rows={4}
          maxLength={2000}
          value={description}
          placeholder="Describe what this strategy does, its market, and its risk assumptions."
          onChange={(event) => setDescription(event.target.value)}
        />
        <div className="flex items-center gap-2">
          <button
            className="cx-btn-primary text-[11.5px] py-1.5 px-3"
            type="button"
            disabled={!descriptionChanged || savingDescription || description.length > 2000}
            onClick={() => onSaveDescription(description)}
          >
            <Save size={13} /> {savingDescription ? "Saving…" : "Save description"}
          </button>
          {descriptionChanged && !savingDescription && (
            <button className="cx-btn-ghost text-[11.5px]" type="button" onClick={() => setDescription(doc.description)}>
              Revert
            </button>
          )}
        </div>
      </div>

      <p className="flex items-start gap-2 p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-[11px] text-[var(--cx-text-muted)] m-0">
        <Info size={13} className="shrink-0 mt-0.5 text-[var(--cx-accent)]" />
        <span>
          This panel edits the saved definition only. Running instances, account bindings, and live events belong to the Runtime panel.
        </span>
      </p>
    </div>
  );
}
