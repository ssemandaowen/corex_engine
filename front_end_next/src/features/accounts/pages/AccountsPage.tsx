import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Archive, CirclePlus, KeyRound, Link2, Radio, RefreshCw, ShieldCheck, Star, Unplug, Wallet } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import type { AccountConnection, ConnectorCatalogItem, TradingAccount } from "../../../core/contracts/accounts";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";

function prettyProvider(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function AccountCard({
  account,
  selected,
  onSelect,
  onDefault,
  onArchive,
  busy,
}: {
  account: TradingAccount;
  selected: boolean;
  onSelect: () => void;
  onDefault: () => void;
  onArchive: () => void;
  busy: boolean;
}) {
  const archived = account.status === "archived";
  return (
    <article className={`account-card ${selected ? "selected" : ""} ${archived ? "archived" : ""}`}>
      <button className="account-card-select" onClick={onSelect} disabled={archived}>
        <span className={`account-type-icon ${account.type}`}><Wallet size={18} /></span>
        <span className="account-card-info">
          <strong>{account.label || `${account.type.toUpperCase()} account`}</strong>
          <small>{account.accountId}</small>
        </span>
        <span className={`status-tag ${archived ? "bad" : account.type === "live" ? "warn" : "good"}`}>
          {archived ? "ARCHIVED" : account.type.toUpperCase()}
        </span>
      </button>
      <div className="account-card-footer">
        {account.isDefault && !archived ? <span className="default-indicator"><Star size={12} fill="currentColor" /> Default</span> : <span />}
        <div className="account-card-actions">
          {!archived && !account.isDefault && (
            <button className="quiet-button" onClick={onDefault} disabled={busy}>Make default</button>
          )}
          {!archived && (
            <button className="icon-button danger-icon" aria-label={`Archive ${account.label || account.type} account`} title="Archive account" onClick={onArchive} disabled={busy}>
              <Archive size={14} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function ConnectionCard({
  connection,
  onRevoke,
  onEdit,
  busy,
}: {
  connection: AccountConnection;
  onRevoke: () => void;
  onEdit: () => void;
  busy: boolean;
}) {
  return (
    <article className="connection-card">
      <div className="connection-card-main">
        <div className="connection-provider-icon"><Radio size={17} /></div>
        <div className="connection-card-info">
          <strong>{prettyProvider(connection.connectorType)}</strong>
          <span>{connection.axis === "execution" ? "Execution provider" : connection.axis === "data" ? "Market-data provider" : "Other connector"} · Version {connection.settingsVersion} · {connection.connectionId.slice(0, 12)}</span>
        </div>
        <span className={`status-tag ${connection.status === "active" ? "good" : "neutral"}`}>{connection.status === "active" ? "CONFIGURED" : "REVOKED"}</span>
      </div>
      <div className="connection-card-details">
        <span><KeyRound size={12} /> {connection.hasSecrets ? "Credentials stored" : "No credentials stored"}</span>
        {Object.entries(connection.maskedKeys).map(([key, value]) => (
          <span key={key}>{key}: {value}</span>
        ))}
        {Object.entries(connection.config).map(([key, value]) => (
          <span key={key}>{key}: {String(value)}</span>
        ))}
      </div>
      <div className="connection-card-actions">
        <button className="quiet-button" onClick={onEdit} disabled={busy || connection.status !== "active"}>Edit settings</button>
        <button className="quiet-button" disabled={busy || connection.status === "revoked"} onClick={onRevoke}>
          <Unplug size={12} /> Revoke
        </button>
      </div>
    </article>
  );
}

function ConnectionForm({
  accountId,
  catalog,
  existing,
  onCreated,
  onCancel,
}: {
  accountId: string;
  catalog: ConnectorCatalogItem[];
  existing?: AccountConnection;
  onCreated: () => void;
  onCancel?: () => void;
}) {
  const [connectorType, setConnectorType] = useState(existing?.connectorType || catalog[0]?.connectorType || "");
  const [config, setConfig] = useState<Record<string, string | number | boolean>>(
    () => (existing?.config || {}) as Record<string, string | number | boolean>
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const selected = catalog.find((item) => item.connectorType === connectorType) || catalog[0];
  const create = useMutation({
    mutationFn: () => existing
      ? accountsApi.updateConnection(accountId, existing.connectionId, config, secrets)
      : accountsApi.createConnection(accountId, connectorType, config, secrets),
    onSuccess: () => {
      setConfig({});
      setSecrets({});
      setError("");
      onCreated();
    },
    onError: (reason) => setError(toApiError(reason).message),
  });

  useEffect(() => {
    if (!catalog.some((item) => item.connectorType === connectorType)) {
      setConnectorType(catalog[0]?.connectorType || "");
    }
  }, [catalog, connectorType]);

  const fields = Object.entries(selected?.schema.config || {});
  const secretFields = selected?.schema.secrets || [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const missingSecret = existing ? null : secretFields.find((field) => !secrets[field]?.trim());
    if (missingSecret) {
      setError(`Enter the ${missingSecret} credential to create this connection.`);
      return;
    }
    create.mutate();
  };

  return (
    <form className="connection-form" onSubmit={submit}>
      <div className="connection-form-heading">
        <div><strong>{existing ? "Edit provider connection" : "Add provider connection"}</strong><p className="muted">Credentials are encrypted by the server and never returned in full.</p></div>
        <span className="connection-form-icon"><Link2 size={17} /></span>
      </div>
      <label className="account-field">
        <span>Provider</span>
        <select value={connectorType} disabled={Boolean(existing)} onChange={(event) => { setConnectorType(event.target.value); setConfig({}); setSecrets({}); }}>
          {catalog.map((item) => <option key={item.connectorType} value={item.connectorType}>{prettyProvider(item.connectorType)} · {item.axis === "execution" ? "Execution" : item.axis === "data" ? "Market data" : "Other"}</option>)}
        </select>
      </label>
      {fields.map(([name, definition]) => (
        <label className="account-field" key={name}>
          <span>{prettyProvider(name)} {definition.required && <b>*</b>}</span>
          {definition.type === "boolean" ? (
            <input
              type="checkbox"
              checked={Boolean(config[name] ?? definition.default ?? false)}
              onChange={(event) => setConfig((current) => ({ ...current, [name]: event.target.checked }))}
            />
          ) : (
            <input
              type={definition.type === "number" ? "number" : "text"}
              required={Boolean(definition.required)}
              value={String(config[name] ?? definition.default ?? "")}
              placeholder={definition.default === undefined ? "" : String(definition.default)}
              onChange={(event) => setConfig((current) => ({
                ...current,
                [name]: definition.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value,
              }))}
            />
          )}
          {definition.description && <small>{definition.description}</small>}
        </label>
      ))}
      {secretFields.map((field) => (
        <label className="account-field" key={field}>
          <span>{prettyProvider(field)} credential {!existing && <b>*</b>}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={secrets[field] || ""}
            required={!existing}
            placeholder={existing ? "Leave blank to keep current credential" : ""}
            onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))}
          />
        </label>
      ))}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="connection-form-actions">
        {onCancel && <button className="quiet-button" type="button" onClick={onCancel} disabled={create.isPending}>Cancel</button>}
        <button className="primary-button" type="submit" disabled={create.isPending || !selected}>
          <CirclePlus size={14} /> {create.isPending ? "Saving connection…" : existing ? "Update connection" : "Save connection"}
        </button>
      </div>
    </form>
  );
}

export default function AccountsPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const [newType, setNewType] = useState<"paper" | "live">("paper");
  const [newLabel, setNewLabel] = useState("");
  const [formError, setFormError] = useState("");
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "accounts" | "connectors" | "funds">("overview");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showConnectorModal, setShowConnectorModal] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    | { type: "archive-account"; accountId: string; label: string }
    | { type: "revoke-connection"; accountId: string; connectionId: string; label: string }
    | null
  >(null);
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const catalog = useQuery({ queryKey: ["connector-catalog"], queryFn: accountsApi.connectorCatalog });
  const activeAccounts = (accounts.data || []).filter((account) => account.status !== "archived");
  const selectedAccount = activeAccounts.find((account) => account.accountId === selectedAccountId)
    || activeAccounts.find((account) => account.isDefault)
    || activeAccounts[0];
  const connections = useQuery({
    queryKey: ["account-connections", selectedAccount?.accountId, userId],
    queryFn: () => accountsApi.connections(selectedAccount!.accountId),
    enabled: Boolean(selectedAccount),
  });

  useEffect(() => {
    // A trading-account switch must never leave an old account's connector
    // form, credentials, confirmation target or error visible in the new context.
    setEditingConnectionId(null);
    setShowConnectorModal(false);
    setConfirmAction(null);
    setActionError("");
    setNotice("");
    if (selectedAccount && selectedAccount.accountId !== selectedAccountId) selectAccount(selectedAccount.accountId);
    if (!selectedAccount && selectedAccountId) selectAccount(null);
  }, [selectedAccount?.accountId, selectedAccountId, selectAccount]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["accounts"] }),
      queryClient.invalidateQueries({ queryKey: ["account-connections"] }),
    ]);
  };

  const create = useMutation({
    mutationFn: () => accountsApi.create(newType, newLabel.trim()),
    onSuccess: async (account) => {
      setNewLabel("");
      setFormError("");
      setShowCreateModal(false);
      setNotice(`${account.label || account.type.toUpperCase() + " account"} created successfully.`);
      selectAccount(account.accountId);
      setActiveTab("accounts");
      await invalidate();
    },
    onError: (reason) => setFormError(toApiError(reason).message),
  });
  const setDefault = useMutation({
    mutationFn: accountsApi.setDefault,
    onSuccess: async (account) => {
      selectAccount(account.accountId);
      setNotice("Default account updated.");
      await invalidate();
    },
  });
  const archive = useMutation({
    mutationFn: accountsApi.archive,
    onSuccess: async (_account, accountId) => {
      setConfirmAction(null);
      setActionError("");
      if (selectedAccountId === accountId) selectAccount(null);
      setNotice("Account archived. Historical records remain available.");
      await invalidate();
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });
  const restore = useMutation({
    mutationFn: accountsApi.restore,
    onSuccess: async (account) => {
      setActionError("");
      setNotice("Account restored and available for new runtime selection.");
      selectAccount(account.accountId);
      await invalidate();
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });
  const revoke = useMutation({
    mutationFn: ({ accountId, connectionId }: { accountId: string; connectionId: string }) =>
      accountsApi.revokeConnection(accountId, connectionId),
    onSuccess: () => {
      setConfirmAction(null);
      setActionError("");
      setNotice("Provider connection revoked.");
      return queryClient.invalidateQueries({ queryKey: ["account-connections", selectedAccount?.accountId] });
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });

  const paperCount = activeAccounts.filter((account) => account.type === "paper").length;
  const liveCount = activeAccounts.filter((account) => account.type === "live").length;
  const archivedAccounts = (accounts.data || []).filter((account) => account.status === "archived");

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CONFIGURATION / ACCOUNTS</p>
          <h1>Trading accounts</h1>
          <p className="muted">Separate PAPER and LIVE account identities, each with its own provider connections.</p>
        </div>
        <span className="live-update-hint"><ShieldCheck size={14} /> Account-scoped configuration</span>
      </div>

      {setDefault.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Default account was not changed</strong><p>{toApiError(setDefault.error).message}</p></div></div>}
      {archive.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Account was not archived</strong><p>{toApiError(archive.error).message}</p></div></div>}
      {restore.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Account was not restored</strong><p>{toApiError(restore.error).message}</p></div></div>}
      {revoke.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Provider connection was not revoked</strong><p>{toApiError(revoke.error).message}</p></div></div>}
      {actionError && <div className="notice-card error-notice" role="alert"><AlertTriangle size={18} /><div><strong>Action could not be completed</strong><p>{actionError}</p><button className="quiet-button" onClick={() => setActionError("")}>Dismiss</button></div></div>}
      {notice && <div className="account-toast" role="status"><ShieldCheck size={15} /><span>{notice}</span><button type="button" aria-label="Dismiss notification" onClick={() => setNotice("")}>×</button></div>}

      <nav className="account-primary-tabs" aria-label="Trading account navigation">
        <button className={activeTab === "overview" ? "active" : ""} onClick={() => setActiveTab("overview")}><Wallet size={15} /> Overview</button>
        <button className={activeTab === "accounts" ? "active" : ""} onClick={() => setActiveTab("accounts")}><Archive size={15} /> Accounts <span>{accounts.isSuccess ? accounts.data.length : "—"}</span></button>
        <button className={activeTab === "connectors" ? "active" : ""} onClick={() => setActiveTab("connectors")}><Radio size={15} /> Data &amp; Connectors</button>
        <button className={activeTab === "funds" ? "active" : ""} onClick={() => setActiveTab("funds")}><ShieldCheck size={15} /> Funds &amp; Risk</button>
      </nav>

      {accounts.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /></div>}
      {accounts.isError && <div className="account-empty-state"><div className="empty-icon"><AlertTriangle size={26} /></div><h2>We couldn't load your accounts</h2><p>{toApiError(accounts.error).message}</p><button className="primary-button" onClick={() => void accounts.refetch()}><RefreshCw size={14} /> Try again</button></div>}

      {accounts.isSuccess && activeTab === "overview" && (
        <div className="account-page-content">
          {activeAccounts.length === 0 ? (
            <div className="account-empty-state">
              <div className="empty-icon"><Wallet size={30} /></div>
              <p className="eyebrow">GET STARTED</p>
              <h2>No trading accounts yet</h2>
              <p>Create your first PAPER account to test strategies safely. Once created, manage its identity, data providers and financial controls in the tabs above.</p>
              <button className="primary-button" onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}><CirclePlus size={15} /> Create your first account</button>
            </div>
          ) : (
            <>
              <div className="account-overview-header"><div><p className="eyebrow">ACCOUNT CENTRE</p><h2>Your trading accounts at a glance</h2><p className="muted">A single place to manage account identities, data connections and financial controls.</p></div><button className="primary-button" onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}><CirclePlus size={14} /> Create account</button></div>
              <div className="account-overview-stats">
                <div><span>Active accounts</span><strong>{activeAccounts.length}</strong></div>
                <div><span>PAPER accounts</span><strong>{paperCount}</strong></div>
                <div><span>LIVE accounts</span><strong>{liveCount}</strong></div>
                <div><span>Archived accounts</span><strong>{archivedAccounts.length}</strong></div>
                <div><span>Connections on selected account</span><strong>{connections.isSuccess ? connections.data.length : connections.isLoading ? "…" : "—"}</strong></div>
              </div>
              <div className="account-default-summary">
                <div><span className="eyebrow">DEFAULT ACCOUNT</span><strong>{(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).label || `${(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).type.toUpperCase()} account`}</strong><small>{(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).type.toUpperCase()} · {(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).accountId}</small></div>
                <button className="quiet-button" onClick={() => setActiveTab("accounts")}>Manage accounts <span aria-hidden="true">→</span></button>
              </div>
              <div className="account-overview-links"><button onClick={() => setActiveTab("connectors")}><Radio size={15} /><span><strong>Data &amp; Connectors</strong><small>Configure account-owned market data and broker connections</small></span><span>→</span></button><button onClick={() => setActiveTab("funds")}><ShieldCheck size={15} /><span><strong>Funds &amp; Risk</strong><small>View journal-backed funding, balances and risk controls</small></span><span>→</span></button></div>
            </>
          )}
        </div>
      )}

      {accounts.isSuccess && activeTab === "accounts" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Accounts</h2><p className="muted">Select an account to make it active for account-specific configuration.</p></div><div className="account-toolbar-actions"><button className="quiet-button" onClick={() => void Promise.all([accounts.refetch(), catalog.refetch(), selectedAccount ? connections.refetch() : Promise.resolve()])} disabled={accounts.isFetching || catalog.isFetching || connections.isFetching}><RefreshCw size={12} /> Refresh</button><button className="primary-button" onClick={() => { setFormError(""); setShowCreateModal(true); }}><CirclePlus size={14} /> Create account</button></div></div>
          {activeAccounts.length ? <div className="account-list">{activeAccounts.map((account) => <AccountCard key={account.accountId} account={account} selected={account.accountId === selectedAccount?.accountId} onSelect={() => selectAccount(account.accountId)} onDefault={() => setDefault.mutate(account.accountId)} onArchive={() => { setActionError(""); setConfirmAction({ type: "archive-account", accountId: account.accountId, label: account.label || account.type.toUpperCase() + " account" }); }} busy={setDefault.isPending || archive.isPending} />)}</div> : <div className="account-empty-state compact"><div className="empty-icon"><Wallet size={25} /></div><h2>No active accounts</h2><p>Create a PAPER account to start testing strategies.</p><button className="primary-button" onClick={() => setShowCreateModal(true)}><CirclePlus size={14} /> Create account</button></div>}
          {archivedAccounts.length > 0 && <details className="archived-account-list"><summary><Archive size={13} /> Archived accounts ({archivedAccounts.length})</summary><p className="muted">Archived accounts are retained records, not active trading accounts. They remain available here so historical orders, trades and reports keep their account references.</p>{archivedAccounts.map((account) => <div key={account.accountId}><span>{account.label || account.type.toUpperCase()} · {account.accountId}</span><span className="archived-account-actions"><span>Archived</span><button className="quiet-button" onClick={() => restore.mutate(account.accountId)} disabled={restore.isPending}>Restore</button></span></div>)}</details>}
          {selectedAccount && <div className="selected-account-summary"><div><span className="eyebrow">SELECTED ACCOUNT</span><h3>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</h3><small>{selectedAccount.accountId} · {selectedAccount.type.toUpperCase()} · {selectedAccount.status}</small></div><div className="selected-account-actions">{selectedAccount.isDefault ? <span className="default-indicator"><Star size={12} fill="currentColor" /> Default account</span> : <button className="quiet-button" onClick={() => setDefault.mutate(selectedAccount.accountId)} disabled={setDefault.isPending}>Make default</button>}<button className="quiet-button" onClick={() => setActiveTab("connectors")}>Manage data &amp; connectors →</button></div></div>}
        </div>
      )}

      {accounts.isSuccess && activeTab === "connectors" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Data &amp; Connectors</h2><p className="muted">Manage the data and execution providers assigned to each trading account.</p></div><label className="account-context-picker"><span>ACCOUNT</span><select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)}>{activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}</select></label></div>
          {!selectedAccount ? <div className="account-empty-state compact"><div className="empty-icon"><Radio size={25} /></div><h2>Create an account first</h2><p>Provider connections belong to a trading account. Create one before configuring connectors.</p><button className="primary-button" onClick={() => setActiveTab("accounts")}>Go to Accounts</button></div> : <>
            <div className="selected-account-context"><span>MANAGING CONNECTORS FOR</span><strong>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</strong><small>{selectedAccount.accountId}</small></div>
            <div className="account-section-heading compact-heading"><div><h3>Provider connections</h3><p className="muted">Each connection owns its credentials and versioned settings. Multiple instances of a provider are supported. Configured means saved securely; it is not a live connectivity check.</p></div><button className="primary-button" onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }} disabled={!catalog.data}><CirclePlus size={14} /> Add connector</button></div>
            {connections.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /></div>}
            {connections.isError && <div className="notice-card error-notice"><AlertTriangle size={17} /><div><strong>Could not load connections</strong><p>{toApiError(connections.error).message}</p><button className="quiet-button" onClick={() => void connections.refetch()}>Try again</button></div></div>}
            {connections.data?.length ? <div className="connections-grid">{connections.data.map((connection) => <ConnectionCard key={connection.connectionId} connection={connection} onEdit={() => { setEditingConnectionId(connection.connectionId); setShowConnectorModal(true); }} onRevoke={() => { setActionError(""); setConfirmAction({ type: "revoke-connection", accountId: selectedAccount.accountId, connectionId: connection.connectionId, label: prettyProvider(connection.connectorType) }); }} busy={revoke.isPending} />)}</div> : connections.isSuccess && <div className="account-empty-state compact"><div className="empty-icon"><Link2 size={23} /></div><h3>No connectors configured</h3><p>Connect a supported data or execution provider to this account. You can add more than one connection, including multiple instances of the same provider.</p><button className="primary-button" onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }} disabled={!catalog.data}><CirclePlus size={14} /> Add first connector</button></div>}
            {catalog.isError && <p className="form-error" role="alert">Provider catalogue unavailable: {toApiError(catalog.error).message}</p>}
          </>}
        </div>
      )}

      {accounts.isSuccess && activeTab === "funds" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Funds &amp; Risk</h2><p className="muted">Account-owned financial state and risk configuration.</p></div><label className="account-context-picker"><span>ACCOUNT</span><select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)}>{activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}</select></label></div>
          {!selectedAccount ? <div className="account-empty-state compact"><div className="empty-icon"><Wallet size={25} /></div><h2>No account selected</h2><p>Create or select an account before viewing its financial workspace.</p><button className="primary-button" onClick={() => setActiveTab("accounts")}>Go to Accounts</button></div> : <div className="account-ledger-placeholder"><div className="empty-icon"><ShieldCheck size={25} /></div><span className="eyebrow">ACCOUNTING JOURNAL</span><h3>Ledger-backed funds &amp; risk controls</h3><p>Funding, withdrawals, balances, equity, realized and unrealized P&amp;L, and account-level risk limits must be powered by the accounting journal. The current account API does not expose these ledger-backed operations yet, so no editable balance or simulated figures are shown here.</p><div><strong>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</strong><small>{selectedAccount.accountId}</small></div></div>}
        </div>
      )}

      {confirmAction && <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !archive.isPending && !revoke.isPending) setConfirmAction(null); }}><div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="account-confirm-title" aria-describedby="account-confirm-description">
        <div className="confirm-dialog-icon"><AlertTriangle size={23} /></div>
        <h2 id="account-confirm-title">{confirmAction.type === "archive-account" ? "Archive this account?" : "Revoke this connection?"}</h2>
        <p id="account-confirm-description">{confirmAction.type === "archive-account"
          ? `“${confirmAction.label}” will be removed from active account selection. Its historical records and provider connection records will be retained. You can restore the account later. Any active runtime will prevent archiving.`
          : `“${confirmAction.label}” will no longer be available for new runtime assignments. Its saved history remains retained; credentials will not be displayed again.`}</p>
        <div className="confirm-dialog-actions">
          <button className="quiet-button" onClick={() => setConfirmAction(null)} disabled={archive.isPending || revoke.isPending}>Cancel</button>
          <button className="danger-button" onClick={() => {
            if (confirmAction.type === "archive-account") archive.mutate(confirmAction.accountId);
            else revoke.mutate({ accountId: confirmAction.accountId, connectionId: confirmAction.connectionId });
          }} disabled={archive.isPending || revoke.isPending}>{archive.isPending || revoke.isPending ? "Working…" : confirmAction.type === "archive-account" ? "Archive account" : "Revoke connection"}</button>
        </div>
      </div></div>}

      {showCreateModal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !create.isPending) setShowCreateModal(false); }}><div className="account-modal" role="dialog" aria-modal="true" aria-labelledby="create-account-title">
        <div className="account-modal-heading"><div><p className="eyebrow">NEW ACCOUNT</p><h2 id="create-account-title">Create trading account</h2><p className="muted">The account will belong to your signed-in user.</p></div><button className="icon-button" aria-label="Close" onClick={() => setShowCreateModal(false)} disabled={create.isPending}>×</button></div>
        <form className="account-modal-form" onSubmit={(event) => { event.preventDefault(); setFormError(""); create.mutate(); }}>
          <label className="account-field"><span>Account type</span><select value={newType} onChange={(event) => setNewType(event.target.value as "paper" | "live")}><option value="paper">PAPER · Simulated execution</option><option value="live">LIVE · Broker execution</option></select></label>
          <label className="account-field"><span>Account label (optional)</span><input value={newLabel} onChange={(event) => setNewLabel(event.target.value)} maxLength={80} placeholder={newType === "paper" ? "e.g. Strategy testing" : "e.g. Main brokerage"} /></label>
          {newType === "live" && <div className="account-info-note"><AlertTriangle size={14} /><span>LIVE execution is currently disabled. This creates the account identity only.</span></div>}
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <div className="account-modal-actions"><button type="button" className="quiet-button" onClick={() => setShowCreateModal(false)} disabled={create.isPending}>Cancel</button><button type="submit" className="primary-button" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create account"}</button></div>
        </form>
      </div></div>}

      {showConnectorModal && selectedAccount && catalog.data && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowConnectorModal(false); }}><div className="account-modal connector-modal" role="dialog" aria-modal="true" aria-labelledby="connector-modal-title">
        <div className="account-modal-heading"><div><p className="eyebrow">ACCOUNT CONNECTOR</p><h2 id="connector-modal-title">{editingConnectionId ? "Edit connection" : "Add provider connection"}</h2><p className="muted">{selectedAccount.label || selectedAccount.type.toUpperCase()} · credentials remain protected.</p></div><button className="icon-button" aria-label="Close" onClick={() => setShowConnectorModal(false)}>×</button></div>
        <ConnectionForm key={`${selectedAccount.accountId}-${editingConnectionId || "new"}`} accountId={selectedAccount.accountId} catalog={catalog.data} existing={connections.data?.find((connection) => connection.connectionId === editingConnectionId)} onCreated={() => { setEditingConnectionId(null); setShowConnectorModal(false); setNotice(editingConnectionId ? "Connector settings updated." : "Provider connection created."); void queryClient.invalidateQueries({ queryKey: ["account-connections", selectedAccount.accountId] }); }} onCancel={() => { setShowConnectorModal(false); setEditingConnectionId(null); }} />
      </div></div>}

    </section>
  );
}
