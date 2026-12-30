import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, ArrowUpRight, Clock3, Play, Radio, Square, Waves } from "lucide-react";
import { runtimesApi } from "../../../core/api/runtimes";
import { accountsApi } from "../../../core/api/accounts";
import { strategiesApi } from "../../../core/api/strategies";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { FloatingWindow } from "../../../core/ui/FloatingWindow";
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

function tone(status: string): "good" | "bad" | "warn" | "neutral" {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED"].includes(value)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

function RuntimeRow({
  runtime,
  onStop,
  onInspect,
  stopping,
  displayClock,
}: {
  runtime: RuntimeSummary;
  onStop: (runtime: RuntimeSummary) => void;
  onInspect: (runtime: RuntimeSummary) => void;
  stopping: boolean;
  displayClock: number;
}) {
  const [confirming, setConfirming] = useState(false);
  const state = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
  const delivery = runtime.dataDelivery;

  return (
    <article className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] hover:border-[var(--cx-border-strong)] transition-colors">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)] shrink-0">
          <Activity size={17} />
        </div>
        <div className="min-w-0 grid gap-0.5">
          <strong className="text-[13.5px] font-semibold text-[var(--cx-text)] truncate">{runtime.strategyName}</strong>
          <span className="text-[11.5px] text-[var(--cx-text-muted)] truncate">
            {runtime.symbol} · {runtime.mode} · {runtime.accountId ? `Account ${runtime.accountId.slice(0, 8)}` : "No account"}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--cx-text-muted)]">
        <span className="cx-status-badge" data-tone={tone(state)}>{state}</span>
        <span className="inline-flex items-center gap-1 font-mono">
          <Clock3 size={12} /> {formatUptime(Math.max(0, Math.floor((displayClock - runtime.startedAt) / 1000)))}
        </span>
        <span className="inline-flex items-center gap-1 font-mono">
          <Waves size={12} /> {delivery.receivedTicks} recv · {delivery.processedTicks} proc · {delivery.failedTicks} err
        </span>
        <span className="inline-flex items-center gap-1 font-mono">
          <Radio size={12} /> {formatTime(delivery.lastTickAt)}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          className="cx-btn-ghost py-1.5 px-2.5 text-[11.5px]"
          onClick={() => onInspect(runtime)}
        >
          Analysis <ArrowUpRight size={12} />
        </button>
        {confirming ? (
          <>
            <button className="cx-btn-danger py-1.5 px-2.5 text-[11.5px]" onClick={() => { setConfirming(false); onStop(runtime); }} disabled={stopping}>
              Confirm
            </button>
            <button className="cx-btn-ghost py-1.5 px-2.5 text-[11.5px]" onClick={() => setConfirming(false)} disabled={stopping}>
              Cancel
            </button>
          </>
        ) : (
          <button
            className="cx-icon-btn hover:text-[var(--cx-bad)]"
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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const [displayClock, setDisplayClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setDisplayClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: ({ signal }) => accountsApi.list(signal) });
  const activeAccounts = useMemo(
    () => (accounts.data || []).filter((account) => account.status !== "archived"),
    [accounts.data],
  );
  const paperAccounts = useMemo(
    () => activeAccounts.filter((account) => account.type === "paper"),
    [activeAccounts],
  );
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
      if (!selectedStrategy || !startAccountId || !startSymbol.trim()) {
        throw new Error("Choose a strategy, PAPER account, and symbol.");
      }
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
    !selectedAccountId || runtime.accountId === selectedAccountId,
  );

  return (
    <div className="cx-page-scroll">
      <div className="max-w-[1320px] mx-auto px-6 py-6 grid gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--cx-border)]">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-[var(--cx-text)] m-0">Runtimes</h1>
            <p className="text-[12.5px] text-[var(--cx-text-muted)] mt-1 mb-0">
              {runtimes.data
                ? `${visibleRuntimes.length} runtime(s) for ${selectedAccountId ? "the selected account" : "all your accounts"}`
                : "Live strategy instances owned by your trading accounts."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter by trading account"
              className="cx-select w-auto min-w-[200px]"
              value={selectedAccount?.accountId || ""}
              onChange={(event) => selectAccount(event.target.value || null)}
              disabled={!activeAccounts.length}
            >
              {!activeAccounts.length && <option value="">No active accounts</option>}
              {activeAccounts.map((account) => (
                <option key={account.accountId} value={account.accountId}>
                  {account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}
                </option>
              ))}
            </select>
            <button
              className="cx-btn-primary"
              type="button"
              onClick={() => {
                setParameterDraft(paramDraftFromSchema(selectedStrategy?.schema || {}, selectedStrategy?.params || {}));
                setStartOpen(true);
              }}
              disabled={!strategies.data?.length || !paperAccounts.length}
            >
              <Play size={14} /> Start runtime
            </button>
          </div>
        </header>

        {runtimes.isError && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <AlertTriangle size={17} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Could not load runtimes</strong>
              <p className="text-[12px] m-0 mt-0.5">{toApiError(runtimes.error).message}</p>
            </div>
          </div>
        )}

        {stop.isError && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <AlertTriangle size={17} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Runtime was not stopped</strong>
              <p className="text-[12px] m-0 mt-0.5">{toApiError(stop.error).message}</p>
            </div>
          </div>
        )}

        {runtimes.isLoading && (
          <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-2.5">
            <div className="h-4 w-1/3 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-4 w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-4 w-2/3 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          </div>
        )}

        {visibleRuntimes.length > 0 ? (
          <div className="grid gap-3">
            {visibleRuntimes.map((runtime) => (
              <RuntimeRow
                key={runtime.runtimeId}
                runtime={runtime}
                onStop={(value) => stop.mutate({ runtime: value })}
                onInspect={(value) => navigate(`/analysis?runtimeId=${encodeURIComponent(value.runtimeId)}`)}
                stopping={stop.isPending && stop.variables?.runtime.runtimeId === runtime.runtimeId}
                displayClock={displayClock}
              />
            ))}
          </div>
        ) : runtimes.isSuccess ? (
          <div className="rounded-lg border border-dashed border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-10 text-center grid gap-2">
            <div className="w-11 h-11 mx-auto rounded-full bg-[var(--cx-bg-elevated)] border border-[var(--cx-border)] flex items-center justify-center text-[var(--cx-accent)]">
              <Activity size={20} />
            </div>
            <h2 className="text-[15px] font-semibold text-[var(--cx-text)] m-0">No active runtimes</h2>
            <p className="text-[12px] text-[var(--cx-text-muted)] m-0 max-w-[440px] mx-auto">
              {selectedAccountId
                ? "No runtime is currently registered for this account."
                : "Start a strategy in PAPER mode to monitor its runtime and delivery telemetry here."}
            </p>
          </div>
        ) : null}
      </div>

      <FloatingWindow
        open={startOpen}
        title="Start runtime"
        subtitle="New isolated PAPER instance"
        width={700}
        onClose={() => { if (!start.isPending) setStartOpen(false); }}
        canClose={!start.isPending}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => { event.preventDefault(); if (canStart) start.mutate(); }}
        >
          <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
            Configure this run. Overrides apply only to the new runtime and do not alter saved strategy defaults.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Trading account</span>
              <select
                className="cx-select"
                value={startAccountId}
                onChange={(event) => { setStartAccountId(event.target.value); selectAccount(event.target.value || null); }}
                disabled={!paperAccounts.length || start.isPending}
                required
              >
                {!paperAccounts.length && <option value="">No PAPER accounts</option>}
                {paperAccounts.map((account) => (
                  <option key={account.accountId} value={account.accountId}>
                    {account.label || "PAPER account"} · {account.accountId.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Strategy</span>
              <select
                className="cx-select"
                value={startStrategyId}
                onChange={(event) => { setStartStrategyId(event.target.value); setStartSymbol(""); }}
                disabled={!strategies.data?.length || start.isPending}
                required
              >
                <option value="">Select strategy</option>
                {strategies.data?.map((strategy) => (
                  <option key={strategy.id} value={strategy.id}>{strategy.name}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Symbol</span>
              {selectedStrategy?.symbols.length ? (
                <select className="cx-select" value={startSymbol} onChange={(event) => setStartSymbol(event.target.value)} disabled={start.isPending} required>
                  {selectedStrategy.symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
                </select>
              ) : (
                <input
                  className="cx-input font-mono"
                  value={startSymbol}
                  onChange={(event) => setStartSymbol(event.target.value.toUpperCase())}
                  placeholder="e.g. EURUSD"
                  disabled={start.isPending}
                  required
                />
              )}
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Timeframe</span>
              <select className="cx-select" value={startTimeframe} onChange={(event) => setStartTimeframe(event.target.value)} disabled={start.isPending}>
                {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>

          <section className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] grid gap-3">
            <div className="flex items-center justify-between text-[12px]">
              <strong className="text-[var(--cx-text)]">Runtime parameter overrides</strong>
              <span className="text-[var(--cx-text-muted)]">{Object.keys(selectedStrategy?.schema || {}).length} schema fields</span>
            </div>
            {Object.entries(selectedStrategy?.schema || {}).length ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(selectedStrategy?.schema || {}).map(([name, spec]) => (
                  <div key={name} className="grid gap-1">
                    <RuntimeParameterField
                      name={name}
                      spec={spec}
                      value={parameterDraft[name]}
                      onChange={(value) => setParameterDraft((current) => ({ ...current, [name]: value }))}
                    />
                    {parameterValidation.errors[name] && (
                      <p className="text-[11px] text-[var(--cx-bad)] m-0" role="alert">{parameterValidation.errors[name]}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">
                This strategy has no published parameter schema. Its saved defaults will be used.
              </p>
            )}
          </section>

          {start.isError && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{toApiError(start.error).message}</p>}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
            <button className="cx-btn-ghost" type="button" onClick={() => setStartOpen(false)} disabled={start.isPending}>Cancel</button>
            <button className="cx-btn-primary" type="submit" disabled={!canStart}>
              <Play size={13} /> {start.isPending ? "Starting…" : "Start PAPER runtime"}
            </button>
          </div>
        </form>
      </FloatingWindow>
    </div>
  );
}
