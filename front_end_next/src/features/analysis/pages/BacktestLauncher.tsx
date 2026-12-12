import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Play, Square, X } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import { backtestsApi, type BacktestJobSummary, type BacktestRunRequest } from "../../../core/api/backtests";
import { strategiesApi } from "../../../core/api/strategies";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { RuntimeParameterField } from "../../strategies/components/RuntimeParameterField";
import { paramDraftFromSchema, validateParamDraft } from "../../strategies/lib/params";

function jobStatus(job: BacktestJobSummary) {
  return String(job.status || "QUEUED").toUpperCase();
}

function jobProgress(job: BacktestJobSummary) {
  const progress = job.progress || {};
  return {
    stage: String(progress.stage || jobStatus(job)),
    message: String(progress.message || ""),
    pct: Math.max(0, Math.min(100, Number(progress.pct || 0))),
  };
}

function isTerminal(status: string) {
  return ["DONE", "SUCCEEDED", "ERROR", "FAILED", "CANCELLED"].includes(status);
}

export function BacktestLauncher({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const userId = useSession((state) => state.user?.id ?? null);
  const queryClient = useQueryClient();
  const [strategyId, setStrategyId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [symbol, setSymbol] = useState("");
  const [timeframe, setTimeframe] = useState("1m");
  const [initialCapital, setInitialCapital] = useState("10000");
  const [rangePoints, setRangePoints] = useState("1000");
  const [dataSource, setDataSource] = useState<"ONLINE" | "OFFLINE">("ONLINE");
  const [uploadId, setUploadId] = useState("");
  const [includeTrades, setIncludeTrades] = useState(true);
  const [parameterDraft, setParameterDraft] = useState<Record<string, unknown>>({});
  const [progressJobId, setProgressJobId] = useState("");

  const strategiesQuery = useQuery({
    queryKey: ["strategies", userId],
    queryFn: strategiesApi.list,
    enabled: open,
    staleTime: Infinity,
  });
  const accountsQuery = useQuery({
    queryKey: ["accounts", userId],
    queryFn: accountsApi.list,
    enabled: open,
    staleTime: Infinity,
  });
  const uploadsQuery = useQuery({
    queryKey: ["backtests", "uploads", userId],
    queryFn: backtestsApi.uploads,
    enabled: open && dataSource === "OFFLINE",
    staleTime: Infinity,
  });
  const jobsQuery = useQuery({
    queryKey: ["backtests", "jobs", userId],
    queryFn: backtestsApi.jobs,
    staleTime: Infinity,
    refetchInterval: (query) => {
      const current = (query.state.data || []) as BacktestJobSummary[];
      return current.some((job) => !isTerminal(jobStatus(job))) ? 1200 : false;
    },
  });
  const connectionsQuery = useQuery({
    queryKey: ["accounts", "connections", accountId, userId],
    queryFn: () => accountsApi.connections(accountId),
    enabled: open && dataSource === "ONLINE" && Boolean(accountId),
    staleTime: Infinity,
  });

  const strategies = strategiesQuery.data || [];
  const accounts = (accountsQuery.data || []).filter((account) => account.status !== "archived");
  const dataConnections = (connectionsQuery.data || []).filter((connection) =>
    connection.axis === "data" && !["revoked", "disabled", "archived"].includes(connection.status.toLowerCase()),
  );
  const selectedStrategy = strategies.find((strategy) => strategy.id === strategyId);
  const parameterValidation = useMemo(
    () => validateParamDraft(selectedStrategy?.schema || {}, parameterDraft),
    [selectedStrategy?.schema, parameterDraft],
  );
  const jobs = jobsQuery.data || [];
  const progressJob = jobs.find((job) => job.id === progressJobId) || null;
  const progress = progressJob ? jobProgress(progressJob) : null;
  const progressStatus = progressJob ? jobStatus(progressJob) : "QUEUED";
  const progressFinished = isTerminal(progressStatus);

  useEffect(() => {
    if (!strategyId && strategies[0]) setStrategyId(strategies[0].id);
  }, [strategies, strategyId]);

  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(accounts[0].accountId);
    if (accountId && !accounts.some((account) => account.accountId === accountId)) {
      setAccountId(accounts[0]?.accountId || "");
    }
  }, [accounts, accountId]);

  useEffect(() => {
    if (!selectedStrategy) return;
    if (selectedStrategy.symbols.length && !selectedStrategy.symbols.includes(symbol)) {
      setSymbol(selectedStrategy.symbols[0]);
    } else if (!symbol && selectedStrategy.symbols[0]) {
      setSymbol(selectedStrategy.symbols[0]);
    }
    setParameterDraft(paramDraftFromSchema(selectedStrategy.schema, selectedStrategy.params));
  }, [selectedStrategy?.id]);

  useEffect(() => {
    if (!connectionId || !dataConnections.some((connection) => connection.connectionId === connectionId)) {
      setConnectionId(dataConnections[0]?.connectionId || "");
    }
  }, [dataConnections, connectionId]);

  useEffect(() => {
    if (!uploadId && uploadsQuery.data?.[0]) setUploadId(uploadsQuery.data[0].id);
    if (uploadId && uploadsQuery.data && !uploadsQuery.data.some((upload) => upload.id === uploadId)) {
      setUploadId(uploadsQuery.data[0]?.id || "");
    }
  }, [uploadsQuery.data, uploadId]);

  useEffect(() => {
    if (!progressJobId || !progressFinished) return;
    const timer = window.setTimeout(() => {
      setProgressJobId("");
      queryClient.invalidateQueries({ queryKey: ["backtests", userId] });
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [progressJobId, progressFinished, queryClient, userId]);

  const upload = useMutation({
    mutationFn: ({ file, symbol: uploadSymbol }: { file: File; symbol: string }) => backtestsApi.upload(file, uploadSymbol),
    onSuccess: async (result) => {
      setUploadId(result.id);
      setDataSource("OFFLINE");
      await queryClient.invalidateQueries({ queryKey: ["backtests", "uploads", userId] });
    },
  });

  const run = useMutation({
    mutationFn: () => {
      if (!selectedStrategy) throw new Error("Select a saved strategy.");
      if (!symbol.trim()) throw new Error("Choose a market symbol.");
      const capital = Number(initialCapital);
      const bars = Number(rangePoints);
      if (!Number.isFinite(capital) || capital <= 0) throw new Error("Starting capital must be greater than zero.");
      if (!Number.isInteger(bars) || bars < 1 || bars > 5000) throw new Error("Choose between 1 and 5,000 data points.");
      if (dataSource === "OFFLINE" && !uploadId) throw new Error("Upload or select a CSV dataset first.");
      if (dataSource === "ONLINE" && (!accountId || !connectionId)) throw new Error("Select an account and its market-data connection.");
      const request: BacktestRunRequest = {
        symbol: symbol.trim().toUpperCase(),
        interval: timeframe,
        initialCapital: capital,
        dataSource,
        ...(dataSource === "OFFLINE" ? { uploadId } : { accountId, dataConnectionId: connectionId }),
        rangeMode: "points",
        rangePoints: bars,
        includeTrades,
        stopLossPct: 0,
        takeProfitPct: 0,
        trailingStopLossPct: 0,
        commissionPct: 0,
        slippageBps: 0,
        spread: 0,
        barBudgetMs: 100,
        barBudgetStrikes: 5,
        batchSize: 500,
        params: parameterValidation.values,
      };
      return backtestsApi.run(selectedStrategy.id, request);
    },
    onSuccess: async (result) => {
      const queued: BacktestJobSummary = {
        id: result.jobId,
        status: result.status || "queued",
        progress: { stage: "QUEUED", message: "Waiting for a worker", pct: 0 },
      };
      setProgressJobId(result.jobId);
      onClose();
      queryClient.setQueryData(["backtests", "jobs", result.jobId, userId], queued);
      queryClient.setQueryData(["backtests", "jobs", userId], (current: unknown) => {
        const existing = Array.isArray(current) ? current as BacktestJobSummary[] : [];
        return [queued, ...existing.filter((job) => job.id !== result.jobId)].slice(0, 100);
      });
    },
  });

  const cancel = useMutation({
    mutationFn: (jobId: string) => backtestsApi.cancel(jobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backtests", "jobs", userId] }),
  });

  const canRun = Boolean(selectedStrategy && symbol.trim())
    && (dataSource === "OFFLINE" ? Boolean(uploadId) : Boolean(accountId && connectionId))
    && Object.keys(parameterValidation.errors).length === 0
    && !run.isPending
    && !upload.isPending;

  return (
    <>
      {progressJobId && (
        <div className="analysis-backtest-progress-backdrop" role="status" aria-live="polite">
          <section className="analysis-backtest-progress-dialog">
            <div className={"analysis-backtest-spinner" + (progressFinished ? " finished" : "")}>
              {progressFinished ? (["DONE", "SUCCEEDED"].includes(progressStatus) ? "✓" : "!") : null}
            </div>
            <strong>{progressFinished
              ? (["DONE", "SUCCEEDED"].includes(progressStatus) ? "Backtest complete" : progressStatus === "CANCELLED" ? "Backtest cancelled" : "Backtest failed")
              : "Backtest running"}</strong>
            <span>{progress?.message || (progressFinished ? "Your report is available in Backtest reports." : "The engine is processing your simulation.")}</span>
            <div className="analysis-backtest-progress-track"><i style={{ width: `${progress?.pct || 0}%` }} /></div>
            <div className="analysis-backtest-progress-meta"><span>{progress?.stage || "QUEUED"}</span><span>{progress?.pct || 0}%</span></div>
            {!progressFinished && <button type="button" className="quiet-button" onClick={() => cancel.mutate(progressJobId)} disabled={cancel.isPending}><Square size={12} /> Cancel backtest</button>}
          </section>
        </div>
      )}

      {open && (
        <div className="analysis-backtest-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !run.isPending && !upload.isPending) onClose();
        }}>
          <form className="analysis-backtest-dialog" role="dialog" aria-modal="true" aria-labelledby="analysis-backtest-title" onSubmit={(event) => {
            event.preventDefault();
            if (canRun) run.mutate();
          }}>
            <header className="analysis-backtest-heading">
              <div><p className="eyebrow">NEW SIMULATION</p><h2 id="analysis-backtest-title">Run backtest</h2></div>
              <button className="icon-button" type="button" aria-label="Close backtest dialog" onClick={onClose} disabled={run.isPending || upload.isPending}><X size={15} /></button>
            </header>

            <div className="analysis-backtest-grid">
              <label className="account-field">
                <span>Strategy</span>
                <select value={strategyId} onChange={(event) => setStrategyId(event.target.value)} disabled={run.isPending} required>
                  <option value="">Select strategy</option>
                  {strategies.map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.name}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Symbol</span>
                {selectedStrategy?.symbols.length ? (
                  <select value={symbol} onChange={(event) => setSymbol(event.target.value)} disabled={run.isPending} required>
                    {selectedStrategy.symbols.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                ) : (
                  <input value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} placeholder="EURUSD" disabled={run.isPending} required />
                )}
              </label>
              <label className="account-field">
                <span>Timeframe</span>
                <select value={timeframe} onChange={(event) => setTimeframe(event.target.value)} disabled={run.isPending}>
                  {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Data source</span>
                <select value={dataSource} onChange={(event) => setDataSource(event.target.value as "ONLINE" | "OFFLINE")} disabled={run.isPending}>
                  <option value="ONLINE">Online provider</option>
                  <option value="OFFLINE">CSV dataset</option>
                </select>
              </label>
              <label className="account-field">
                <span>Starting capital</span>
                <input type="number" min="1" step="any" value={initialCapital} onChange={(event) => setInitialCapital(event.target.value)} disabled={run.isPending} />
              </label>
              <label className="account-field">
                <span>Data points</span>
                <input type="number" min="1" max="5000" step="1" value={rangePoints} onChange={(event) => setRangePoints(event.target.value)} disabled={run.isPending} />
              </label>
            </div>

            {dataSource === "ONLINE" ? (
              <div className="analysis-backtest-grid">
                <label className="account-field">
                  <span>Trading account</span>
                  <select value={accountId} onChange={(event) => { setAccountId(event.target.value); setConnectionId(""); }} disabled={!accounts.length || run.isPending}>
                    {!accounts.length && <option value="">No active accounts</option>}
                    {accounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}
                  </select>
                </label>
                <label className="account-field">
                  <span>Market-data connection</span>
                  <select value={connectionId} onChange={(event) => setConnectionId(event.target.value)} disabled={!dataConnections.length || run.isPending}>
                    {!dataConnections.length && <option value="">No data connections for this account</option>}
                    {dataConnections.map((connection) => <option key={connection.connectionId} value={connection.connectionId}>{connection.connectorType} · v{connection.settingsVersion}</option>)}
                  </select>
                  <small>Credentials remain server-side and are resolved from this account-owned connection.</small>
                </label>
              </div>
            ) : (
              <div className="analysis-backtest-grid">
                <label className="account-field">
                  <span>Saved dataset</span>
                  <select value={uploadId} onChange={(event) => setUploadId(event.target.value)} disabled={run.isPending}>
                    {!uploadsQuery.data?.length && <option value="">No saved datasets</option>}
                    {uploadsQuery.data?.map((uploadItem) => <option key={uploadItem.id} value={uploadItem.id}>{uploadItem.symbol} · {uploadItem.originalname || uploadItem.id} · {uploadItem.barsCount || "?"} bars</option>)}
                  </select>
                </label>
                <label className="account-field">
                  <span>Upload CSV</span>
                  <input type="file" accept=".csv,text/csv" disabled={upload.isPending || run.isPending || !symbol.trim()} onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) upload.mutate({ file, symbol });
                    event.currentTarget.value = "";
                  }} />
                  <small>{upload.isPending ? "Uploading and validating dataset…" : "The engine validates the CSV and stores it under your user identity."}</small>
                </label>
              </div>
            )}

            {Object.keys(selectedStrategy?.schema || {}).length > 0 && (
              <section className="analysis-backtest-params">
                <strong>Strategy parameters</strong>
                <div className="runtime-parameter-grid">
                  {Object.entries(selectedStrategy?.schema || {}).map(([name, spec]) => (
                    <div className="runtime-parameter-wrap" key={name}>
                      <RuntimeParameterField name={name} spec={spec} value={parameterDraft[name]} onChange={(value) => setParameterDraft((current) => ({ ...current, [name]: value }))} />
                      {parameterValidation.errors[name] && <p className="param-error" role="alert">{parameterValidation.errors[name]}</p>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <label className="analysis-backtest-checkbox">
              <input type="checkbox" checked={includeTrades} onChange={(event) => setIncludeTrades(event.target.checked)} />
              Include trades in the saved report
            </label>

            {run.isError && <p className="analysis-error" role="alert">{toApiError(run.error).message}</p>}
            {upload.isError && <p className="analysis-error" role="alert">{toApiError(upload.error).message}</p>}
            {dataSource === "ONLINE" && !dataConnections.length && !connectionsQuery.isLoading && <p className="analysis-backtest-note"><AlertTriangle size={13} /> Add a market-data connection to the selected trading account before running an online backtest.</p>}
            <footer className="analysis-backtest-actions">
              <button type="button" className="quiet-button" onClick={onClose} disabled={run.isPending || upload.isPending}>Close</button>
              <button type="submit" className="primary-button" disabled={!canRun}>
                <Play size={13} /> {run.isPending ? "Queueing…" : "Start backtest"}
              </button>
            </footer>
          </form>
        </div>
      )}
    </>
  );
}
