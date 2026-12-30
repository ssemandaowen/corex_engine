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

export function DiagnosticsPanel({ doc, onNavigate }: DiagnosticsPanelProps) {
  const counts = countDiagnostics(doc.diagnostics);
  const hasRun = doc.diagnosticsAt !== null || doc.validationStatus !== "unknown";
  const sourceLabel = doc.diagnosticsSource === "unsaved" ? "unsaved buffer" : "last saved source";

  const badgeTone = counts.errors ? "bad" : counts.warnings ? "warn" : doc.validationStatus === "valid" ? "good" : "neutral";
  const badgeText = counts.errors
    ? `${counts.errors} error${counts.errors === 1 ? "" : "s"}`
    : counts.warnings
      ? `${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}`
      : doc.validationStatus === "valid"
        ? "Clean"
        : "Not run";

  return (
    <div className="h-full min-h-0 flex flex-col" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal size={14} className="text-[var(--cx-accent)] shrink-0" />
          <strong className="text-[12px] font-semibold text-[var(--cx-text)]">Diagnostics</strong>
          <span className="cx-status-badge" data-tone={badgeTone}>{badgeText}</span>
          {hasRun && (
            <small className="text-[11px] text-[var(--cx-text-muted)] truncate">
              Results for <b className="text-[var(--cx-text-secondary)]">{sourceLabel}</b>
              {doc.diagnosticsAt ? ` · ${formatTime(doc.diagnosticsAt)}` : ""}
            </small>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {doc.diagnostics.length > 0 ? (
          <ul className="m-0 p-0 list-none grid gap-1.5">
            {doc.diagnostics.map((item, index) => {
              const sev = item.severity.toLowerCase();
              const isWarn = sev === "warning";
              const isInfo = sev === "info" || sev === "hint";
              const location = item.line
                ? `Ln ${item.line}${item.column ? `, Col ${item.column}` : ""}`
                : null;
              return (
                <li
                  key={`${item.code || "diag"}-${index}`}
                  className={`rounded-md border ${
                    isWarn
                      ? "border-[var(--cx-warn)]/35 bg-[var(--cx-warn-soft)]"
                      : isInfo
                        ? "border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]"
                        : "border-[var(--cx-bad)]/35 bg-[var(--cx-bad-soft)]"
                  }`}
                >
                  <button
                    type="button"
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left bg-transparent border-0 disabled:cursor-default"
                    disabled={!item.line}
                    onClick={() => onNavigate(item.line, item.column)}
                    title={item.line ? "Jump to this location in the editor" : undefined}
                  >
                    <CircleAlert
                      size={14}
                      className={`shrink-0 ${
                        isWarn ? "text-[var(--cx-warn)]" : isInfo ? "text-[var(--cx-accent)]" : "text-[var(--cx-bad)]"
                      }`}
                    />
                    <span className="min-w-0 flex-1 grid">
                      <strong className="text-[12px] font-medium text-[var(--cx-text)]">{item.message}</strong>
                      <small className="text-[11px] text-[var(--cx-text-muted)] font-mono">
                        {item.severity.toUpperCase()}
                        {item.code ? ` · ${item.code}` : ""}
                        {location ? ` · ${location}` : ""}
                      </small>
                    </span>
                    {item.line && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--cx-accent)] shrink-0">
                        <MapPin size={11} /> Go to
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : !hasRun ? (
          <div className="h-full min-h-[100px] flex flex-col items-center justify-center gap-2 text-center text-[var(--cx-text-muted)]">
            <Terminal size={18} />
            <p className="text-[12px] m-0">Save (Ctrl/Cmd+S) or press Ctrl/Cmd+Enter to compile and validate this strategy.</p>
          </div>
        ) : doc.validationStatus === "valid" ? (
          <div className="flex items-center gap-2.5 p-3 rounded-md border border-[var(--cx-good)]/35 bg-[var(--cx-good-soft)] text-[var(--cx-good)]">
            <CircleCheck size={17} className="shrink-0" />
            <strong className="text-[12.5px] font-medium">Source compiled successfully with no errors.</strong>
          </div>
        ) : (
          <div className="h-full min-h-[100px] flex flex-col items-center justify-center gap-2 text-center text-[var(--cx-text-muted)]">
            <Terminal size={18} />
            <p className="text-[12px] m-0">Review the diagnostics above and update the source.</p>
          </div>
        )}
      </div>
    </div>
  );
}
