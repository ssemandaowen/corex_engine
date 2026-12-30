import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CirclePlus,
  LayoutDashboard,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import { integrationsApi } from "../../../core/api/integrations";
import type { AccountConnection, TradingAccount } from "../../../core/contracts/accounts";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { ConfirmDialog } from "../../../core/ui/dialogs";
import { prettyProvider } from "../lib/format";
import { AccountOverviewSection } from "../components/AccountOverviewSection";
import { AccountFundsSection } from "../components/AccountFundsSection";
import { AccountRiskSection } from "../components/AccountRiskSection";
import { AccountConfigSection } from "../components/AccountConfigSection";
import { AccountConnectionsSection } from "../components/AccountConnectionsSection";
import { AccountDiagnosticsSection } from "../components/AccountDiagnosticsSection";

type AccountWorkspaceTab = "overview" | "funds" | "risk" | "config" | "connectors" | "diagnostics";

export default function AccountsPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);

  const [activeTab, setActiveTab] = useState<AccountWorkspaceTab>("overview");
  const [newType, setNewType] = useState<"paper" | "live">("paper");
  const [newLabel, setNewLabel] = useState("");
  const [formError, setFormError] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [dependentRuntimeConflict, setDependentRuntimeConflict] = useState<{
    connectionLabel: string;
    runtimeIds: string[];
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: "archive-account"; accountId: string; label: string }
    | { type: "delete-connection"; accountId: string; connectionId: string; label: string }
    | null
  >(null);

  const [operationMessageId, setOperationMessageId] = useState("");
  const [operationQueryId, setOperationQueryId] = useState("");

  const accounts = useQuery({
    queryKey: ["accounts", userId],
    queryFn: ({ signal }) => accountsApi.list(signal),
  });
  const catalog = useQuery({
    queryKey: ["connector-catalog"],
    queryFn: ({ signal }) => accountsApi.connectorCatalog(signal),
  });

  const allAccounts = accounts.data || [];
  const activeAccounts = allAccounts.filter((account) => account.status !== "archived");
  const archivedAccounts = allAccounts.filter((account) => account.status === "archived");
  const selectedAccount: TradingAccount | undefined =
    allAccounts.find((account) => account.accountId === selectedAccountId)
    || activeAccounts.find((account) => account.isDefault)
    || activeAccounts[0]
    || allAccounts[0];

  const resolvedAccountId = selectedAccount?.accountId ?? null;
  const activeAccountRef = useRef<string | null>(resolvedAccountId);
  activeAccountRef.current = resolvedAccountId;

  const connectionsQuery = useQuery({
    queryKey: ["account-connections", resolvedAccountId, userId],
    queryFn: ({ signal }) => accountsApi.connections(resolvedAccountId!, signal),
    enabled: Boolean(resolvedAccountId),
    retry: false,
  });

  const accountingQuery = useQuery({
    queryKey: ["accounts", "accounting", resolvedAccountId, userId],
    queryFn: ({ signal }) => accountsApi.accounting(resolvedAccountId!, signal),
    enabled: Boolean(resolvedAccountId) && (activeTab === "overview" || activeTab === "funds"),
    retry: false,
  });

  const settingsQuery = useQuery({
    queryKey: ["accounts", "settings", resolvedAccountId, userId],
    queryFn: ({ signal }) => accountsApi.getSettings(resolvedAccountId!, signal),
    enabled: Boolean(resolvedAccountId) && (activeTab === "overview" || activeTab === "risk"),
    retry: false,
  });

  const diagnosticsQuery = useQuery({
    queryKey: ["accounts", "diagnostics", resolvedAccountId, userId],
    queryFn: ({ signal }) => accountsApi.diagnostics(resolvedAccountId!, signal),
    enabled: Boolean(resolvedAccountId) && (activeTab === "overview" || activeTab === "risk" || activeTab === "diagnostics"),
    retry: false,
  });

  const integrationsQuery = useQuery({
    queryKey: ["integrations", userId],
    queryFn: integrationsApi.listIntegrations,
    enabled: activeTab === "connectors",
    retry: false,
  });

  const capabilitiesQuery = useQuery({
    queryKey: ["capabilities", userId],
    queryFn: integrationsApi.listCapabilities,
    enabled: activeTab === "connectors",
    retry: false,
  });

  const operationQuery = useQuery({
    queryKey: ["operations", operationQueryId, resolvedAccountId, userId],
    queryFn: () => integrationsApi.operationStatus(operationQueryId, resolvedAccountId!),
    enabled: Boolean(operationQueryId && resolvedAccountId && activeTab === "connectors"),
    retry: false,
  });

  // Synchronize store selection & clear transient account-specific UI state on account/user change
  useEffect(() => {
    setConfirmAction(null);
    setActionError("");
    setNotice("");
    setDependentRuntimeConflict(null);
    setOperationMessageId("");
    setOperationQueryId("");
    if (selectedAccount && selectedAccount.accountId !== selectedAccountId) {
      selectAccount(selectedAccount.accountId);
    }
    if (!selectedAccount && selectedAccountId) {
      selectAccount(null);
    }
  }, [selectedAccount?.accountId, selectedAccountId, selectAccount, userId]);

  const invalidateAccounts = async (targetAccountId?: string | null) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["accounts", userId] }),
      ...(targetAccountId
        ? [
            queryClient.invalidateQueries({ queryKey: ["account-connections", targetAccountId, userId] }),
            queryClient.invalidateQueries({ queryKey: ["accounts", "accounting", targetAccountId, userId] }),
            queryClient.invalidateQueries({ queryKey: ["accounts", "settings", targetAccountId, userId] }),
            queryClient.invalidateQueries({ queryKey: ["accounts", "diagnostics", targetAccountId, userId] }),
          ]
        : [
            queryClient.invalidateQueries({ queryKey: ["account-connections"] }),
            queryClient.invalidateQueries({ queryKey: ["accounts"] }),
          ]),
    ]);
  };

  const createAccount = useMutation({
    mutationFn: () => accountsApi.create(newType, newLabel.trim()),
    onSuccess: async (account) => {
      setNewLabel("");
      setFormError("");
      setShowCreateModal(false);
      selectAccount(account.accountId);
      setNotice(`${account.label || account.type.toUpperCase() + " account"} created.`);
      await invalidateAccounts(account.accountId);
    },
    onError: (reason) => setFormError(toApiError(reason).message),
  });

  const setDefault = useMutation({
    mutationFn: accountsApi.setDefault,
    onSuccess: async (account) => {
      selectAccount(account.accountId);
      if (activeAccountRef.current === account.accountId) {
        setNotice("Default account updated.");
      }
      await invalidateAccounts(account.accountId);
    },
    onError: (reason) => setActionError(toApiError(reason).message),
  });

  const archiveAccount = useMutation({
    mutationFn: accountsApi.archive,
    onSuccess: async (_account, accountId) => {
      setConfirmAction(null);
      setActionError("");
      if (selectedAccountId === accountId) selectAccount(null);
      setNotice("Account archived. Historical records remain readable.");
      await invalidateAccounts(accountId);
    },
    onError: (reason) => {
      setConfirmAction(null);
      setActionError(toApiError(reason).message);
    },
  });

  const restoreAccount = useMutation({
    mutationFn: accountsApi.restore,
    onSuccess: async (account) => {
      setActionError("");
      selectAccount(account.accountId);
      setNotice("Account restored and active.");
      await invalidateAccounts(account.accountId);
    },
    onError: (reason) => setActionError(toApiError(reason).message),
  });

  const deleteConnection = useMutation({
    mutationFn: async ({ accountId, connectionId, label }: { accountId: string; connectionId: string; label: string }) => {
      await accountsApi.deleteConnection(accountId, connectionId);
      return { accountId, connectionId, label };
    },
    onSuccess: async ({ accountId, label }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account-connections", accountId, userId] }),
        queryClient.invalidateQueries({ queryKey: ["accounts", "diagnostics", accountId, userId] }),
      ]);
      if (activeAccountRef.current !== accountId) return;
      setConfirmAction(null);
      setActionError("");
      setDependentRuntimeConflict(null);
      setNotice(`Permanently deleted ${label} connection and its encrypted settings history.`);
    },
    onError: (reason, variables) => {
      if (activeAccountRef.current !== variables.accountId) return;
      setConfirmAction(null);
      const apiErr = toApiError(reason);
      if (apiErr.code === "CONNECTION_HAS_DEPENDENT_RUNTIMES") {
        setActionError("");
        setDependentRuntimeConflict({
          connectionLabel: variables.label,
          runtimeIds: apiErr.runtimeIds || [],
        });
        return;
      }
      setActionError(apiErr.message);
    },
  });

  const tabs: Array<{ id: AccountWorkspaceTab; label: string; icon: typeof Wallet; count?: number }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "funds", label: "Funds", icon: Wallet },
    { id: "risk", label: "Risk Controls", icon: ShieldAlert },
    { id: "config", label: "Account Configuration", icon: SlidersHorizontal, count: accounts.isSuccess ? allAccounts.length : undefined },
    { id: "connectors", label: "Connections", icon: Radio, count: connectionsQuery.isSuccess ? connectionsQuery.data.length : undefined },
    { id: "diagnostics", label: "Diagnostics", icon: Activity },
  ];

  return (
    <div className="cx-page-scroll">
      <div className="max-w-[1440px] mx-auto px-6 py-5 grid gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--cx-text)] m-0">Account Management</h1>
            <p className="text-[12px] text-[var(--cx-text-muted)] mt-0.5 mb-0">
              Account-scoped accounting, PAPER ledger funds, risk controls, provider connections, and diagnostics.
            </p>
          </div>
          <span className="cx-status-badge"><ShieldCheck size={13} /> Authoritative account scope</span>
        </header>

        {/* Persistent Selected Account Context Bar */}
        {accounts.isSuccess && allAccounts.length > 0 && selectedAccount && (
          <section
            aria-label="Selected trading account context"
            className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <label className="flex items-center gap-2 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                <span>Account:</span>
                <select
                  aria-label="Select trading account"
                  className="cx-select w-auto min-w-[220px] py-1 text-[12px]"
                  value={selectedAccount.accountId}
                  onChange={(event) => selectAccount(event.target.value || null)}
                >
                  {activeAccounts.map((account) => (
                    <option key={account.accountId} value={account.accountId}>
                      {account.label || `${account.type.toUpperCase()} account`} · {account.type.toUpperCase()}
                    </option>
                  ))}
                  {archivedAccounts.length > 0 && (
                    <optgroup label="Archived (read-only)">
                      {archivedAccounts.map((account) => (
                        <option key={account.accountId} value={account.accountId}>
                          {account.label || `${account.type.toUpperCase()} account`} · ARCHIVED
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>

              <span className="text-[11px] font-mono text-[var(--cx-text-muted)] truncate" title={selectedAccount.accountId}>
                {selectedAccount.accountId}
              </span>
              <span className="cx-status-badge text-[10px]" data-tone={selectedAccount.type === "live" ? "warn" : "good"}>
                {selectedAccount.type.toUpperCase()}
              </span>
              <span className="cx-status-badge text-[10px]" data-tone={selectedAccount.status === "archived" ? "neutral" : "good"}>
                {(selectedAccount.status || "active").toUpperCase()}
              </span>
              {selectedAccount.isDefault && (
                <span className="cx-status-badge text-[10px]" data-tone="warn">DEFAULT</span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                className="cx-btn-secondary py-1 px-2.5 text-[11.5px]"
                onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}
              >
                <CirclePlus size={13} /> New account
              </button>
            </div>
          </section>
        )}

        {actionError && (
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <span className="text-[12px]">{actionError}</span>
            <button type="button" className="cx-btn-ghost py-1 px-2 text-[11px]" onClick={() => setActionError("")}>Dismiss</button>
          </div>
        )}

        {notice && (
          <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--cx-good)]/40 bg-[var(--cx-good-soft)] text-[var(--cx-good)]" role="status">
            <span className="text-[12px] text-[var(--cx-text)]">{notice}</span>
            <button type="button" className="cx-icon-btn" aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={14} /></button>
          </div>
        )}

        <nav className="flex items-center gap-1 border-b border-[var(--cx-border)] overflow-x-auto" aria-label="Trading account navigation">
          {tabs.map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-[12.5px] font-medium border-b-2 whitespace-nowrap transition-colors ${
                activeTab === id
                  ? "border-[var(--cx-accent)] text-[var(--cx-text)]"
                  : "border-transparent text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
              }`}
            >
              <Icon size={14} />
              {label}
              {count !== undefined && (
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--cx-bg-elevated)] text-[var(--cx-text-muted)]">{count}</span>
              )}
            </button>
          ))}
        </nav>

        {accounts.isLoading && (
          <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-6 grid gap-3">
            <div className="h-4 w-36 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-4 w-80 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          </div>
        )}

        {accounts.isError && (
          <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-10 text-center">
            <AlertTriangle size={24} className="mx-auto text-[var(--cx-warn)] mb-3" />
            <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Could not load accounts</h2>
            <p className="text-[12px] text-[var(--cx-text-muted)] mt-1.5 mb-4">{toApiError(accounts.error).message}</p>
            <button type="button" className="cx-btn-primary" onClick={() => void accounts.refetch()}><RefreshCw size={14} /> Try again</button>
          </div>
        )}

        {accounts.isSuccess && !selectedAccount && (
          <div className="rounded-lg border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-12 text-center">
            <Wallet size={28} className="mx-auto text-[var(--cx-accent)] mb-3" />
            <h2 className="text-[17px] font-semibold text-[var(--cx-text)] m-0">No trading accounts yet</h2>
            <p className="text-[12px] text-[var(--cx-text-muted)] max-w-md mx-auto mt-2 mb-5">
              Create your first PAPER account to inspect CoreX accounting, set risk limits, and configure provider connections.
            </p>
            <button type="button" className="cx-btn-primary" onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}>
              <CirclePlus size={14} /> Create first account
            </button>
          </div>
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "overview" && (
          <AccountOverviewSection
            account={selectedAccount}
            accounting={accountingQuery.data}
            accountingLoading={accountingQuery.isLoading}
            accountingError={accountingQuery.isError ? accountingQuery.error : null}
            onRetryAccounting={() => void accountingQuery.refetch()}
            settings={settingsQuery.data}
            settingsError={settingsQuery.isError ? settingsQuery.error : null}
            diagnostics={diagnosticsQuery.data}
            connections={connectionsQuery.data || []}
            connectionsLoading={connectionsQuery.isLoading}
            onNavigateTab={setActiveTab}
          />
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "funds" && (
          <AccountFundsSection
            account={selectedAccount}
            userId={userId}
            accounting={accountingQuery.data}
            accountingLoading={accountingQuery.isLoading}
            accountingError={accountingQuery.isError ? accountingQuery.error : null}
            onRetryAccounting={() => void accountingQuery.refetch()}
          />
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "risk" && (
          <AccountRiskSection
            account={selectedAccount}
            userId={userId}
            settings={settingsQuery.data}
            settingsLoading={settingsQuery.isLoading}
            settingsError={settingsQuery.isError ? settingsQuery.error : null}
            onRefreshSettings={() => settingsQuery.refetch()}
            diagnostics={diagnosticsQuery.data}
          />
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "config" && (
          <AccountConfigSection
            selectedAccount={selectedAccount}
            activeAccounts={activeAccounts}
            archivedAccounts={archivedAccounts}
            onSelectAccount={(accountId) => selectAccount(accountId)}
            onRefresh={() => void Promise.all([accounts.refetch(), catalog.refetch(), connectionsQuery.refetch()])}
            onOpenCreate={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}
            onSetDefault={(accountId) => setDefault.mutate(accountId)}
            onRequestArchive={(account) =>
              setConfirmAction({
                type: "archive-account",
                accountId: account.accountId,
                label: account.label || `${account.type.toUpperCase()} account`,
              })
            }
            onRestore={(accountId) => restoreAccount.mutate(accountId)}
            setDefaultBusy={setDefault.isPending}
            restoreBusy={restoreAccount.isPending}
          />
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "connectors" && (
          <AccountConnectionsSection
            account={selectedAccount}
            catalog={catalog.data}
            connections={connectionsQuery.data || []}
            connectionsLoading={connectionsQuery.isLoading}
            connectionsError={connectionsQuery.isError ? connectionsQuery.error : null}
            onRetryConnections={() => void connectionsQuery.refetch()}
            onConnectionSaved={(wasEdit) => {
              setNotice(wasEdit ? "Connector settings updated." : "Provider connection created.");
              void Promise.all([
                queryClient.invalidateQueries({ queryKey: ["account-connections", selectedAccount.accountId, userId] }),
                queryClient.invalidateQueries({ queryKey: ["accounts", "diagnostics", selectedAccount.accountId, userId] }),
              ]);
            }}
            onRequestDeleteConnection={(connection: AccountConnection) => {
              setDependentRuntimeConflict(null);
              setConfirmAction({
                type: "delete-connection",
                accountId: selectedAccount.accountId,
                connectionId: connection.connectionId,
                label: prettyProvider(connection.connectorType),
              });
            }}
            dependentRuntimeConflict={dependentRuntimeConflict}
            onClearConflict={() => setDependentRuntimeConflict(null)}
            integrations={integrationsQuery.data}
            integrationsLoading={integrationsQuery.isLoading}
            integrationsError={integrationsQuery.isError ? integrationsQuery.error : null}
            capabilities={capabilitiesQuery.data}
            capabilitiesLoading={capabilitiesQuery.isLoading}
            capabilitiesError={capabilitiesQuery.isError ? capabilitiesQuery.error : null}
            onRefreshDiscovery={() => void Promise.all([integrationsQuery.refetch(), capabilitiesQuery.refetch()])}
            operationMessageId={operationMessageId}
            onChangeOperationMessageId={setOperationMessageId}
            onLookupOperation={(messageId) => setOperationQueryId(messageId)}
            operationFetching={operationQuery.isFetching}
            operationError={operationQuery.isError ? operationQuery.error : null}
            operationData={operationQuery.data}
          />
        )}

        {accounts.isSuccess && selectedAccount && activeTab === "diagnostics" && (
          <AccountDiagnosticsSection
            diagnostics={diagnosticsQuery.data}
            loading={diagnosticsQuery.isLoading}
            error={diagnosticsQuery.isError ? diagnosticsQuery.error : null}
            onRefresh={() => void diagnosticsQuery.refetch()}
          />
        )}

        {confirmAction && (
          <ConfirmDialog
            title={confirmAction.type === "archive-account" ? "Archive account?" : "Permanently delete connection?"}
            message={confirmAction.type === "archive-account"
              ? `Archive "${confirmAction.label}"? Historical records remain readable and you can restore it later.`
              : `Permanently delete "${confirmAction.label}"? Credentials and all encrypted settings revisions for this connection will be permanently erased and cannot be recovered.`}
            confirmLabel={confirmAction.type === "archive-account" ? "Archive account" : "Delete permanently"}
            busy={archiveAccount.isPending || deleteConnection.isPending}
            onCancel={() => {
              if (!archiveAccount.isPending && !deleteConnection.isPending) setConfirmAction(null);
            }}
            onConfirm={() => {
              if (confirmAction.type === "archive-account") {
                archiveAccount.mutate(confirmAction.accountId);
              } else {
                deleteConnection.mutate({
                  accountId: confirmAction.accountId,
                  connectionId: confirmAction.connectionId,
                  label: confirmAction.label,
                });
              }
            }}
          />
        )}

        {showCreateModal && (
          <div
            className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
            role="presentation"
            onMouseDown={(event) => { if (event.target === event.currentTarget && !createAccount.isPending) setShowCreateModal(false); }}
          >
            <div className="w-full max-w-[440px] p-5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)]" role="dialog" aria-modal="true" aria-label="Create trading account">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">Create trading account</h2>
                  <p className="text-[12px] text-[var(--cx-text-muted)] m-0 mt-1">Owned by your signed-in user identity.</p>
                </div>
                <button type="button" className="cx-icon-btn" aria-label="Close" onClick={() => setShowCreateModal(false)} disabled={createAccount.isPending}><X size={15} /></button>
              </div>
              <form className="grid gap-3.5" onSubmit={(event) => { event.preventDefault(); setFormError(""); createAccount.mutate(); }}>
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Account type</span>
                  <select className="cx-select" value={newType} onChange={(event) => setNewType(event.target.value as "paper" | "live")}>
                    <option value="paper">PAPER · Simulated execution</option>
                    <option value="live">LIVE · Broker record (funding/trading disabled)</option>
                  </select>
                </label>
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Label (optional)</span>
                  <input className="cx-input" value={newLabel} onChange={(event) => setNewLabel(event.target.value)} maxLength={80} placeholder="e.g. Momentum Research" />
                </label>
                {formError && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{formError}</p>}
                <div className="flex justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
                  <button type="button" className="cx-btn-ghost" onClick={() => setShowCreateModal(false)} disabled={createAccount.isPending}>Cancel</button>
                  <button type="submit" className="cx-btn-primary" disabled={createAccount.isPending}>{createAccount.isPending ? "Creating…" : "Create account"}</button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
