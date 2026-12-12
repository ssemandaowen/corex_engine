import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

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

/** Shared confirmation dialog for destructive or irreversible workspace actions. */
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
    <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className={`confirm-dialog ${tone}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="confirm-dialog-icon"><AlertTriangle size={22} /></div>
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="confirm-dialog-actions">
          <button className="quiet-button" type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button
            className={tone === "danger" ? "danger-button" : "primary-button"}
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

/** Shared single-value prompt used for create, rename and duplicate. */
interface UnsavedChangesDialogProps {
  name: string;
  busy?: boolean;
  error?: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Three-way guard shown before closing a tab with unsaved source. */
export function UnsavedChangesDialog({
  name,
  busy = false,
  error,
  onSave,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  return (
    <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="confirm-dialog warn" role="dialog" aria-modal="true" aria-label="Unsaved changes">
        <div className="confirm-dialog-icon"><AlertTriangle size={22} /></div>
        <h2>Unsaved changes</h2>
        <p>
          <strong>{name}</strong> has source changes the engine has not received.
          Save before closing, or discard them permanently.
        </p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="confirm-dialog-actions three-way">
          <button className="quiet-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="danger-button" type="button" onClick={onDiscard} disabled={busy}>Discard</button>
          <button className="primary-button" type="button" onClick={onSave} disabled={busy}>{busy ? "Saving…" : "Save & close"}</button>
        </div>
      </div>
    </div>
  );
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
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <form
        className="account-modal strategy-prompt"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
      >
        <div className="account-modal-heading">
          <div>
            <p className="eyebrow">STRATEGY</p>
            <h2>{title}</h2>
            <p className="muted">{description}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onCancel} disabled={busy}>✕</button>
        </div>
        <div className="account-modal-form">
          <label className="account-field">
            <span>{label}</span>
            <input
              autoFocus
              type="text"
              value={value}
              maxLength={64}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
              disabled={busy}
              required
            />
            {hint && <small>{hint}</small>}
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="account-modal-actions">
            <button type="button" className="quiet-button" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="submit" className="primary-button" disabled={busy || !value.trim()}>{busy ? "Working…" : confirmLabel}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
