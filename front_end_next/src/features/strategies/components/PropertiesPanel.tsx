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
    <div className="properties-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">DEFINITION</p>
          <h3><Fingerprint size={14} /> Properties</h3>
        </div>
        <button className="quiet-button" type="button" onClick={onRename}>
          <Pencil size={12} /> Rename
        </button>
      </div>

      <dl className="property-list">
        <div>
          <dt>Name</dt>
          <dd><code>{publicStrategyId(doc.id)}</code></dd>
        </div>
        <div>
          <dt>Source of truth</dt>
          <dd>CoreX strategy database</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDate(doc.createdAt)}</dd>
        </div>
        <div>
          <dt>Last modified</dt>
          <dd>{formatDate(doc.updatedAt)}</dd>
        </div>
        <div>
          <dt>Schema status</dt>
          <dd>{doc.schemaStatus || "Unknown"}</dd>
        </div>
        <div>
          <dt>Declared symbols</dt>
          <dd>{doc.symbols.length ? doc.symbols.join(", ") : "None reported by the engine"}</dd>
        </div>
        <div>
          <dt>Runtime instances</dt>
          <dd>{runtimeCount ? `${runtimeCount} registered` : "None registered"}</dd>
        </div>
        <div>
          <dt>Editor state</dt>
          <dd>{isDirty(doc) ? "Unsaved changes in this tab" : "Tab matches the saved source"}</dd>
        </div>
      </dl>

      <div className="property-description">
        <div className="property-description-heading">
          <label htmlFor="strategy-description">Description</label>
          <span>{description.length}/2000</span>
        </div>
        <textarea
          id="strategy-description"
          rows={4}
          maxLength={2000}
          value={description}
          placeholder="Describe what this strategy does, its market and its risk assumptions."
          onChange={(event) => setDescription(event.target.value)}
        />
        <div className="property-description-actions">
          <button
            className="primary-button compact"
            type="button"
            disabled={!descriptionChanged || savingDescription || description.length > 2000}
            onClick={() => onSaveDescription(description)}
          >
            <Save size={13} /> {savingDescription ? "Saving…" : "Save description"}
          </button>
          {descriptionChanged && !savingDescription && (
            <button className="quiet-button" type="button" onClick={() => setDescription(doc.description)}>
              Revert
            </button>
          )}
        </div>
      </div>

      <p className="property-note">
        <Info size={13} />
        This panel edits the saved definition only. Running instances, their
        account bindings and live events are separate and belong to the Runtime panel.
      </p>
    </div>
  );
}
