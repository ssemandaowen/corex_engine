import { AlertTriangle, Info, Radio, RefreshCw, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import type {
  AccountConnection,
  AccountDiagnostics,
  AccountSettings,
  AccountingSnapshot,
  TradingAccount,
} from "../../../core/contracts/accounts";
import { toApiError } from "../../../core/api/http";
import {
  formatDecimalDisplay,
  normalizeSnapshotPositions,
  prettyProvider,
  valuationTone,
} from "../lib/format";

interface AccountOverviewSectionProps {
  account: TradingAccount;
  accounting?: AccountingSnapshot;
  accountingLoading: boolean;
  accountingError: unknown;
  onRetryAccounting: () => void;
  settings?: AccountSettings;
  settingsError: unknown;
  diagnostics?: AccountDiagnostics;
  connections: AccountConnection[];
  connectionsLoading: boolean;
  onNavigateTab: (tab: "funds" | "risk" | "config" | "connectors" | "diagnostics") => void;
}

export function AccountOverviewSection({
  account,
  accounting,
  accountingLoading,
  accountingError,
  onRetryAccounting,
  settings,
  settingsError,
  diagnostics,
  connections,
  connectionsLoading,
  onNavigateTab,
}: AccountOverviewSectionProps) {
  const err = accountingError ? toApiError(accountingError) : null;
  const positions = normalizeSnapshotPositions(accounting?.positions);
  const cashEntries = Object.entries(accounting?.cashByCurrency || {});

  const runtimes = diagnostics?.runtimes || [];
  const differedRuntimes = runtimes.filter((rt) => {
    const snap = rt.risk || rt.riskSnapshot;
    return snap?.differsFromCurrent === true;
  });

  const activeConnections = connections.filter((conn) => conn.status === "active");
  const dataConnections = activeConnections.filter((conn) => conn.axis === "data");
  const execConnections = activeConnections.filter((conn) => conn.axis === "execution");

  return (
    <div className="grid gap-4">
      {/* Account identity + risk + connection readiness summary strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2.5 content-start">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
              <Wallet size={13} className="text-[var(--cx-accent)]" /> Selected Account
            </span>
            <div className="flex items-center gap-1.5">
              {account.isDefault && <span className="cx-status-badge text-[10px]" data-tone="warn">DEFAULT</span>}
              <span className="cx-status-badge text-[10px]" data-tone={account.type === "live" ? "warn" : "good"}>
                {account.type.toUpperCase()}
              </span>
              <span className="cx-status-badge text-[10px]" data-tone={account.status === "archived" ? "neutral" : "good"}>
                {(account.status || "active").toUpperCase()}
              </span>
            </div>
          </div>
          <div>
            <strong className="block text-[15px] text-[var(--cx-text)] truncate">
              {account.label || `${account.type.toUpperCase()} account`}
            </strong>
            <span className="block text-[11px] font-mono text-[var(--cx-text-muted)] truncate mt-0.5">
              {account.accountId}
            </span>
          </div>
          {account.type === "live" && (
            <p className="text-[11px] text-[var(--cx-warn)] m-0">
              LIVE broker trading and funding operations remain disabled until conformance is verified.
            </p>
          )}
        </section>

        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2.5 content-start">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
              <ShieldAlert size={13} className="text-[var(--cx-accent)]" /> Risk Policy
            </span>
            <button type="button" className="cx-btn-ghost py-0.5 px-2 text-[11px]" onClick={() => onNavigateTab("risk")}>
              Configure →
            </button>
          </div>
          {settings ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-[var(--cx-text-muted)]">Effective Max Drawdown</span>
                <strong className="text-[15px] font-mono text-[var(--cx-text)]">
                  {settings.effective.maxDrawdownPct != null ? `${settings.effective.maxDrawdownPct}%` : "Unavailable"}
                </strong>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--cx-text-muted)] font-mono">
                <span>v{settings.settingsVersion}</span>
                <span>· {settings.provenance.maxDrawdownPct || "ENGINE_DEFAULT"}</span>
                <span>· {settings.effective.applyPolicy || "NEXT_RUNTIME"}</span>
              </div>
              {differedRuntimes.length > 0 ? (
                <p className="text-[11px] text-[var(--cx-warn)] m-0">
                  {differedRuntimes.length} active runtime{differedRuntimes.length === 1 ? "" : "s"} pinned to an earlier threshold.
                </p>
              ) : (
                <p className="text-[11px] text-[var(--cx-text-muted)] m-0">
                  {runtimes.length ? "All active runtimes match current account risk settings." : "Changes apply to new runtimes only."}
                </p>
              )}
            </>
          ) : settingsError ? (
            <p className="text-[11.5px] text-[var(--cx-warn)] m-0">
              {toApiError(settingsError).message}
            </p>
          ) : (
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">Loading account risk settings…</p>
          )}
        </section>

        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2.5 content-start">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
              <Radio size={13} className="text-[var(--cx-accent)]" /> Connection Readiness
            </span>
            <button type="button" className="cx-btn-ghost py-0.5 px-2 text-[11px]" onClick={() => onNavigateTab("connectors")}>
              Manage →
            </button>
          </div>
          {connectionsLoading ? (
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">Loading account connections…</p>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-[var(--cx-text-muted)]">Configured Connections</span>
                <strong className="text-[15px] font-mono text-[var(--cx-text)]">{activeConnections.length}</strong>
              </div>
              <div className="text-[11px] font-mono text-[var(--cx-text-muted)] flex flex-wrap gap-2">
                <span>Data: {dataConnections.length}</span>
                <span>· Execution: {execConnections.length}</span>
                {activeConnections.length > 0 && (
                  <span>· {activeConnections.map((c) => prettyProvider(c.connectorType)).join(", ")}</span>
                )}
              </div>
              <p className="text-[11px] text-[var(--cx-text-muted)] m-0">
                {activeConnections.length
                  ? "Credentials encrypted server-side. Provider live health is unverified."
                  : "No active provider connections assigned to this account."}
              </p>
            </>
          )}
        </section>
      </div>

      {/* Authoritative accounting snapshot */}
      {accountingLoading && (
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2.5">
          <div className="h-4 w-44 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-4 w-72 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      )}

      {err && (
        err.code === "ACCOUNTING_BOOK_NOT_FOUND" ? (
          <div className="rounded-lg border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-8 text-center grid gap-2">
            <ShieldCheck size={22} className="mx-auto text-[var(--cx-accent)]" />
            <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">No accounting book initialized</h3>
            <p className="text-[12px] text-[var(--cx-text-muted)] max-w-lg mx-auto m-0">
              This account does not have an initialized accounting book yet.
            </p>
          </div>
        ) : (
          <div className="rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] p-4 flex flex-wrap items-center justify-between gap-3" role="alert">
            <div className="flex items-start gap-2.5 text-[var(--cx-bad)]">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <div>
                <strong className="block text-[12.5px]">Could not load accounting snapshot</strong>
                <p className="text-[12px] m-0 mt-0.5">{err.message}</p>
              </div>
            </div>
            <button type="button" className="cx-btn-secondary py-1 px-3 text-[11.5px]" onClick={onRetryAccounting}>
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )
      )}

      {accounting && (
        <>
          <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] text-[11.5px]">
            <span className="font-semibold text-[var(--cx-text)]">Authoritative Accounting Snapshot</span>
            {accounting.mode && <span className="cx-status-badge text-[10px]">{accounting.mode}</span>}
            {accounting.currency && <span className="cx-status-badge text-[10px] font-mono">{accounting.currency}</span>}
            <span className="cx-status-badge text-[10px]" data-tone={valuationTone(accounting.valuationStatus)}>
              Valuation: {accounting.valuationStatus || "UNAVAILABLE"}
            </span>
            <span className="flex-1" />
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[var(--cx-text-muted)]">
              {accounting.bookId && <span>Book {accounting.bookId.slice(0, 10)}</span>}
              {accounting.projectionVersion != null && <span>v{accounting.projectionVersion}</span>}
              {accounting.journalCount != null && <span>{accounting.journalCount} journals</span>}
              {accounting.lineCount != null && <span>{accounting.lineCount} lines</span>}
            </div>
            <button type="button" className="cx-btn-ghost py-0.5 px-2 text-[11px]" onClick={() => onNavigateTab("funds")}>
              Funds ledger →
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 border border-[var(--cx-border)] rounded-lg bg-[var(--cx-bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--cx-border)]">
            {[
              {
                label: "Balance",
                hint: "Net book cash across CASH ledgers in functional currency — not withdrawable cash.",
                val: formatDecimalDisplay(accounting.balance, accounting.currency),
              },
              {
                label: "Equity",
                hint: "Marked net liquidation value: net cash total plus marked inventory value in functional currency.",
                val: formatDecimalDisplay(accounting.equity, accounting.currency),
              },
              {
                label: "Total Unrealized",
                hint: "Server-computed unrealized P&L. Remains Unavailable when open-lot cost basis is unavailable.",
                val: formatDecimalDisplay(accounting.totalUnrealized, accounting.currency),
              },
              {
                label: "Used Margin",
                hint: "Server-derived margin from marked inventory value divided by account leverage.",
                val: formatDecimalDisplay(accounting.usedMargin, accounting.currency),
              },
              {
                label: "Available Margin",
                hint: "Server-derived free margin: Equity minus Used Margin.",
                val: formatDecimalDisplay(accounting.availableMargin, accounting.currency),
              },
              {
                label: "Margin Level",
                hint: "Server-derived ratio: Equity divided by Used Margin × 100.",
                val: formatDecimalDisplay(accounting.marginLevel),
              },
              {
                label: "Open Positions",
                hint: "Active open positions projected by CoreX Accounting.",
                val: accounting.openCount == null
                  ? { text: "Unavailable", unavailable: true }
                  : { text: String(accounting.openCount), unavailable: false },
              },
            ].map(({ label, hint, val }) => (
              <div key={label} className="p-3.5 grid gap-1" title={hint}>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--cx-text-muted)]">
                  <span>{label}</span>
                  <Info size={11} className="shrink-0 opacity-75" aria-label={hint} />
                </span>
                <strong className={`text-[13.5px] font-mono truncate ${val.unavailable ? "text-[var(--cx-warn)] font-medium" : "text-[var(--cx-text)]"}`} title={val.text}>
                  {val.text}
                </strong>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-[var(--cx-text-muted)] m-0 px-1">
            Balance shows net book cash across CASH ledgers (not withdrawable cash). Equity reflects marked net liquidation value; Used &amp; Available Margin are server-derived.
          </p>

          {cashEntries.length > 0 && (
            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-3.5 flex flex-wrap items-center gap-2.5">
              <span className="text-[11.5px] font-semibold text-[var(--cx-text-secondary)] mr-1">Cash by Currency:</span>
              {cashEntries.map(([currencyCode, amount]) => {
                const display = formatDecimalDisplay(amount);
                return (
                  <div key={currencyCode} className="px-2.5 py-1 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] font-mono text-[11.5px]">
                    <span className="text-[var(--cx-text-muted)] mr-1.5">{currencyCode}</span>
                    <strong className={display.unavailable ? "text-[var(--cx-warn)]" : "text-[var(--cx-text)]"}>{display.text}</strong>
                  </div>
                );
              })}
            </section>
          )}

          <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
              <h3 className="text-[13px] font-semibold text-[var(--cx-text)] m-0">Open Positions</h3>
              <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">{positions.length} returned</span>
            </div>
            {positions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-left text-[11px] text-[var(--cx-text-muted)]">
                      <th className="py-2 px-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium">Instrument</th>
                      <th className="py-2 px-3 font-medium">Side</th>
                      <th className="py-2 px-3 font-medium text-right">Qty</th>
                      <th className="py-2 px-3 font-medium text-right">Signed Qty</th>
                      <th className="py-2 px-3 font-medium text-right">Entry Price</th>
                      <th className="py-2 px-3 font-medium text-right">Mark Price</th>
                      <th className="py-2 px-3 font-medium text-right">Market Value</th>
                      <th className="py-2 px-3 font-medium text-right">Functional Value</th>
                      <th className="py-2 px-3 font-medium text-right">Unrealized P&amp;L</th>
                      <th className="py-2 px-3 font-medium">Valuation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--cx-border)]">
                    {positions.map(({ symbolKey, item }) => {
                      const qty = formatDecimalDisplay(item.quantity);
                      const signedQty = formatDecimalDisplay(item.signedQuantity);
                      const entry = formatDecimalDisplay(item.entryPrice);
                      const mark = formatDecimalDisplay(item.markPrice, item.markCurrency);
                      const marketVal = formatDecimalDisplay(item.marketValue, item.markCurrency);
                      const funcVal = formatDecimalDisplay(item.functionalMarketValue, accounting.currency);
                      const pnl = formatDecimalDisplay(item.unrealizedPnl, accounting.currency);
                      return (
                        <tr key={item.instrumentId || symbolKey} className="hover:bg-[var(--cx-bg-hover)]">
                          <td className="py-2 px-3 font-mono font-semibold text-[var(--cx-text)]">{symbolKey}</td>
                          <td className="py-2 px-3 font-mono text-[var(--cx-text-muted)]">{item.instrumentId || "—"}</td>
                          <td className="py-2 px-3 font-mono">{item.side ? item.side.toUpperCase() : "Unavailable"}</td>
                          <td className={`py-2 px-3 font-mono text-right ${qty.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{qty.text}</td>
                          <td className={`py-2 px-3 font-mono text-right ${signedQty.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{signedQty.text}</td>
                          <td className={`py-2 px-3 font-mono text-right ${entry.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{entry.text}</td>
                          <td className={`py-2 px-3 font-mono text-right ${mark.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{mark.text}</td>
                          <td className={`py-2 px-3 font-mono text-right ${marketVal.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{marketVal.text}</td>
                          <td className={`py-2 px-3 font-mono text-right ${funcVal.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{funcVal.text}</td>
                          <td className={`py-2 px-3 font-mono text-right font-semibold ${pnl.unavailable ? "text-[var(--cx-warn)]" : ""}`}>{pnl.text}</td>
                          <td className="py-2 px-3">
                            <span className="cx-status-badge text-[10px]" data-tone={valuationTone(item.valuationStatus)}>
                              {item.valuationStatus || "UNAVAILABLE"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[12px] text-[var(--cx-text-muted)] p-4 m-0">No open positions in this accounting snapshot.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
