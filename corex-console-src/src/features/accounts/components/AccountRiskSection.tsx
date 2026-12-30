import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Info, RefreshCw, Save, ShieldAlert } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import type {
  AccountDiagnostics,
  AccountSettingDescriptor,
  AccountSettings,
  TradingAccount,
} from "../../../core/contracts/accounts";
import { toApiError } from "../../../core/api/http";
import { descriptorKey, descriptorTitle, formatTimestamp, isSettingEditable } from "../lib/format";

interface AccountRiskSectionProps {
  account: TradingAccount;
  userId: string | null;
  settings?: AccountSettings;
  settingsLoading: boolean;
  settingsError: unknown;
  onRefreshSettings: () => Promise<unknown>;
  diagnostics?: AccountDiagnostics;
}

export function AccountRiskSection({
  account,
  userId,
  settings,
  settingsLoading,
  settingsError,
  onRefreshSettings,
  diagnostics,
}: AccountRiskSectionProps) {
  const queryClient = useQueryClient();
  const activeAccountRef = useRef(account.accountId);
  activeAccountRef.current = account.accountId;

  const isArchived = account.status === "archived";
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [conflictNotice, setConflictNotice] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  useEffect(() => {
    setFormError("");
    setConflictNotice("");
    setSavedNotice("");
  }, [account.accountId, userId]);

  useEffect(() => {
    if (!settings) {
      setDraftValues({});
      return;
    }
    const next: Record<string, string> = {};
    for (const descriptor of settings.schema) {
      const key = descriptorKey(descriptor);
      if (!key) continue;
      const configured = settings.values[key];
      const effective = settings.effective[key];
      const fallback = configured ?? effective ?? descriptor.default ?? "";
      next[key] = fallback === null || fallback === undefined ? "" : String(fallback);
    }
    setDraftValues(next);
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: async (input: {
      accountId: string;
      expectedSettingsVersion: number;
      patch: Record<string, unknown>;
    }) => {
      const updated = await accountsApi.updateSettings(input.accountId, input.expectedSettingsVersion, input.patch);
      return { updated, targetAccountId: input.accountId };
    },
    onSuccess: async ({ updated, targetAccountId }) => {
      queryClient.setQueryData(["accounts", "settings", targetAccountId, userId], updated);
      await queryClient.invalidateQueries({ queryKey: ["accounts", "diagnostics", targetAccountId, userId] });
      if (activeAccountRef.current !== targetAccountId) return;
      setConflictNotice("");
      setFormError("");
      setSavedNotice(`Saved settings v${updated.settingsVersion}. Applies to new runtimes only.`);
    },
    onError: async (reasonErr, variables) => {
      const apiErr = toApiError(reasonErr);
      if (apiErr.code === "ACCOUNT_SETTINGS_VERSION_CONFLICT" || apiErr.status === 409) {
        await queryClient.invalidateQueries({ queryKey: ["accounts", "settings", variables.accountId, userId] });
        await onRefreshSettings();
        if (activeAccountRef.current !== variables.accountId) return;
        setSavedNotice("");
        setFormError("");
        setConflictNotice(
          "Account settings changed on the server while you were editing (version conflict). Latest server settings have been reloaded below—review them before saving again.",
        );
        return;
      }
      if (activeAccountRef.current !== variables.accountId) return;
      setSavedNotice("");
      setFormError(apiErr.message);
    },
  });

  const descriptors = settings?.schema || [];
  const riskDescriptors: AccountSettingDescriptor[] = descriptors.filter((d) => {
    const key = descriptorKey(d);
    if (!key) return false;
    return !["riskMaxDailyLossPct", "riskMaxPositionPct"].includes(key);
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!settings || isArchived || saveMutation.isPending) return;
    setFormError("");
    setConflictNotice("");
    setSavedNotice("");

    const patch: Record<string, unknown> = {};
    for (const descriptor of riskDescriptors) {
      if (!isSettingEditable(descriptor)) continue;
      const key = descriptorKey(descriptor);
      const rawValue = (draftValues[key] ?? "").trim();
      if (descriptor.type === "number" || descriptor.type === "integer") {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) {
          setFormError(`${descriptorTitle(descriptor)} must be a valid number.`);
          return;
        }
        if (descriptor.min !== undefined && parsed < descriptor.min) {
          setFormError(`${descriptorTitle(descriptor)} must be at least ${descriptor.min}${descriptor.unit === "percent" ? "%" : ""}.`);
          return;
        }
        if (descriptor.max !== undefined && parsed > descriptor.max) {
          setFormError(`${descriptorTitle(descriptor)} must be at most ${descriptor.max}${descriptor.unit === "percent" ? "%" : ""}.`);
          return;
        }
        patch[key] = parsed;
      } else if (descriptor.type === "boolean") {
        patch[key] = rawValue.toLowerCase() === "true";
      } else {
        patch[key] = rawValue;
      }
    }

    if (!Object.keys(patch).length) {
      setFormError("No editable risk controls are available in the current schema.");
      return;
    }

    saveMutation.mutate({
      accountId: account.accountId,
      expectedSettingsVersion: settings.settingsVersion,
      patch,
    });
  };

  const runtimes = diagnostics?.runtimes || [];
  const loadErr = settingsError ? toApiError(settingsError) : null;

  return (
    <div className="grid gap-4">
      <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2 text-[var(--cx-text-secondary)]">
          <Info size={14} className="text-[var(--cx-accent)] shrink-0" />
          <span>
            Account risk controls apply to the <strong>next</strong> runtime started on this account. Active runtimes retain their pinned risk snapshot.
          </span>
        </div>
        {settings && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--cx-text-muted)]">
            <span>Schema v{settings.schemaVersion}</span>
            <span>· Settings v{settings.settingsVersion}</span>
            <span>· {settings.effective.applyPolicy || "NEXT_RUNTIME"}</span>
          </div>
        )}
      </div>

      {settingsLoading && (
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2.5">
          <div className="h-4 w-44 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-4 w-72 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      )}

      {loadErr && (
        <div className="rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] p-4 flex flex-wrap items-center justify-between gap-3" role="alert">
          <div className="flex items-start gap-2.5 text-[var(--cx-bad)]">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Could not load account risk settings</strong>
              <p className="text-[12px] m-0 mt-0.5">{loadErr.message}</p>
            </div>
          </div>
          <button type="button" className="cx-btn-secondary py-1 px-3 text-[11.5px]" onClick={() => void onRefreshSettings()}>
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}

      {conflictNotice && (
        <div className="rounded-lg border border-[var(--cx-warn)]/50 bg-[var(--cx-warn-soft)] p-4 flex items-start gap-2.5" role="alert">
          <ShieldAlert size={17} className="text-[var(--cx-warn)] shrink-0 mt-0.5" />
          <div className="text-[12px] text-[var(--cx-text)]">{conflictNotice}</div>
        </div>
      )}

      {savedNotice && (
        <div className="rounded-lg border border-[var(--cx-good)]/40 bg-[var(--cx-good-soft)] p-3.5 text-[12px] text-[var(--cx-text)]" role="status">
          {savedNotice}
        </div>
      )}

      {settings && (
        <form className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-4" onSubmit={handleSubmit}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--cx-border)]">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Schema-Driven Risk Controls</h3>
              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
                Only controls enforced by the universal risk gate are exposed here.
              </p>
            </div>
            <button
              type="button"
              className="cx-btn-ghost py-1 px-2.5 text-[11px]"
              onClick={() => void onRefreshSettings()}
              disabled={saveMutation.isPending}
            >
              <RefreshCw size={12} /> Reload server values
            </button>
          </div>

          {riskDescriptors.length === 0 ? (
            <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No risk setting descriptors returned by the server schema.</p>
          ) : (
            <div className="grid gap-4">
              {riskDescriptors.map((descriptor) => {
                const key = descriptorKey(descriptor);
                const editable = isSettingEditable(descriptor) && !isArchived;
                const configuredVal = settings.values[key];
                const effectiveVal = settings.effective[key];
                const provenanceVal = settings.provenance[key] || "ENGINE_DEFAULT";
                const unitSuffix = descriptor.unit === "percent" ? "%" : descriptor.unit || "";

                return (
                  <div key={key} className="p-4 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] grid gap-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <strong className="block text-[13px] text-[var(--cx-text)]">{descriptorTitle(descriptor)}</strong>
                        {descriptor.description && (
                          <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">{descriptor.description}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="cx-status-badge text-[10px]" data-tone={provenanceVal === "ACCOUNT_SETTING" ? "good" : "neutral"}>
                          {provenanceVal}
                        </span>
                        <span className="cx-status-badge text-[10px]">
                          {(descriptor.applyPolicy || settings.effective.applyPolicy || "next-runtime").toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                      <label className="grid gap-1 text-[11.5px] font-medium text-[var(--cx-text-secondary)]">
                        <span>New value {unitSuffix ? `(${unitSuffix})` : ""}</span>
                        <input
                          className="cx-input font-mono"
                          type={descriptor.type === "number" || descriptor.type === "integer" ? "number" : "text"}
                          min={descriptor.min}
                          max={descriptor.max}
                          step={descriptor.step ?? "any"}
                          disabled={!editable || saveMutation.isPending}
                          value={draftValues[key] ?? ""}
                          onChange={(event) => {
                            const nextVal = event.target.value;
                            setDraftValues((curr) => ({ ...curr, [key]: nextVal }));
                            setFormError("");
                            setSavedNotice("");
                          }}
                          required={editable}
                        />
                      </label>

                      <div className="grid gap-0.5 text-[11.5px]">
                        <span className="text-[var(--cx-text-muted)]">Configured (saved)</span>
                        <strong className="font-mono text-[var(--cx-text)]">
                          {configuredVal != null ? `${configuredVal}${unitSuffix}` : "Not set (uses default)"}
                        </strong>
                      </div>

                      <div className="grid gap-0.5 text-[11.5px]">
                        <span className="text-[var(--cx-text-muted)]">Effective</span>
                        <strong className="font-mono text-[var(--cx-text)]">
                          {effectiveVal != null ? `${effectiveVal}${unitSuffix}` : "Unavailable"}
                        </strong>
                      </div>

                      <div className="grid gap-0.5 text-[11.5px]">
                        <span className="text-[var(--cx-text-muted)]">Bounds &amp; Default</span>
                        <span className="font-mono text-[var(--cx-text-secondary)]">
                          {descriptor.min ?? "—"}–{descriptor.max ?? "—"}{unitSuffix} (default {descriptor.default ?? "—"}{unitSuffix})
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-mono text-[var(--cx-text-muted)] pt-2 border-t border-[var(--cx-border)]">
                      {descriptor.section && <span>section: {descriptor.section}</span>}
                      {descriptor.group && <span>· group: {descriptor.group}</span>}
                      {descriptor.authority && <span>· authority: {descriptor.authority}</span>}
                      <span>· updated: {formatTimestamp(settings.updatedAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {formError && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{formError}</p>}

          {isArchived && (
            <p className="text-[12px] text-[var(--cx-warn)] m-0">
              Archived accounts are read-only and cannot update risk settings.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--cx-border)]">
            <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">
              Optimistic concurrency token: expectedSettingsVersion={settings.settingsVersion}
            </span>
            <button
              type="submit"
              className="cx-btn-primary"
              disabled={isArchived || saveMutation.isPending || riskDescriptors.every((d) => !isSettingEditable(d))}
            >
              <Save size={14} /> {saveMutation.isPending ? "Saving settings…" : "Save risk settings"}
            </button>
          </div>
        </form>
      )}

      {/* Runtime-pinned risk snapshot comparison */}
      <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-[var(--cx-text)] m-0">Runtime-Pinned Risk Snapshots</h3>
            <p className="text-[11px] text-[var(--cx-text-muted)] m-0">
              Existing runtimes retain the settings snapshot pinned when started.
            </p>
          </div>
          <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">{runtimes.length} runtimes</span>
        </div>

        {runtimes.length === 0 ? (
          <p className="text-[12px] text-[var(--cx-text-muted)] p-4 m-0">
            No runtimes currently reported in diagnostics for this account.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-left text-[11px] text-[var(--cx-text-muted)]">
                  <th className="py-2 px-3 font-medium">Runtime</th>
                  <th className="py-2 px-3 font-medium">State</th>
                  <th className="py-2 px-3 font-medium text-right">Pinned Drawdown</th>
                  <th className="py-2 px-3 font-medium text-right">Initial Allocation</th>
                  <th className="py-2 px-3 font-medium">Settings Pin</th>
                  <th className="py-2 px-3 font-medium">Drift vs Current</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cx-border)]">
                {runtimes.map((rt) => {
                  const snap = rt.risk || rt.riskSnapshot;
                  return (
                    <tr key={rt.runtimeId} className="hover:bg-[var(--cx-bg-hover)]">
                      <td className="py-2 px-3">
                        <div className="font-semibold text-[var(--cx-text)]">{rt.strategyName || rt.runtimeId}</div>
                        <div className="font-mono text-[10.5px] text-[var(--cx-text-muted)]">{rt.runtimeId} · {rt.symbol || "—"}</div>
                      </td>
                      <td className="py-2 px-3">
                        <span className="cx-status-badge text-[10px]">{rt.actualState || rt.mode || "UNKNOWN"}</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-right">
                        {snap?.maxDrawdownPct != null ? `${snap.maxDrawdownPct}%` : "Unavailable"}
                      </td>
                      <td className="py-2 px-3 font-mono text-right">
                        {snap?.initialAllocation != null ? String(snap.initialAllocation) : "Unavailable"}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[var(--cx-text-muted)]">
                        v{snap?.settingsVersion ?? "—"} · {snap?.provenance || "—"}
                      </td>
                      <td className="py-2 px-3">
                        {snap?.differsFromCurrent ? (
                          <span className="cx-status-badge text-[10px]" data-tone="warn">DIFFERS FROM CURRENT</span>
                        ) : (
                          <span className="cx-status-badge text-[10px]" data-tone="good">MATCHES CURRENT</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
