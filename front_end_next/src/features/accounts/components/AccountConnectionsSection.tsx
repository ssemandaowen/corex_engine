import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CirclePlus, KeyRound, Link2, Radio, RefreshCw, Trash2, X } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import type {
  AccountConnection,
  ConnectorCatalogItem,
  TradingAccount,
} from "../../../core/contracts/accounts";
import type {
  CapabilityDescriptor,
  IntegrationDescriptor,
  OperationStatus,
} from "../../../core/contracts/integrations";
import { toApiError } from "../../../core/api/http";
import { prettyProvider, redactObjectSecrets } from "../lib/format";

function ConnectionForm({
  accountId,
  catalog,
  existing,
  onSaved,
  onCancel,
}: {
  accountId: string;
  catalog: ConnectorCatalogItem[];
  existing?: AccountConnection;
  onSaved: (wasEdit: boolean) => void;
  onCancel: () => void;
}) {
  const [connectorType, setConnectorType] = useState(existing?.connectorType || catalog[0]?.connectorType || "");
  const [config, setConfig] = useState<Record<string, string | number | boolean>>(
    () => (existing?.config || {}) as Record<string, string | number | boolean>,
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const selected = catalog.find((item) => item.connectorType === connectorType) || catalog[0];

  const save = useMutation({
    mutationFn: () => existing
      ? accountsApi.updateConnection(accountId, existing.connectionId, config, secrets)
      : accountsApi.createConnection(accountId, connectorType, config, secrets),
    onSuccess: () => {
      setConfig({});
      setSecrets({});
      setError("");
      onSaved(Boolean(existing));
    },
    onError: (reason) => setError(toApiError(reason).message),
  });

  useEffect(() => {
    setConfig((existing?.config || {}) as Record<string, string | number | boolean>);
    setSecrets({});
    setError("");
  }, [accountId, existing?.connectionId]);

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
    save.mutate();
  };

  return (
    <form className="grid gap-3.5" onSubmit={submit}>
      <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
        <span>Provider</span>
        <select
          className="cx-select"
          value={connectorType}
          disabled={Boolean(existing) || save.isPending}
          onChange={(event) => { setConnectorType(event.target.value); setConfig({}); setSecrets({}); }}
        >
          {catalog.map((item) => (
            <option key={item.connectorType} value={item.connectorType}>
              {prettyProvider(item.connectorType)} · {item.axis === "execution" ? "Execution" : item.axis === "data" ? "Market data" : "Other"}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {fields.map(([name, definition]) => (
          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]" key={name}>
            <span>{prettyProvider(name)} {definition.required && <b className="text-[var(--cx-warn)]">*</b>}</span>
            {definition.type === "boolean" ? (
              <input
                type="checkbox"
                className="w-4 h-4 accent-[var(--cx-accent)]"
                checked={Boolean(config[name] ?? definition.default ?? false)}
                disabled={save.isPending}
                onChange={(event) => setConfig((current) => ({ ...current, [name]: event.target.checked }))}
              />
            ) : (
              <input
                className="cx-input"
                type={definition.type === "number" ? "number" : "text"}
                required={Boolean(definition.required)}
                disabled={save.isPending}
                value={String(config[name] ?? definition.default ?? "")}
                placeholder={definition.default === undefined ? "" : String(definition.default)}
                onChange={(event) => setConfig((current) => ({
                  ...current,
                  [name]: definition.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value,
                }))}
              />
            )}
            {definition.description && <small className="text-[11px] font-normal text-[var(--cx-text-muted)]">{definition.description}</small>}
          </label>
        ))}

        {secretFields.map((field) => (
          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]" key={field}>
            <span>{prettyProvider(field)} credential {!existing && <b className="text-[var(--cx-warn)]">*</b>}</span>
            <input
              className="cx-input"
              type="password"
              autoComplete="new-password"
              disabled={save.isPending}
              value={secrets[field] || ""}
              required={!existing}
              placeholder={existing ? "Enter new credential to rotate (leave blank to keep)" : "Write-only secret"}
              onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))}
            />
          </label>
        ))}
      </div>

      {error && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{error}</p>}
      <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--cx-border)]">
        <button className="cx-btn-ghost" type="button" onClick={onCancel} disabled={save.isPending}>Cancel</button>
        <button className="cx-btn-primary" type="submit" disabled={save.isPending || !selected}>
          <CirclePlus size={14} /> {save.isPending ? "Saving connection…" : existing ? "Update connection" : "Save connection"}
        </button>
      </div>
    </form>
  );
}

interface AccountConnectionsSectionProps {
  account: TradingAccount;
  catalog?: ConnectorCatalogItem[];
  connections: AccountConnection[];
  connectionsLoading: boolean;
  connectionsError: unknown;
  onRetryConnections: () => void;
  onConnectionSaved: (wasEdit: boolean) => void;
  onRequestDeleteConnection: (connection: AccountConnection) => void;
  dependentRuntimeConflict: { connectionLabel: string; runtimeIds: string[] } | null;
  onClearConflict: () => void;
  integrations?: IntegrationDescriptor[];
  integrationsLoading: boolean;
  integrationsError: unknown;
  capabilities?: CapabilityDescriptor[];
  capabilitiesLoading: boolean;
  capabilitiesError: unknown;
  onRefreshDiscovery: () => void;
  operationMessageId: string;
  onChangeOperationMessageId: (value: string) => void;
  onLookupOperation: (messageId: string) => void;
  operationFetching: boolean;
  operationError: unknown;
  operationData?: OperationStatus;
}

export function AccountConnectionsSection({
  account,
  catalog,
  connections,
  connectionsLoading,
  connectionsError,
  onRetryConnections,
  onConnectionSaved,
  onRequestDeleteConnection,
  dependentRuntimeConflict,
  onClearConflict,
  integrations,
  integrationsLoading,
  integrationsError,
  capabilities,
  capabilitiesLoading,
  capabilitiesError,
  onRefreshDiscovery,
  operationMessageId,
  onChangeOperationMessageId,
  onLookupOperation,
  operationFetching,
  operationError,
  operationData,
}: AccountConnectionsSectionProps) {
  const [showConnectorModal, setShowConnectorModal] = useState(false);
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(null);
  const isArchived = account.status === "archived";

  useEffect(() => {
    setShowConnectorModal(false);
    setEditingConnectionId(null);
  }, [account.accountId]);

  const connErr = connectionsError ? toApiError(connectionsError) : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Account-Owned Connections</h3>
          <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
            Credentials are write-only and encrypted server-side. Saving configuration does not verify live provider connectivity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="cx-btn-ghost py-1 px-2.5 text-[11.5px]" onClick={onRetryConnections}>
            <RefreshCw size={12} /> Refresh
          </button>
          <button
            type="button"
            className="cx-btn-primary"
            onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }}
            disabled={!catalog || isArchived}
          >
            <CirclePlus size={14} /> Add connector
          </button>
        </div>
      </div>

      {dependentRuntimeConflict && (
        <div className="rounded-lg border border-[var(--cx-warn)]/50 bg-[var(--cx-warn-soft)] p-4 flex flex-wrap items-start justify-between gap-3" role="alert">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={17} className="text-[var(--cx-warn)] shrink-0 mt-0.5" />
            <div className="grid gap-1 text-[12px]">
              <strong className="text-[var(--cx-text)]">
                Cannot delete {dependentRuntimeConflict.connectionLabel}: dependent runtimes are active
              </strong>
              <p className="text-[var(--cx-text-secondary)] m-0">
                Stop these runtimes in the Runtimes workspace first, then retry permanent deletion. Runtimes are never stopped automatically.
              </p>
              <div className="flex flex-wrap gap-1.5 mt-1">
                {dependentRuntimeConflict.runtimeIds.map((id) => (
                  <code key={id} className="px-2 py-0.5 rounded bg-[var(--cx-bg-surface)] border border-[var(--cx-border)] font-mono text-[11px] text-[var(--cx-text)]">
                    {id}
                  </code>
                ))}
              </div>
            </div>
          </div>
          <button type="button" className="cx-btn-ghost py-1 px-2 text-[11px]" onClick={onClearConflict}>
            Dismiss
          </button>
        </div>
      )}

      {connectionsLoading && (
        <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2">
          <div className="h-4 w-40 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          <div className="h-4 w-72 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
        </div>
      )}

      {connErr && (
        <div className="rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] p-4 flex flex-wrap items-center justify-between gap-3" role="alert">
          <span className="text-[12px] text-[var(--cx-bad)]">{connErr.message}</span>
          <button type="button" className="cx-btn-secondary py-1 px-3 text-[11px]" onClick={onRetryConnections}>
            Retry
          </button>
        </div>
      )}

      {!connectionsLoading && !connErr && (
        connections.length ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {connections.map((connection) => {
              const sanitizedConfig = redactObjectSecrets(connection.config);
              const publicConfigEntries = Object.entries(sanitizedConfig).filter(([, v]) => v !== undefined && v !== "");
              const rawHealth = typeof (connection as Record<string, unknown>).health === "string"
                ? String((connection as Record<string, unknown>).health)
                : null;

              return (
                <article key={connection.connectionId} className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)]">
                        <Radio size={15} />
                      </span>
                      <div className="min-w-0">
                        <strong className="block text-[13px] text-[var(--cx-text)] truncate">{prettyProvider(connection.connectorType)}</strong>
                        <span className="block text-[11px] text-[var(--cx-text-muted)]">
                          {connection.axis === "execution" ? "Execution" : connection.axis === "data" ? "Market data" : "Connector"} · v{connection.settingsVersion}
                        </span>
                      </div>
                    </div>
                    <span className="cx-status-badge" data-tone={connection.status === "active" ? "good" : "neutral"} title="Configuration record status">
                      CONFIG · {connection.status.toUpperCase()}
                    </span>
                  </div>

                  <div className="grid gap-1 text-[11px] font-mono text-[var(--cx-text-muted)]">
                    <div className="flex flex-wrap gap-2">
                      <span title={connection.connectionId}>id: {connection.connectionId.slice(0, 14)}</span>
                      <span>· Health: {rawHealth || "Unknown (unverified)"}</span>
                      <span className="inline-flex items-center gap-1">
                        <KeyRound size={11} /> {connection.hasSecrets ? "Credentials encrypted" : "No secrets"}
                      </span>
                    </div>
                    {Object.keys(connection.maskedKeys).length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(connection.maskedKeys).map(([k, v]) => <span key={k}>{k}: {v}</span>)}
                      </div>
                    )}
                    {publicConfigEntries.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-[var(--cx-text-secondary)]">
                        {publicConfigEntries.map(([k, v]) => <span key={k}>{k}: {String(v)}</span>)}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
                    <button
                      type="button"
                      className="cx-btn-ghost py-1 px-2.5 text-[11px]"
                      disabled={connection.status !== "active" || isArchived}
                      onClick={() => { setEditingConnectionId(connection.connectionId); setShowConnectorModal(true); }}
                    >
                      Edit settings
                    </button>
                    <button
                      type="button"
                      className="cx-btn-ghost py-1 px-2.5 text-[11px] text-[var(--cx-bad)]"
                      disabled={isArchived}
                      onClick={() => onRequestDeleteConnection(connection)}
                    >
                      <Trash2 size={11} /> Delete permanently
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-8 text-center">
            <Link2 size={20} className="mx-auto text-[var(--cx-accent)] mb-2" />
            <h4 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0">No connections configured</h4>
            <p className="text-[12px] text-[var(--cx-text-muted)] mt-1 mb-3.5">Add a market-data or execution provider to this account.</p>
            <button
              type="button"
              className="cx-btn-primary"
              onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }}
              disabled={!catalog || isArchived}
            >
              <CirclePlus size={14} /> Add connector
            </button>
          </div>
        )
      )}

      {/* Provider Discovery & Operation Lookup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3 content-start">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--cx-border)]">
            <div>
              <h4 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0">Registered Integrations &amp; Capabilities</h4>
              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">Server-discovered provider descriptors.</p>
            </div>
            <button type="button" className="cx-btn-ghost py-1 px-2 text-[11px]" onClick={onRefreshDiscovery}>
              <RefreshCw size={12} /> Refresh
            </button>
          </div>

          {(integrationsLoading || capabilitiesLoading) && (
            <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Loading provider catalogue…</p>
          )}

          {Boolean(integrationsError && capabilitiesError) && (
            <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
              {toApiError(integrationsError).message}
            </p>
          )}

          {Boolean(integrations?.length) && (
            <div className="grid gap-2">
              {integrations!.map((provider) => (
                <div key={provider.pluginId} className="p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] grid gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[12.5px] text-[var(--cx-text)]">{provider.displayName || provider.name || provider.pluginId}</strong>
                    <div className="flex items-center gap-1.5">
                      {provider.axis && <span className="cx-status-badge text-[10px]">{provider.axis}</span>}
                      {provider.status && <span className="cx-status-badge text-[10px]">{provider.status}</span>}
                    </div>
                  </div>
                  {provider.description && <p className="text-[11px] text-[var(--cx-text-muted)] m-0">{provider.description}</p>}
                  <div className="flex flex-wrap gap-1.5 text-[10.5px] font-mono text-[var(--cx-text-muted)]">
                    <span>id: {provider.pluginId}</span>
                    {provider.version && <span>· v{provider.version}</span>}
                    {provider.capabilities?.length ? (
                      <span>
                        · {provider.capabilities.map((cap) => {
                          if (typeof cap === "string") return cap;
                          const label = cap.id || cap.capability || cap.name || "capability";
                          return cap.supported === false ? `${label} (unsupported)` : label;
                        }).join(", ")}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {Boolean(capabilities?.length) && (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">
                <span>Capabilities</span>
                <span className="font-mono font-normal">{capabilities!.length}</span>
              </div>
              <div className="max-h-[260px] overflow-y-auto divide-y divide-[var(--cx-border)] rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
                {capabilities!.map((cap, idx) => (
                  <div key={`${cap.pluginId || cap.provider || "cap"}-${cap.capability || cap.name || idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]">
                    <span className="font-mono text-[var(--cx-text)] truncate">
                      {[cap.pluginId || cap.provider, cap.capability || cap.name].filter(Boolean).join(" / ")}
                    </span>
                    <span className="cx-status-badge text-[10px] shrink-0" data-tone={cap.supported === false ? "neutral" : "good"}>
                      {cap.status || (cap.supported === false ? "UNSUPPORTED" : "AVAILABLE")}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3 content-start">
          <div className="pb-2 border-b border-[var(--cx-border)]">
            <h4 className="text-[13.5px] font-semibold text-[var(--cx-text)] m-0">Operation Status Lookup</h4>
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5">
              Query a single Socket_X operation by message ID for the selected account.
            </p>
          </div>

          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = operationMessageId.trim();
              if (trimmed) onLookupOperation(trimmed);
            }}
          >
            <input
              className="cx-input font-mono text-[12px] flex-1"
              placeholder="Enter operation messageId"
              value={operationMessageId}
              onChange={(event) => onChangeOperationMessageId(event.target.value)}
            />
            <button
              type="submit"
              className="cx-btn-secondary py-1.5 px-3 text-[12px]"
              disabled={!operationMessageId.trim() || operationFetching}
            >
              {operationFetching ? "Checking…" : "Lookup"}
            </button>
          </form>

          {Boolean(operationError) && (
            <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">
              {toApiError(operationError).message}
            </p>
          )}

          {operationData && (
            <dl className="grid grid-cols-2 gap-2 p-3 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-[11.5px] m-0">
              <div>
                <dt className="text-[10.5px] text-[var(--cx-text-muted)]">Message ID</dt>
                <dd className="m-0 font-mono text-[var(--cx-text)] truncate">{operationData.messageId || "—"}</dd>
              </div>
              <div>
                <dt className="text-[10.5px] text-[var(--cx-text-muted)]">State</dt>
                <dd className="m-0 font-mono text-[var(--cx-text)]">{String(operationData.status || operationData.state || "UNKNOWN")}</dd>
              </div>
              <div>
                <dt className="text-[10.5px] text-[var(--cx-text-muted)]">Acknowledgement</dt>
                <dd className="m-0 text-[var(--cx-text)]">
                  {operationData.acknowledged === undefined ? "—" : operationData.acknowledged ? "Accepted / acknowledged" : "Pending acknowledgement"}
                </dd>
              </div>
              <div>
                <dt className="text-[10.5px] text-[var(--cx-text-muted)]">Execution</dt>
                <dd className="m-0 text-[var(--cx-text)]">
                  {operationData.filled ? "Filled" : operationData.executed ? "Executed" : "Not filled/executed"}
                </dd>
              </div>
              {operationData.error && (
                <div className="col-span-2 text-[var(--cx-bad)]">
                  <dt className="text-[10.5px]">Error</dt>
                  <dd className="m-0">{operationData.error}</dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>

      {showConnectorModal && catalog && (
        <div
          className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-[var(--cx-backdrop)] backdrop-blur-xs"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setShowConnectorModal(false); }}
        >
          <div className="w-full max-w-[580px] max-h-[90dvh] overflow-y-auto p-5 rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-window)]" role="dialog" aria-modal="true" aria-label="Account connector">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--cx-text)] m-0">{editingConnectionId ? "Edit connection" : "Add provider connection"}</h2>
                <p className="text-[12px] text-[var(--cx-text-muted)] m-0 mt-1">{account.label || account.type.toUpperCase()} · credentials encrypted server-side</p>
              </div>
              <button type="button" className="cx-icon-btn" aria-label="Close" onClick={() => setShowConnectorModal(false)}><X size={15} /></button>
            </div>
            <ConnectionForm
              key={`${account.accountId}-${editingConnectionId || "new"}`}
              accountId={account.accountId}
              catalog={catalog}
              existing={connections.find((connection) => connection.connectionId === editingConnectionId)}
              onSaved={(wasEdit) => {
                setEditingConnectionId(null);
                setShowConnectorModal(false);
                onConnectionSaved(wasEdit);
              }}
              onCancel={() => { setShowConnectorModal(false); setEditingConnectionId(null); }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
