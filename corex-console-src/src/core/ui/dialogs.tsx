import type { ReactNode } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
    >
      <div
        className="w-full max-w-[420px] p-6 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)] text-center"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="w-11 h-11 mx-auto mb-3.5 rounded-full flex items-center justify-center bg-[var(--cx-warn-soft)] text-[var(--cx-warn)]">
          <AlertTriangle size={20} />
        </div>
        <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">{title}</h2>
        <p className="mt-2.5 mb-5 text-[12px] leading-relaxed text-[var(--cx-text-muted)]">{message}</p>
        <div className="flex items-center justify-center gap-2.5">
          <button className="cx-btn-ghost" type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button
            className={tone === "danger" ? "cx-btn-danger" : "cx-btn-primary"}
            type="button"
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface UnsavedChangesDialogProps {
  name: string;
  busy?: boolean;
  error?: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedChangesDialog({
  name,
  busy = false,
  error,
  onSave,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
    >
      <div
        className="w-full max-w-[440px] p-6 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)] text-center"
        role="dialog"
        aria-modal="true"
        aria-label="Unsaved changes"
      >
        <div className="w-11 h-11 mx-auto mb-3.5 rounded-full flex items-center justify-center bg-[var(--cx-warn-soft)] text-[var(--cx-warn)]">
          <AlertTriangle size={20} />
        </div>
        <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Unsaved changes</h2>
        <p className="mt-2.5 mb-4 text-[12px] leading-relaxed text-[var(--cx-text-muted)]">
          <strong className="text-[var(--cx-text)]">{name}</strong> has unsaved edits. Save before closing, or discard them permanently.
        </p>
        {error && <p className="mb-3 text-[12px] text-[var(--cx-bad)]" role="alert">{error}</p>}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button className="cx-btn-ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="cx-btn-danger" type="button" onClick={onDiscard} disabled={busy}>Discard</button>
          <button className="cx-btn-primary" type="button" onClick={onSave} disabled={busy}>{busy ? "Saving…" : "Save & close"}</button>
        </div>
      </div>
    </div>
  );
}

interface TextPromptDialogProps {
  title: string;
  description: string;
  label: string;
  value: string;
  placeholder?: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function TextPromptDialog({
  title,
  description,
  label,
  value,
  placeholder,
  confirmLabel,
  busy = false,
  error,
  hint,
  onChange,
  onSubmit,
  onCancel,
}: TextPromptDialogProps) {
  return (
    <div
      className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}
    >
      <form
        className="w-full max-w-[460px] p-5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)]"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-accent)] m-0">Strategy</p>
            <h2 className="text-[16px] font-semibold text-[var(--cx-text)] mt-1 mb-0">{title}</h2>
            <p className="text-[12px] text-[var(--cx-text-muted)] mt-1 mb-0">{description}</p>
          </div>
          <button type="button" className="cx-icon-btn" aria-label="Close dialog" onClick={onCancel} disabled={busy}>
            <X size={15} />
          </button>
        </div>
        <div className="grid gap-3.5">
          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
            <span>{label}</span>
            <input
              autoFocus
              className="cx-input"
              type="text"
              value={value}
              maxLength={64}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
              disabled={busy}
              required
            />
            {hint && <small className="text-[11px] font-normal text-[var(--cx-text-muted)]">{hint}</small>}
          </label>
          {error && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
            <button type="button" className="cx-btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="submit" className="cx-btn-primary" disabled={busy || !value.trim()}>{busy ? "Working…" : confirmLabel}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
