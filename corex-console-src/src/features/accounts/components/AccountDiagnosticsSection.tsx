import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import type { AccountDiagnostics } from "../../../core/contracts/accounts";
import { toApiError } from "../../../core/api/http";
import { formatTimestamp, prettyProvider, redactObjectSecrets, valuationTone } from "../lib/format";

interface AccountDiagnosticsSectionProps {
  diagnostics?: AccountDiagnostics;
  loading: boolean;
  error: unknown;
  onRefresh: () => void;
}

export function AccountDiagnosticsSection({
  diagnostics,
  loading,
  error,
  onRefresh,
}: AccountDiagnosticsSectionProps) {
  const err = error ? toApiError(error) : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Account Diagnostics</h3>
          <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
            Whitelisted public identity, settings provenance, redacted connections, runtime risk pins, and accounting health.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {diagnostics?.generatedAt && (
            <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">
              Generated {formatTimestamp(diagnostics.generatedAt)}
            </span>
          )}
          <button type="button" className="cx-btn-ghost py-1 px-2.5 text-[11.5px]" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      {loading && (
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2.5">
          <div className="h-4 w-44 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-4 w-72 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      )}

      {err && (
        <div className="rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] p-4 flex flex-wrap items-center justify-between gap-3" role="alert">
          <div className="flex items-start gap-2.5 text-[var(--cx-bad)]">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Could not load account diagnostics</strong>
              <p className="text-[12px] m-0 mt-0.5">{err.message}</p>
            </div>
          </div>
          <button type="button" className="cx-btn-secondary py-1 px-3 text-[11.5px]" onClick={onRefresh}>
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}

      {diagnostics && (
        <div className="grid gap-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {/* Account summary */}
            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2 content-start text-[12px]">
              <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0 pb-1.5 border-b border-[var(--cx-border)]">Account</h4>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">ID</span><code className="font-mono">{diagnostics.account.accountId || "—"}</code></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Label</span><span>{diagnostics.account.label || "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Type</span><span className="font-mono">{String(diagnostics.account.type || "—").toUpperCase()}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Status</span><span className="font-mono">{String(diagnostics.account.status || "—").toUpperCase()}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Default</span><span className="font-mono">{diagnostics.account.isDefault ? "Yes" : "No"}</span></div>
            </section>

            {/* Current settings summary */}
            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2 content-start text-[12px]">
              <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0 pb-1.5 border-b border-[var(--cx-border)]">Settings Snapshot</h4>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Schema / Version</span><span className="font-mono">s{diagnostics.settings?.schemaVersion ?? "—"} / v{diagnostics.settings?.settingsVersion ?? "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Configured Drawdown</span><span className="font-mono">{diagnostics.settings?.values?.maxDrawdownPct != null ? `${diagnostics.settings.values.maxDrawdownPct}%` : "Not set"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Effective Drawdown</span><span className="font-mono">{diagnostics.settings?.effective?.maxDrawdownPct != null ? `${diagnostics.settings.effective.maxDrawdownPct}%` : "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Provenance</span><span className="font-mono">{diagnostics.settings?.provenance?.maxDrawdownPct || "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Updated</span><span>{formatTimestamp(diagnostics.settings?.updatedAt)}</span></div>
            </section>

            {/* Accounting availability */}
            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2 content-start text-[12px]">
              <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0 pb-1.5 border-b border-[var(--cx-border)]">Accounting Availability</h4>
              <div className="flex justify-between items-center gap-2">
                <span className="text-[var(--cx-text-muted)]">Status</span>
                <span className="cx-status-badge text-[10px]" data-tone={valuationTone(diagnostics.accounting?.status)}>
                  {diagnostics.accounting?.status || "UNAVAILABLE"}
                </span>
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-[var(--cx-text-muted)]">Valuation</span>
                <span className="cx-status-badge text-[10px]" data-tone={valuationTone(diagnostics.accounting?.valuationStatus)}>
                  {diagnostics.accounting?.valuationStatus || "UNAVAILABLE"}
                </span>
              </div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Currency</span><span className="font-mono">{diagnostics.accounting?.currency || "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">Book ID</span><code className="font-mono">{diagnostics.accounting?.bookId || "—"}</code></div>
              <div className="flex justify-between gap-2"><span className="text-[var(--cx-text-muted)]">As Of</span><span>{formatTimestamp(diagnostics.accounting?.asOf)}</span></div>
            </section>
          </div>

          {/* Runtime pins table */}
          <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-between gap-2">
              <strong className="text-[13px] text-[var(--cx-text)]">Runtime Risk &amp; Connection Pins ({diagnostics.runtimes.length})</strong>
              <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">Server snapshot</span>
            </div>
            {diagnostics.runtimes.length ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-left text-[11px] text-[var(--cx-text-muted)]">
                      <th className="py-2 px-3 font-medium">Runtime / Strategy</th>
                      <th className="py-2 px-3 font-medium">Symbol / Mode</th>
                      <th className="py-2 px-3 font-medium">State</th>
                      <th className="py-2 px-3 font-medium text-right">Pinned Drawdown</th>
                      <th className="py-2 px-3 font-medium text-right">Initial Allocation</th>
                      <th className="py-2 px-3 font-medium">Data Pin</th>
                      <th className="py-2 px-3 font-medium">Settings Drift</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cx-border)]">
                    {diagnostics.runtimes.map((rt) => {
                      const snap = rt.risk || rt.riskSnapshot;
                      const dataPin = rt.dataConnectionId || (typeof rt.dataConnectionPin === "string" ? rt.dataConnectionPin : null);
                      return (
                        <tr key={rt.runtimeId} className="hover:bg-[var(--cx-bg-hover)]">
                          <td className="py-2 px-3">
                            <div className="font-semibold text-[var(--cx-text)]">{rt.strategyName || rt.runtimeId}</div>
                            <div className="font-mono text-[10.5px] text-[var(--cx-text-muted)]">{rt.runtimeId}</div>
                          </td>
                          <td className="py-2 px-3 font-mono">{rt.symbol || "—"} · {rt.mode || "—"}</td>
                          <td className="py-2 px-3"><span className="cx-status-badge text-[10px]">{rt.actualState || "UNKNOWN"}</span></td>
                          <td className="py-2 px-3 font-mono text-right">{snap?.maxDrawdownPct != null ? `${snap.maxDrawdownPct}%` : "Unavailable"}</td>
                          <td className="py-2 px-3 font-mono text-right">{snap?.initialAllocation != null ? String(snap.initialAllocation) : "Unavailable"}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-[var(--cx-text-muted)]">{dataPin || "—"}</td>
                          <td className="py-2 px-3">
                            {snap?.differsFromCurrent ? (
                              <span className="cx-status-badge text-[10px]" data-tone="warn">DIFFERS</span>
                            ) : (
                              <span className="cx-status-badge text-[10px]" data-tone="good">CURRENT</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[12px] text-[var(--cx-text-muted)] p-4 m-0">No runtimes recorded for this account.</p>
            )}
          </section>

          {/* Redacted public connection summaries */}
          <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-between gap-2">
              <strong className="text-[13px] text-[var(--cx-text)]">Sanitized Connection Summaries ({diagnostics.connections.length})</strong>
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--cx-text-muted)]">
                <ShieldCheck size={12} /> Secrets redacted
              </span>
            </div>
            {diagnostics.connections.length ? (
              <div className="divide-y divide-[var(--cx-border)]">
                {diagnostics.connections.map((conn, idx) => {
                  const safeConfig = redactObjectSecrets(conn.config);
                  return (
                    <div key={conn.connectionId || idx} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <div className="grid gap-0.5">
                        <strong className="text-[var(--cx-text)]">{prettyProvider(String(conn.connectorType || "connector"))}</strong>
                        <span className="font-mono text-[11px] text-[var(--cx-text-muted)]">
                          id: {conn.connectionId || "—"} · v{conn.settingsVersion ?? "—"} · {conn.axis || "connector"}
                          {Object.keys(safeConfig).length ? ` · config: ${JSON.stringify(safeConfig)}` : ""}
                        </span>
                      </div>
                      <span className="cx-status-badge text-[10px]">
                        {conn.hasSecrets ? "Credentials encrypted" : "No secrets"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[12px] text-[var(--cx-text-muted)] p-4 m-0">No connections associated with this account.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
