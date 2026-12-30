import { Archive, CirclePlus, RefreshCw, ShieldCheck, Star, Wallet } from "lucide-react";
import type { TradingAccount } from "../../../core/contracts/accounts";

interface AccountConfigSectionProps {
  selectedAccount: TradingAccount;
  activeAccounts: TradingAccount[];
  archivedAccounts: TradingAccount[];
  onSelectAccount: (accountId: string) => void;
  onRefresh: () => void;
  onOpenCreate: () => void;
  onSetDefault: (accountId: string) => void;
  onRequestArchive: (account: TradingAccount) => void;
  onRestore: (accountId: string) => void;
  setDefaultBusy: boolean;
  restoreBusy: boolean;
}

export function AccountConfigSection({
  selectedAccount,
  activeAccounts,
  archivedAccounts,
  onSelectAccount,
  onRefresh,
  onOpenCreate,
  onSetDefault,
  onRequestArchive,
  onRestore,
  setDefaultBusy,
  restoreBusy,
}: AccountConfigSectionProps) {
  return (
    <div className="grid gap-4">
      {/* Selected account supported read-only identity & configuration */}
      <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--cx-border)]">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Selected Account Identity &amp; Properties</h3>
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
              Account type, broker ownership, and creation-time identifiers are immutable.
            </p>
          </div>
          <span className="cx-status-badge text-[10px]">
            <ShieldCheck size={11} /> Creation-owned fields read-only
          </span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 m-0 text-[12px]">
          <div className="p-2.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
            <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Account ID</dt>
            <dd className="m-0 mt-1 font-mono text-[var(--cx-text)] truncate" title={selectedAccount.accountId}>{selectedAccount.accountId}</dd>
          </div>
          <div className="p-2.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
            <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Label</dt>
            <dd className="m-0 mt-1 font-medium text-[var(--cx-text)] truncate">{selectedAccount.label || "Unlabeled"}</dd>
          </div>
          <div className="p-2.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
            <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Account Type</dt>
            <dd className="m-0 mt-1 font-mono text-[var(--cx-text)]">{selectedAccount.type.toUpperCase()} (read-only)</dd>
          </div>
          <div className="p-2.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
            <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Status</dt>
            <dd className="m-0 mt-1 font-mono text-[var(--cx-text)]">{(selectedAccount.status || "active").toUpperCase()}</dd>
          </div>
          <div className="p-2.5 rounded border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
            <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)]">Default Account</dt>
            <dd className="m-0 mt-1 font-mono text-[var(--cx-text)]">{selectedAccount.isDefault ? "Yes" : "No"}</dd>
          </div>
        </dl>

        <div className="grid sm:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--cx-border)] text-[11.5px]">
          <div className="p-2.5 rounded border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
            <strong className="block text-[var(--cx-text-secondary)]">Account Rename — Unavailable</strong>
            <p className="m-0 mt-0.5 text-[var(--cx-text-muted)]">
              The backend does not currently expose a validated account-label update endpoint.
            </p>
          </div>
          <div className="p-2.5 rounded border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
            <strong className="block text-[var(--cx-text-secondary)]">Account Balance Reset — Unavailable</strong>
            <p className="m-0 mt-0.5 text-[var(--cx-text-muted)]">
              {selectedAccount.type === "live"
                ? "LIVE broker accounts cannot be reset by CoreX."
                : "No Accounting-owned journaled PAPER reset endpoint is exposed. Use PAPER deposits or withdrawals in Funds instead."}
            </p>
          </div>
        </div>
      </section>

      {/* Account directory & lifecycle actions */}
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Trading Account Directory</h3>
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
              Select an active account, change your default account, or archive unused accounts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="cx-btn-ghost" onClick={onRefresh}>
              <RefreshCw size={13} /> Refresh
            </button>
            <button type="button" className="cx-btn-primary" onClick={onOpenCreate}>
              <CirclePlus size={14} /> Create account
            </button>
          </div>
        </div>

        <div className="border border-[var(--cx-border)] rounded-lg bg-[var(--cx-bg-surface)] divide-y divide-[var(--cx-border)]">
          {activeAccounts.map((account) => {
            const selected = account.accountId === selectedAccount.accountId;
            return (
              <div
                key={account.accountId}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${selected ? "bg-[var(--cx-bg-active)]" : "hover:bg-[var(--cx-bg-hover)]"}`}
              >
                <button
                  type="button"
                  onClick={() => onSelectAccount(account.accountId)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
                >
                  <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)] shrink-0">
                    <Wallet size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block text-[13px] font-semibold text-[var(--cx-text)] truncate">
                      {account.label || `${account.type.toUpperCase()} account`}
                    </strong>
                    <small className="block text-[11px] font-mono text-[var(--cx-text-muted)] truncate">{account.accountId}</small>
                  </span>
                  <span className="cx-status-badge" data-tone={account.type === "live" ? "warn" : "good"}>
                    {account.type.toUpperCase()}
                  </span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  {account.isDefault ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--cx-warn)]">
                      <Star size={12} fill="currentColor" /> Default
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="cx-btn-ghost py-1 px-2 text-[11px]"
                      onClick={() => onSetDefault(account.accountId)}
                      disabled={setDefaultBusy}
                    >
                      Make default
                    </button>
                  )}
                  <button
                    type="button"
                    className="cx-icon-btn text-[var(--cx-bad)]"
                    aria-label={`Archive ${account.label || account.type} account`}
                    title="Archive account"
                    onClick={() => onRequestArchive(account)}
                  >
                    <Archive size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {archivedAccounts.length > 0 && (
          <details className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-3.5 text-[12px] text-[var(--cx-text-muted)]">
            <summary className="cursor-pointer font-medium text-[var(--cx-text)]">
              Archived accounts ({archivedAccounts.length})
            </summary>
            <div className="mt-3 grid gap-2">
              {archivedAccounts.map((account) => (
                <div key={account.accountId} className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--cx-border)]">
                  <button
                    type="button"
                    className="font-mono text-[11.5px] text-left text-[var(--cx-text-secondary)] hover:text-[var(--cx-text)] bg-transparent border-0 p-0"
                    onClick={() => onSelectAccount(account.accountId)}
                  >
                    {account.label || account.type.toUpperCase()} · {account.accountId} (Inspect read-only)
                  </button>
                  <button
                    type="button"
                    className="cx-btn-ghost py-1 px-2 text-[11px]"
                    onClick={() => onRestore(account.accountId)}
                    disabled={restoreBusy}
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
      </section>
    </div>
  );
}
