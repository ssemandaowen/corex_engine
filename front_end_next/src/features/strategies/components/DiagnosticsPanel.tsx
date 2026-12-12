import { CircleAlert, CircleCheck, MapPin, Terminal } from "lucide-react";
import type { OpenStrategyDoc } from "../state/workspace";
import { countDiagnostics } from "../lib/params";

interface DiagnosticsPanelProps {
  doc: OpenStrategyDoc;
  onNavigate: (line?: number, column?: number) => void;
}

function formatTime(value: number | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString();
}

function severityClass(severity: string) {
  const value = severity.toLowerCase();
  if (value === "warning") return "warn";
  if (value === "info" || value === "hint") return "info";
  return "bad";
}

export function DiagnosticsPanel({ doc, onNavigate }: DiagnosticsPanelProps) {
  const counts = countDiagnostics(doc.diagnostics);
  const hasRun = doc.diagnosticsAt !== null || doc.validationStatus !== "unknown";
  const sourceLabel = doc.diagnosticsSource === "unsaved" ? "unsaved buffer" : "last saved source";

  return (
    <div className="diagnostics-panel" aria-live="polite">
      <div className="dock-heading">
        <div className="dock-heading-copy">
          <Terminal size={14} />
          <strong>Diagnostics</strong>
          <span className={`status-tag ${counts.errors ? "bad" : counts.warnings ? "warn" : doc.validationStatus === "valid" ? "good" : "neutral"}`}>
            {counts.errors ? `${counts.errors} error${counts.errors === 1 ? "" : "s"}` : counts.warnings ? `${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}` : doc.validationStatus === "valid" ? "Clean" : "Not run"}
          </span>
          {hasRun && (
            <small className="dock-source">
              Results for the <b>{sourceLabel}</b>
              {doc.diagnosticsAt ? ` · ${formatTime(doc.diagnosticsAt)}` : ""}
            </small>
          )}
        </div>
 
      </div>

      {doc.diagnostics.length > 0 ? (
        <ul className="diagnostic-list">
          {doc.diagnostics.map((item, index) => {
            const tone = severityClass(item.severity);
            const location = item.line
              ? `Ln ${item.line}${item.column ? `, Col ${item.column}` : ""}`
              : null;
            return (
              <li key={`${item.code || "diag"}-${index}`} className={`diagnostic-item ${tone}`}>
                <button
                  type="button"
                  className="diagnostic-main"
                  disabled={!item.line}
                  onClick={() => onNavigate(item.line, item.column)}
                  title={item.line ? "Jump to this location in the editor" : undefined}
                >
                  <CircleAlert size={13} />
                  <span className="diagnostic-copy">
                    <strong>{item.message}</strong>
                    <small>
                      {item.severity.toUpperCase()}
                      {item.code ? ` · ${item.code}` : ""}
                      {location ? ` · ${location}` : ""}
                    </small>
                  </span>
                  {item.line && <span className="diagnostic-jump"><MapPin size={11} /> Go to</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : !hasRun ? (
        <div className="dock-empty">
          <Terminal size={18} />
          <p>Save the strategy to compile and validate it.</p>
        </div>
      ) : doc.validationStatus === "valid" ? (
        <div className="dock-success">
          <CircleCheck size={18} />
          <div>
            <strong>Source compiled successfully.</strong>
          </div>
        </div>
      ) : (
        <div className="dock-empty">
          <Terminal size={18} />
          <p>Review the errors above and update the source.</p>
        </div>
      )}

     </div>
  );
}
