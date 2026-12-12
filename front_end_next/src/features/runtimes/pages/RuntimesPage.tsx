import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Clock3, Play, Radio, Square, Waves, X } from "lucide-react";
import { runtimesApi } from "../../../core/api/runtimes";
import { accountsApi } from "../../../core/api/accounts";
import { strategiesApi } from "../../../core/api/strategies";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { paramDraftFromSchema, validateParamDraft } from "../../strategies/lib/params";
import { RuntimeParameterField } from "../../strategies/components/RuntimeParameterField";

function formatUptime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = value % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function formatTime(timestamp: number) {
  if (!timestamp) return "No ticks received";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleTimeString();
}

function tone(status: string) {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED"].includes(value)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

function RuntimeRow({
  runtime,
  onStop,
  stopping,
  displayClock,
}: {
  runtime: RuntimeSummary;
  onStop: (runtime: RuntimeSummary) => void;
  stopping: boolean;
  displayClock: number;
}) {
  const [confirming, setConfirming] = useState(false);
  const state = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
  const delivery = runtime.dataDelivery;
  return (
    <article className="strategy-row">
      <div className="strategy-main">
        <div className="strategy-icon"><Activity size={17} /></div>
        <div className="strategy-identity">
          <strong>{runtime.strategyName}</strong>
          <span>{runtime.symbol} · {runtime.mode} · {runtime.accountId ? `Account ${runtime.accountId.slice(0, 8)}` : "No account"}</span>
        </div>
      </div>
      <div className="strategy-meta">
        <span className={`status-tag ${tone(state)}`}>{state}</span>
        <small><Clock3 size={12} /> {formatUptime(Math.max(0, Math.floor((displayClock - runtime.startedAt) / 1000)))}</small>
        <small><Waves size={12} /> {delivery.receivedTicks} received · {delivery.processedTicks} processed · {delivery.failedTicks} failed</small>
        <small><Radio size={12} /> {formatTime(delivery.lastTickAt)}</small>
      </div>
      <div className="strategy-actions">
        {confirming ? (
          <>
            <span className="confirm-label">Stop this runtime?</span>
            <button className="danger-button" onClick={() => { setConfirming(false); onStop(runtime); }} disabled={stopping}>Confirm</button>
            <button className="quiet-button" onClick={() => setConfirming(false)} disabled={stopping}>Cancel</button>
          </>
        ) : (
          <button
            className="icon-button danger-icon"
            aria-label={`Stop ${runtime.strategyName} on ${runtime.symbol}`}
            title="Stop runtime"
            onClick={() => setConfirming(true)}
            disabled={stopping || ["STOPPING", "STOPPED"].includes(state)}
          >
            <Square size={14} />
          </button>
        )}
      </div>
    </article>
  );
}

export default function RuntimesPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const [displayClock, setDisplayClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setDisplayClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const activeAccounts = (accounts.data || []).filter((account) => account.status !== "archived");
  const paperAccounts = activeAccounts.filter((account) => account.type === "paper");
  const strategies = useQuery({ queryKey: ["strategies", userId], queryFn: strategiesApi.list });
  const [startAccountId, setStartAccountId] = useState("");
  const [startStrategyId, setStartStrategyId] = useState("");
  const [startSymbol, setStartSymbol] = useState("");
  const [startTimeframe, setStartTimeframe] = useState("1m");
  const [startOpen, setStartOpen] = useState(false);
  const [parameterDraft, setParameterDraft] = useState<Record<string, unknown>>({});
  const selectedStrategy = (strategies.data || []).find((strategy) => strategy.id === startStrategyId);
  const parameterValidation = useMemo(
    () => validateParamDraft(selectedStrategy?.schema || {}, parameterDraft),
    [selectedStrategy?.schema, parameterDraft],
  );
  const selectedAccount = activeAccounts.find((account) => account.accountId === selectedAccountId)
    || activeAccounts.find((account) => account.isDefault)
    || activeAccounts[0];
  const runtimes = useQuery({ queryKey: ["runtimes", userId], queryFn: runtimesApi.list });

  useEffect(() => {
    if (selectedAccount && selectedAccount.accountId !== selectedAccountId) selectAccount(selectedAccount.accountId);
    if (!selectedAccount && selectedAccountId) selectAccount(null);
  }, [selectedAccount, selectedAccountId, selectAccount]);

  useEffect(() => {
    const selectedPaperAccount = paperAccounts.find((account) => account.accountId === selectedAccountId);
    if (selectedPaperAccount && selectedPaperAccount.accountId !== startAccountId) {
      setStartAccountId(selectedPaperAccount.accountId);
      return;
    }
    if (!paperAccounts.some((account) => account.accountId === startAccountId)) {
      setStartAccountId(paperAccounts.find((account) => account.isDefault)?.accountId || paperAccounts[0]?.accountId || "");
    }
  }, [paperAccounts, selectedAccountId, startAccountId]);

  useEffect(() => {
    if (!selectedStrategy) {
      if (!startStrategyId && strategies.data?.[0]) setStartStrategyId(strategies.data[0].id);
      return;
    }
    if (selectedStrategy.symbols.length && !selectedStrategy.symbols.includes(startSymbol)) {
      setStartSymbol(selectedStrategy.symbols[0]);
    }
  }, [selectedStrategy, strategies.data, startStrategyId, startSymbol]);

  useEffect(() => {
    if (!selectedStrategy) {
      setParameterDraft({});
      return;
    }
    setParameterDraft(paramDraftFromSchema(selectedStrategy.schema, selectedStrategy.params));
  }, [selectedStrategy?.id]);
  const start = useMutation({
    mutationFn: () => {
      if (!selectedStrategy || !startAccountId || !startSymbol.trim()) throw new Error("Choose a strategy, PAPER account and symbol.");
      return runtimesApi.start(selectedStrategy.id, {
        accountId: startAccountId,
        symbol: startSymbol.trim().toUpperCase(),
        timeframe: startTimeframe,
        params: parameterValidation.values,
      });
    },
    onSuccess: async () => {
      setStartOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["runtimes"] }),
        queryClient.invalidateQueries({ queryKey: ["strategies"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
      ]);
    },
  });
  const stop = useMutation({
    mutationFn: ({ runtime }: { runtime: RuntimeSummary }) => runtimesApi.stop(runtime.strategyId, runtime.runtimeId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["runtimes"] }),
        queryClient.invalidateQueries({ queryKey: ["strategies"] }),
        queryClient.invalidateQueries({ queryKey: ["overview", "feed"] }),
      ]);
    },
  });

  const canStart = Boolean(selectedStrategy && startAccountId && startSymbol.trim())
    && Object.keys(parameterValidation.errors).length === 0 && !start.isPending;
  const visibleRuntimes = (runtimes.data || []).filter((runtime) =>
    !selectedAccountId || runtime.accountId === selectedAccountId
  );

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <h1>Runtimes</h1>
        </div>

      </div>

      {runtimes.isError && (
        <div className="notice-card error-notice" role="alert">
          <AlertTriangle size={18} />
          <div><strong>Could not load runtimes</strong><p>{toApiError(runtimes.error).message}</p></div>
        </div>
      )}
      {stop.isError && (
        <div className="notice-card error-notice" role="alert">
          <AlertTriangle size={18} />
          <div><strong>Runtime was not stopped</strong><p>{toApiError(stop.error).message}</p></div>
        </div>
      )}

      {startOpen && (
        <div className="modal-backdrop runtime-start-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !start.isPending) setStartOpen(false);
        }}>
          <form
            className="runtime-start-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="runtime-start-title"
            onSubmit={(event) => { event.preventDefault(); if (canStart) start.mutate(); }}
          >
            <div className="runtime-start-dialog-heading">
              <div>
                <p className="eyebrow">NEW INSTANCE</p>
                <h2 id="runtime-start-title">Start runtime</h2>
                <p className="muted">Configure this run. Overrides apply only to the new runtime and do not change saved strategy defaults.</p>
              </div>
              <button className="icon-button" type="button" aria-label="Close runtime dialog" onClick={() => setStartOpen(false)} disabled={start.isPending}><X size={15} /></button>
            </div>

            <div className="runtime-start-grid">
              <label className="account-field">
                <span>Trading account</span>
                <select value={startAccountId} onChange={(event) => { setStartAccountId(event.target.value); selectAccount(event.target.value || null); }} disabled={!paperAccounts.length || start.isPending} required>
                  {!paperAccounts.length && <option value="">No PAPER accounts</option>}
                  {paperAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || "PAPER account"} · {account.accountId.slice(0, 8)}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Strategy</span>
                <select value={startStrategyId} onChange={(event) => { setStartStrategyId(event.target.value); setStartSymbol(""); }} disabled={!strategies.data?.length || start.isPending} required>
                  <option value="">Select strategy</option>
                  {strategies.data?.map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.name}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Mode</span>
                <select value="PAPER" disabled aria-label="Execution mode"><option value="PAPER">PAPER</option></select>
                <small>LIVE is currently rejected by the engine. Backtests run in Analysis.</small>
              </label>
              <label className="account-field">
                <span>Symbol</span>
                {selectedStrategy?.symbols.length ? (
                  <select value={startSymbol} onChange={(event) => setStartSymbol(event.target.value)} disabled={start.isPending} required>
                    {selectedStrategy.symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
                  </select>
                ) : (
                  <input value={startSymbol} onChange={(event) => setStartSymbol(event.target.value.toUpperCase())} placeholder="e.g. EURUSD" disabled={start.isPending} required />
                )}
              </label>
              <label className="account-field">
                <span>Timeframe</span>
                <select value={startTimeframe} onChange={(event) => setStartTimeframe(event.target.value)} disabled={start.isPending}>
                  {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            </div>

            <section className="runtime-override-section">
              <div className="runtime-override-heading">
                <strong>Runtime parameter overrides</strong>
                <span>{Object.keys(selectedStrategy?.schema || {}).length} schema fields</span>
              </div>
              {Object.entries(selectedStrategy?.schema || {}).length ? (
                <div className="runtime-parameter-grid">
                  {Object.entries(selectedStrategy?.schema || {}).map(([name, spec]) => (
                    <div className="runtime-parameter-wrap" key={name}>
                      <RuntimeParameterField
                        name={name}
                        spec={spec}
                        value={parameterDraft[name]}
                        onChange={(value) => setParameterDraft((current) => ({ ...current, [name]: value }))}
                      />
                      {parameterValidation.errors[name] && <p className="param-error" role="alert">{parameterValidation.errors[name]}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-hint">This strategy has no published parameter schema. Its saved defaults will be used.</p>
              )}
            </section>

            <div className="runtime-risk-note">
              <AlertTriangle size={14} />
              <span>Risk-profile overrides are unavailable because the authoritative account API does not currently expose an editable runtime risk contract. The server remains the final validation authority.</span>
            </div>
            {start.isError && <p className="form-error" role="alert">{toApiError(start.error).message}</p>}
            <div className="runtime-start-dialog-actions">
              <button className="quiet-button" type="button" onClick={() => setStartOpen(false)} disabled={start.isPending}>Cancel</button>
              <button className="primary-button" type="submit" disabled={!canStart}>
                <Play size={13} /> {start.isPending ? "Starting…" : "Start PAPER runtime"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="section-heading strategy-list-heading runtime-toolbar">
        <div>
          <h2>Runtime registry</h2>
          <p className="muted">
            {runtimes.data
              ? `${visibleRuntimes.length} runtime(s) for ${selectedAccountId ? "the selected account" : "all your accounts"}`
              : "Live instances owned by your trading accounts"}
          </p>
        </div>
        <div className="runtime-toolbar-actions">
          <label className="account-field runtime-account-picker">
            <span>Trading account</span>
            <select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)} disabled={!activeAccounts.length}>
              {!activeAccounts.length && <option value="">No active accounts</option>}
              {activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}
            </select>
          </label>
          <button className="primary-button" type="button" onClick={() => {
            setParameterDraft(paramDraftFromSchema(selectedStrategy?.schema || {}, selectedStrategy?.params || {}));
            setStartOpen(true);
          }} disabled={!strategies.data?.length || !paperAccounts.length}>
            <Play size={14} /> Start runtime
          </button>
        </div>
      </div>

      {runtimes.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /><div className="loading-line medium" /></div>}
      {visibleRuntimes.length > 0 ? (
        <div className="strategy-list">
          {visibleRuntimes.map((runtime) => (
            <RuntimeRow
              key={runtime.runtimeId}
              runtime={runtime}
              onStop={(value) => stop.mutate({ runtime: value })}
              stopping={stop.isPending && stop.variables?.runtime.runtimeId === runtime.runtimeId}
              displayClock={displayClock}
            />
          ))}
        </div>
      ) : runtimes.isSuccess ? (
        <div className="empty-panel">
          <div className="empty-icon"><Activity size={20} /></div>
          <h2>No active runtimes</h2>
          <p>{selectedAccountId ? "No runtime is currently registered for this account." : "Start a strategy in PAPER mode to see its runtime and delivery telemetry here."}</p>
        </div>
      ) : null}
    </section>
  );
}
