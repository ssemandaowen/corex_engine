import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Clock3,
  Info,
  Loader2,
  Play,
  Radio,
  RotateCcw,
  Square,
  Waves,
} from "lucide-react";
import type { TradingAccount } from "../../../core/contracts/accounts";
import { useAccountSelection } from "../../../core/account/selection";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { useRealtimeState } from "../../../core/realtime/state";
import { FloatingWindow } from "../../../core/ui/FloatingWindow";
import type { OpenStrategyDoc } from "../state/workspace";
import { paramDraftFromSchema, validateParamDraft } from "../lib/params";
import { RuntimeParameterField } from "./RuntimeParameterField";
import { eventDetail, eventMatchesStrategy, eventRuntimeId, eventTime, eventTitle, isRuntimeEvent } from "../lib/activity";

interface RuntimePanelProps {
  doc: OpenStrategyDoc;
  runtimes: RuntimeSummary[];
  loading: boolean;
  errorMessage?: string;
  accounts: TradingAccount[];
  runtimeIds: string[];
  starting: boolean;
  restarting: boolean;
  stoppingId: string | null;
  onStart: (input: { accountId: string; symbol: string; timeframe: string; params: Record<string, unknown> }) => void;
  onStop: (runtime: RuntimeSummary) => void;
  onRestart: () => void;
}

function formatUptime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = value % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function formatTickTime(timestamp: number) {
  if (!timestamp) return "No ticks delivered";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "No ticks delivered" : date.toLocaleTimeString();
}

function runtimeTone(status: string): "good" | "bad" | "warn" | "neutral" {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED", "STOPPING", "STOPPED"].includes(value)) return "bad";
  if (["WARMING_UP", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

export function RuntimePanel({
  doc,
  runtimes,
  loading,
  errorMessage,
  accounts,
  runtimeIds,
  starting,
  restarting,
  stoppingId,
  onStart,
  onStop,
  onRestart,
}: RuntimePanelProps) {
  const activity = useRealtimeState((state) => state.activity);
  const events = useMemo(
    () => activity.filter((message) => eventMatchesStrategy(message, doc.id, runtimeIds) && isRuntimeEvent(message)),
    [activity, doc.id, runtimeIds],
  );
  const paperAccounts = accounts.filter((account) => account.type === "paper" && account.status !== "archived");
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const [accountId, setAccountId] = useState(
    paperAccounts.find((account) => account.accountId === selectedAccountId)?.accountId
      || paperAccounts.find((account) => account.isDefault)?.accountId
      || paperAccounts[0]?.accountId
      || "",
  );
  const [symbol, setSymbol] = useState(doc.symbols[0] || "");
  const [timeframe, setTimeframe] = useState("1m");
  const [confirmStopId, setConfirmStopId] = useState<string | null>(null);
  const [showStart, setShowStart] = useState(false);
  const [parameterDraft, setParameterDraft] = useState<Record<string, unknown>>(
    () => paramDraftFromSchema(doc.schema, doc.params),
  );
  const parameterValidation = useMemo(
    () => validateParamDraft(doc.schema, parameterDraft),
    [doc.schema, parameterDraft],
  );

  useEffect(() => {
    if (paperAccounts.some((account) => account.accountId === selectedAccountId)) {
      if (accountId !== selectedAccountId) setAccountId(selectedAccountId!);
      return;
    }
    if (!paperAccounts.some((account) => account.accountId === accountId)) {
      const fallback = paperAccounts.find((account) => account.isDefault)?.accountId || paperAccounts[0]?.accountId || "";
      setAccountId(fallback);
      if (fallback) selectAccount(fallback);
    }
  }, [paperAccounts, accountId, selectedAccountId, selectAccount]);

  useEffect(() => {
    if (doc.symbols.length && !doc.symbols.includes(symbol)) {
      setSymbol(doc.symbols[0]);
    } else if (!symbol && doc.symbols[0]) {
      setSymbol(doc.symbols[0]);
    }
  }, [doc.symbols, symbol]);

  useEffect(() => {
    setParameterDraft(paramDraftFromSchema(doc.schema, doc.params));
  }, [doc.id, doc.schema, doc.params]);

  const canStart = paperAccounts.length > 0 && symbol.trim().length > 0
    && Object.keys(parameterValidation.errors).length === 0 && !starting;
  const strategyEvents = events.slice(0, 12);

  return (
    <div className="h-full min-h-0 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0">
        <div className="flex items-center gap-2">
          <Activity size={14} className="text-[var(--cx-accent)]" />
          <strong className="text-[12px] font-semibold text-[var(--cx-text)]">Runtime</strong>
          <span className="cx-status-badge" data-tone={runtimes.length ? "good" : "neutral"}>
            {runtimes.length ? `${runtimes.length} instance${runtimes.length === 1 ? "" : "s"}` : "Not running"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="cx-btn-primary text-[11.5px] py-1 px-2.5"
            type="button"
            onClick={() => {
              setParameterDraft(paramDraftFromSchema(doc.schema, doc.params));
              setShowStart(true);
            }}
          >
            <Play size={12} /> Start Runtime
          </button>
          {runtimes.length > 0 && (
            <button className="cx-btn-ghost text-[11.5px] py-1 px-2.5" type="button" onClick={onRestart} disabled={restarting || starting}>
              <RotateCcw size={12} /> {restarting ? "Restarting…" : "Restart instances"}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 grid gap-3">
        {errorMessage && (
          <p className="p-2.5 rounded border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[11.5px] text-[var(--cx-bad)] m-0" role="alert">
            {errorMessage}
          </p>
        )}

        {loading && (
          <div className="flex items-center gap-2 text-[12px] text-[var(--cx-text-muted)]">
            <Loader2 size={14} className="animate-spin" /> Reading runtime registry…
          </div>
        )}

        {!loading && runtimes.length > 0 && (
          <ul className="m-0 p-0 list-none grid gap-2">
            {runtimes.map((runtime) => {
              const state = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
              const delivery = runtime.dataDelivery;
              const confirming = confirmStopId === runtime.runtimeId;
              return (
                <li
                  key={runtime.runtimeId}
                  className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]"
                >
                  <div className="grid gap-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <strong className="text-[12.5px] font-mono text-[var(--cx-text)]">{runtime.symbol}</strong>
                      <span className="cx-status-badge" data-tone={runtimeTone(state)}>{state}</span>
                      <span className="cx-status-badge">{runtime.mode}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--cx-text-muted)]">
                      <span title={runtime.accountId || "No account bound"}>
                        Account {runtime.accountId ? runtime.accountId.slice(0, 8) : "unbound"}
                      </span>
                      <span className="inline-flex items-center gap-1"><Clock3 size={11} /> {formatUptime(runtime.uptimeSeconds)}</span>
                      <span className="inline-flex items-center gap-1"><Waves size={11} /> {delivery.receivedTicks} ticks</span>
                      <span className="inline-flex items-center gap-1"><Radio size={11} /> {formatTickTime(delivery.lastTickAt)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {confirming ? (
                      <>
                        <button
                          className="cx-btn-danger text-[11px] py-1 px-2"
                          type="button"
                          disabled={stoppingId === runtime.runtimeId}
                          onClick={() => { setConfirmStopId(null); onStop(runtime); }}
                        >
                          {stoppingId === runtime.runtimeId ? "Stopping…" : "Confirm stop"}
                        </button>
                        <button
                          className="cx-btn-ghost text-[11px] py-1 px-2"
                          type="button"
                          onClick={() => setConfirmStopId(null)}
                          disabled={stoppingId === runtime.runtimeId}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        className="cx-btn-danger text-[11px] py-1 px-2.5"
                        type="button"
                        disabled={stoppingId === runtime.runtimeId || ["STOPPING", "STOPPED"].includes(state)}
                        onClick={() => setConfirmStopId(runtime.runtimeId)}
                      >
                        <Square size={11} /> Stop
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="grid gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--cx-text-muted)]">
            <strong className="text-[11.5px] font-semibold text-[var(--cx-text-secondary)]">Lifecycle &amp; execution events</strong>
            <span>Filtered (telemetry ticks excluded) · newest first</span>
          </div>
          {strategyEvents.length ? (
            <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)] rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
              {strategyEvents.map((event, index) => (
                <li key={event.meta?.eventId || `${event.type}-${index}`} className="flex items-start gap-3 px-3 py-2 text-[11.5px]">
                  <time className="font-mono text-[10.5px] text-[var(--cx-text-muted)] shrink-0 mt-0.5">{eventTime(event)}</time>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <strong className="text-[var(--cx-text)]">{eventTitle(event.type)}</strong>
                      {eventRuntimeId(event) && (
                        <code className="text-[10px] text-[var(--cx-text-muted)]">{eventRuntimeId(event).slice(-14)}</code>
                      )}
                    </div>
                    <p className="text-[var(--cx-text-muted)] m-0 truncate">{eventDetail(event)}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">
              No lifecycle events for this strategy have arrived in this session yet.
            </p>
          )}
        </div>
      </div>

      <FloatingWindow
        open={showStart}
        title={`Start ${doc.name}`}
        subtitle="New PAPER runtime instance"
        width={680}
        onClose={() => { if (!starting) setShowStart(false); }}
        canClose={!starting}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canStart) return;
            onStart({
              accountId,
              symbol: symbol.trim().toUpperCase(),
              timeframe,
              params: parameterValidation.values,
            });
            setShowStart(false);
          }}
        >
          <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
            This run uses an isolated parameter snapshot. Saved strategy defaults remain unchanged.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Trading account</span>
              <select
                className="cx-select"
                value={accountId}
                onChange={(event) => { setAccountId(event.target.value); selectAccount(event.target.value || null); }}
                disabled={!paperAccounts.length || starting}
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
              <span>Execution mode</span>
              <select className="cx-select" value="PAPER" disabled aria-label="Execution mode">
                <option value="PAPER">PAPER (LIVE disabled by engine)</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Symbol</span>
              {doc.symbols.length ? (
                <select className="cx-select" value={symbol} onChange={(event) => setSymbol(event.target.value)} disabled={starting} required>
                  {doc.symbols.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              ) : (
                <input
                  className="cx-input font-mono"
                  value={symbol}
                  onChange={(event) => setSymbol(event.target.value.toUpperCase())}
                  placeholder="e.g. EURUSD"
                  disabled={starting}
                  required
                />
              )}
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Timeframe</span>
              <select className="cx-select" value={timeframe} onChange={(event) => setTimeframe(event.target.value)} disabled={starting}>
                {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>

          <section className="p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] grid gap-3">
            <div className="flex items-center justify-between text-[12px]">
              <strong className="text-[var(--cx-text)]">Runtime parameter overrides</strong>
              <span className="text-[var(--cx-text-muted)]">{Object.keys(doc.schema).length} schema fields</span>
            </div>
            {Object.entries(doc.schema).length ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(doc.schema).map(([name, spec]) => (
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
                No published parameter schema. Engine defaults will be applied.
              </p>
            )}
          </section>

          <div className="flex items-start gap-2 p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] text-[11px] text-[var(--cx-text-muted)]">
            <Info size={14} className="shrink-0 mt-0.5 text-[var(--cx-accent)]" />
            <span>Account risk profiles remain controlled by the authoritative account service.</span>
          </div>

          {!paperAccounts.length && (
            <p className="text-[11.5px] text-[var(--cx-warn)] m-0" role="alert">
              No active PAPER account is available. Create one in Accounts before starting a runtime.
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
            <button className="cx-btn-ghost" type="button" onClick={() => setShowStart(false)} disabled={starting}>Cancel</button>
            <button className="cx-btn-primary" type="submit" disabled={!canStart}>
              <Play size={13} /> {starting ? "Starting…" : "Start PAPER runtime"}
            </button>
          </div>
        </form>
      </FloatingWindow>
    </div>
  );
}
