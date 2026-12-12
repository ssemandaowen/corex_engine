import { useEffect, useMemo, useState } from "react";
import "../runtime-start.css";
import {
  Activity,
  Clock3,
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
  const seconds2 = value % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds2}s`;
  return `${seconds2}s`;
}

function formatTickTime(timestamp: number) {
  if (!timestamp) return "No ticks delivered";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "No ticks delivered" : date.toLocaleTimeString();
}

function runtimeTone(status: string) {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED", "STOPPING", "STOPPED"].includes(value)) return "bad";
  if (["WARMING_UP", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

/**
 * Runtime tab: the definition is one row in the strategy database, but each
 * registered instance is a real execution with its own account, symbol and
 * lifecycle. Those are shown separately and never merged into the definition.
 */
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
    if (!symbol && doc.symbols[0]) setSymbol(doc.symbols[0]);
  }, [doc.symbols, symbol]);

  useEffect(() => {
    setParameterDraft(paramDraftFromSchema(doc.schema, doc.params));
  }, [doc.id, doc.schema, doc.params]);

  const canStart = paperAccounts.length > 0 && symbol.trim().length > 0
    && Object.keys(parameterValidation.errors).length === 0 && !starting;
  const strategyEvents = events.slice(0, 8);

  return (
    <div className="runtime-panel">
      <div className="dock-heading">
        <div className="dock-heading-copy">
          <Activity size={14} />
          <strong>Runtime</strong>
          <span className={`status-tag ${runtimes.length ? "good" : "neutral"}`}>
            {runtimes.length ? `${runtimes.length} instance${runtimes.length === 1 ? "" : "s"}` : "Not running"}
          </span>
        </div>
        <div className="dock-heading-actions">
          <button className="primary-button compact" type="button" onClick={() => {
            setParameterDraft(paramDraftFromSchema(doc.schema, doc.params));
            setShowStart(true);
          }}>
            <Play size={12} /> Start Runtime
          </button>
          {runtimes.length > 0 && (
            <button className="quiet-button" type="button" onClick={onRestart} disabled={restarting || starting}>
              <RotateCcw size={12} /> {restarting ? "Restarting…" : "Restart instances"}
            </button>
          )}
        </div>
      </div>

       {errorMessage && <p className="panel-hint bad" role="alert">{errorMessage}</p>}

      {loading && (
        <div className="runtime-loading">
          <Loader2 size={14} className="spin" /> Reading runtime registry…
        </div>
      )}

      {!loading && runtimes.length > 0 && (
        <ul className="runtime-instance-list">
          {runtimes.map((runtime) => {
            const state = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
            const delivery = runtime.dataDelivery;
            const confirming = confirmStopId === runtime.runtimeId;
            return (
              <li key={runtime.runtimeId} className="runtime-instance">
                <div className="runtime-instance-main">
                  <div className="runtime-instance-title">
                    <strong>{runtime.symbol}</strong>
                    <span className={`status-tag ${runtimeTone(state)}`}>{state}</span>
                    <span className="mode-pill paper">{runtime.mode}</span>
                  </div>
                  <div className="runtime-instance-meta">
                    <span title={runtime.accountId || "No account bound"}>
                      Account {runtime.accountId ? runtime.accountId.slice(0, 8) : "unbound"}
                    </span>
                    <span><Clock3 size={11} /> {formatUptime(runtime.uptimeSeconds)}</span>
                    <span><Waves size={11} /> {delivery.receivedTicks} ticks</span>
                    <span><Radio size={11} /> {formatTickTime(delivery.lastTickAt)}</span>
                  </div>
                 </div>
                <div className="runtime-instance-actions">
                  {confirming ? (
                    <>
                      <button
                        className="danger-button"
                        type="button"
                        disabled={stoppingId === runtime.runtimeId}
                        onClick={() => { setConfirmStopId(null); onStop(runtime); }}
                      >
                        {stoppingId === runtime.runtimeId ? "Stopping…" : "Confirm stop"}
                      </button>
                      <button className="quiet-button" type="button" onClick={() => setConfirmStopId(null)} disabled={stoppingId === runtime.runtimeId}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      className="quiet-button danger-text"
                      type="button"
                      disabled={stoppingId === runtime.runtimeId || ["STOPPING", "STOPPED"].includes(state)}
                      onClick={() => setConfirmStopId(runtime.runtimeId)}
                    >
                      <Square size={12} /> Stop
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {showStart && (
        <div className="modal-backdrop runtime-start-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !starting) setShowStart(false);
        }}>
          <form
            className="runtime-start-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="runtime-start-title"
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
            <div className="runtime-start-dialog-heading">
              <div>
                <p className="eyebrow">NEW INSTANCE</p>
                <h2 id="runtime-start-title">Start {doc.name}</h2>
                <p className="muted">This run uses a separate parameter snapshot. Saved strategy defaults will not be changed.</p>
              </div>
              <button className="icon-button" type="button" aria-label="Close runtime dialog" onClick={() => setShowStart(false)} disabled={starting}>×</button>
            </div>

            <div className="runtime-start-grid">
              <label className="account-field">
                <span>Trading account</span>
                <select value={accountId} onChange={(event) => { setAccountId(event.target.value); selectAccount(event.target.value || null); }} disabled={!paperAccounts.length || starting} required>
                  {!paperAccounts.length && <option value="">No PAPER accounts</option>}
                  {paperAccounts.map((account) => (
                    <option key={account.accountId} value={account.accountId}>
                      {account.label || "PAPER account"} · {account.accountId.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="account-field">
                <span>Mode</span>
                <select value="PAPER" disabled aria-label="Execution mode">
                  <option value="PAPER">PAPER</option>
                </select>
                <small>LIVE is disabled by the engine. Backtests run from Analysis.</small>
              </label>
              <label className="account-field">
                <span>Symbol</span>
                {doc.symbols.length ? (
                  <select value={symbol} onChange={(event) => setSymbol(event.target.value)} disabled={starting} required>
                    {doc.symbols.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                ) : (
                  <input
                    value={symbol}
                    onChange={(event) => setSymbol(event.target.value.toUpperCase())}
                    placeholder="e.g. EURUSD"
                    disabled={starting}
                    required
                  />
                )}
              </label>
              <label className="account-field">
                <span>Timeframe</span>
                <select value={timeframe} onChange={(event) => setTimeframe(event.target.value)} disabled={starting}>
                  {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            </div>

            <section className="runtime-override-section">
              <div className="runtime-override-heading">
                <strong>Runtime parameter overrides</strong>
                <span>{Object.keys(doc.schema).length} schema fields</span>
              </div>
              {Object.entries(doc.schema).length ? (
                <div className="runtime-parameter-grid">
                  {Object.entries(doc.schema).map(([name, spec]) => (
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
                <p className="panel-hint">This strategy has no published parameter schema. The engine will use its saved defaults.</p>
              )}
            </section>

            <div className="runtime-risk-note">
              <Info size={14} />
              <span>Account risk profiles are not yet exposed by the authoritative account API, so no risk values are invented or sent from this form.</span>
            </div>
            {!paperAccounts.length && (
              <p className="panel-hint warn" role="alert">No active PAPER account is available. Create one in Accounts before starting a runtime.</p>
            )}
            <div className="runtime-start-dialog-actions">
              <button className="quiet-button" type="button" onClick={() => setShowStart(false)} disabled={starting}>Cancel</button>
              <button className="primary-button" type="submit" disabled={!canStart}>
                <Play size={13} /> {starting ? "Starting…" : "Start PAPER runtime"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="runtime-mode-note">
        <span className="mode-pill paper">PAPER</span>
        <span className="mode-pill disabled-mode" title="The engine rejects LIVE starts with 409 LIVE_EXECUTION_NOT_READY">LIVE disabled by engine</span>
        <span className="mode-pill disabled-mode" title="Completed backtest reports are reviewed in Analysis">BACKTEST in Analysis</span>
      </div>

      <div className="runtime-events">
        <div className="runtime-events-heading">
          <strong>Live events</strong>
          <span>This console session · newest first</span>
        </div>
        {strategyEvents.length ? (
          <ul className="runtime-event-list">
            {strategyEvents.map((event, index) => (
              <li key={event.meta?.eventId || `${event.type}-${index}`}>
                <time>{eventTime(event)}</time>
                <div>
                  <strong>{eventTitle(event.type)}</strong>
                  <p>{eventDetail(event)}</p>
                  {eventRuntimeId(event) && <code>{eventRuntimeId(event).slice(-16)}</code>}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dock-empty-text">
            No runtime events for this strategy have arrived since this console
            session connected. Events are shown only when the server sends them.
          </p>
        )}
      </div>
    </div>
  );
}
