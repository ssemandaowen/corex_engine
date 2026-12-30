import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Play, Square, XCircle } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import { backtestsApi, type BacktestJobSummary, type BacktestRunRequest } from "../../../core/api/backtests";
import { strategiesApi } from "../../../core/api/strategies";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { useRealtimeState } from "../../../core/realtime/state";
import { FloatingWindow } from "../../../core/ui/FloatingWindow";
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
  const [setupMinimized, setSetupMinimized] = useState(false);
  const [progressMinimized, setProgressMinimized] = useState(false);

  const strategiesQuery = useQuery({
    queryKey: ["strategies", userId],
    queryFn: strategiesApi.list,
    enabled: open,
    staleTime: 10_000,
  });
  const accountsQuery = useQuery({
    queryKey: ["accounts", userId],
    queryFn: ({ signal }) => accountsApi.list(signal),
    enabled: open,
    staleTime: 10_000,
  });
  const uploadsQuery = useQuery({
    queryKey: ["backtests", "uploads", userId],
    queryFn: backtestsApi.uploads,
    enabled: open && dataSource === "OFFLINE",
    staleTime: 10_000,
  });
  const realtimeStatus = useRealtimeState((state) => state.status);
  const jobsQuery = useQuery({
    queryKey: ["backtests", "jobs", userId],
    queryFn: backtestsApi.jobs,
    enabled: open || Boolean(progressJobId),
    staleTime: 10_000,
    refetchInterval: (query) => {
      if (realtimeStatus === "connected") return false;
      const current = (query.state.data || []) as BacktestJobSummary[];
      return current.some((job) => !isTerminal(jobStatus(job))) ? 5000 : false;
    },
  });
  const connectionsQuery = useQuery({
    queryKey: ["accounts", "connections", accountId, userId],
    queryFn: () => accountsApi.connections(accountId),
    enabled: open && dataSource === "ONLINE" && Boolean(accountId),
    staleTime: 10_000,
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
  const progressSucceeded = ["DONE", "SUCCEEDED"].includes(progressStatus);

  useEffect(() => {
    if (open) setSetupMinimized(false);
  }, [open]);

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
    if (uploadId && uploadsQuery.data && !uploadsQuery.data.some((uploadItem) => uploadItem.id === uploadId)) {
      setUploadId(uploadsQuery.data[0]?.id || "");
    }
  }, [uploadsQuery.data, uploadId]);

  useEffect(() => {
    if (!progressJobId || !progressFinished) return;
    const timer = window.setTimeout(() => {
      setProgressJobId("");
      void queryClient.invalidateQueries({ queryKey: ["backtests", userId] });
    }, 2200);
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
      setProgressMinimized(false);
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
      <FloatingWindow
        open={Boolean(progressJobId)}
        title={progressFinished
          ? (progressSucceeded ? "Backtest complete" : progressStatus === "CANCELLED" ? "Backtest cancelled" : "Backtest failed")
          : "Backtest running"}
        subtitle={progress?.stage || "QUEUED"}
        width={420}
        initialX={typeof window !== "undefined" ? Math.max(16, window.innerWidth - 450) : 480}
        initialY={72}
        minimized={progressMinimized}
        onMinimizeChange={setProgressMinimized}
        onClose={() => setProgressJobId("")}
        canClose
      >
        <div className="grid gap-3" role="status" aria-live="polite">
          <div className="flex items-center gap-2.5">
            {progressFinished ? (
              progressSucceeded ? (
                <CheckCircle2 size={18} className="text-[var(--cx-good)] shrink-0" />
              ) : (
                <XCircle size={18} className="text-[var(--cx-bad)] shrink-0" />
              )
            ) : (
              <span className="w-4 h-4 rounded-full border-2 border-[var(--cx-accent)] border-t-transparent animate-spin shrink-0" />
            )}
            <p className="m-0 text-[12.5px] text-[var(--cx-text)]">
              {progress?.message || (progressFinished ? "Your report is available in Backtest reports." : "The engine is processing your simulation.")}
            </p>
          </div>

          <div className="h-2 rounded-full bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                progressFinished && !progressSucceeded ? "bg-[var(--cx-bad)]" : "bg-[var(--cx-accent)]"
              }`}
              style={{ width: `${progress?.pct || 0}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11.5px] font-mono text-[var(--cx-text-muted)]">
            <span>{progress?.stage || "QUEUED"}</span>
            <span>{progress?.pct || 0}%</span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {!progressFinished && (
              <button
                type="button"
                className="cx-btn-danger text-[11.5px] py-1.5 px-3"
                onClick={() => cancel.mutate(progressJobId)}
                disabled={cancel.isPending}
              >
                <Square size={12} /> Cancel backtest
              </button>
            )}
            {progressFinished && (
              <button type="button" className="cx-btn-ghost text-[11.5px] py-1 px-3" onClick={() => setProgressJobId("")}>
                Dismiss
              </button>
            )}
          </div>
        </div>
      </FloatingWindow>

      <FloatingWindow
        open={open}
        title="Run backtest"
        subtitle="New simulation · drag to reposition"
        width={680}
        initialY={64}
        minimized={setupMinimized}
        onMinimizeChange={setSetupMinimized}
        onClose={onClose}
        canClose={!run.isPending && !upload.isPending}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canRun) run.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Strategy</span>
              <select
                className="cx-select"
                value={strategyId}
                onChange={(event) => setStrategyId(event.target.value)}
                disabled={run.isPending}
                required
              >
                <option value="">Select strategy</option>
                {strategies.map((strategy) => (
                  <option key={strategy.id} value={strategy.id}>{strategy.name}</option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Symbol</span>
              {selectedStrategy?.symbols.length ? (
                <select
                  className="cx-select font-mono"
                  value={symbol}
                  onChange={(event) => setSymbol(event.target.value)}
                  disabled={run.isPending}
                  required
                >
                  {selectedStrategy.symbols.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              ) : (
                <input
                  className="cx-input font-mono"
                  value={symbol}
                  onChange={(event) => setSymbol(event.target.value.toUpperCase())}
                  placeholder="EURUSD"
                  disabled={run.isPending}
                  required
                />
              )}
            </label>

            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Timeframe</span>
              <select
                className="cx-select font-mono"
                value={timeframe}
                onChange={(event) => setTimeframe(event.target.value)}
                disabled={run.isPending}
              >
                {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Data source</span>
              <select
                className="cx-select"
                value={dataSource}
                onChange={(event) => setDataSource(event.target.value as "ONLINE" | "OFFLINE")}
                disabled={run.isPending}
              >
                <option value="ONLINE">Online provider</option>
                <option value="OFFLINE">CSV dataset</option>
              </select>
            </label>

            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Starting capital</span>
              <input
                className="cx-input font-mono"
                type="number"
                min="1"
                step="any"
                value={initialCapital}
                onChange={(event) => setInitialCapital(event.target.value)}
                disabled={run.isPending}
              />
            </label>

            <label className="grid gap-1 text-[11.5px]">
              <span className="font-medium text-[var(--cx-text-secondary)]">Data points</span>
              <input
                className="cx-input font-mono"
                type="number"
                min="1"
                max="5000"
                step="1"
                value={rangePoints}
                onChange={(event) => setRangePoints(event.target.value)}
                disabled={run.isPending}
              />
            </label>
          </div>

          {dataSource === "ONLINE" ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--cx-border)]">
              <label className="grid gap-1 text-[11.5px]">
                <span className="font-medium text-[var(--cx-text-secondary)]">Trading account</span>
                <select
                  className="cx-select"
                  value={accountId}
                  onChange={(event) => { setAccountId(event.target.value); setConnectionId(""); }}
                  disabled={!accounts.length || run.isPending}
                >
                  {!accounts.length && <option value="">No active accounts</option>}
                  {accounts.map((account) => (
                    <option key={account.accountId} value={account.accountId}>
                      {account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-[11.5px]">
                <span className="font-medium text-[var(--cx-text-secondary)]">Market-data connection</span>
                <select
                  className="cx-select"
                  value={connectionId}
                  onChange={(event) => setConnectionId(event.target.value)}
                  disabled={!dataConnections.length || run.isPending}
                >
                  {!dataConnections.length && <option value="">No data connections for this account</option>}
                  {dataConnections.map((connection) => (
                    <option key={connection.connectionId} value={connection.connectionId}>
                      {connection.connectorType} · v{connection.settingsVersion}
                    </option>
                  ))}
                </select>
                <small className="text-[10.5px] text-[var(--cx-text-muted)]">
                  Credentials stay server-side on this account connection.
                </small>
              </label>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--cx-border)]">
              <label className="grid gap-1 text-[11.5px]">
                <span className="font-medium text-[var(--cx-text-secondary)]">Saved dataset</span>
                <select
                  className="cx-select"
                  value={uploadId}
                  onChange={(event) => setUploadId(event.target.value)}
                  disabled={run.isPending}
                >
                  {!uploadsQuery.data?.length && <option value="">No saved datasets</option>}
                  {uploadsQuery.data?.map((uploadItem) => (
                    <option key={uploadItem.id} value={uploadItem.id}>
                      {uploadItem.symbol} · {uploadItem.originalname || uploadItem.id} · {uploadItem.barsCount || "?"} bars
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-[11.5px]">
                <span className="font-medium text-[var(--cx-text-secondary)]">Upload CSV</span>
                <input
                  className="cx-input py-1.5 text-[11.5px]"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={upload.isPending || run.isPending || !symbol.trim()}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) upload.mutate({ file, symbol });
                    event.currentTarget.value = "";
                  }}
                />
                <small className="text-[10.5px] text-[var(--cx-text-muted)]">
                  {upload.isPending ? "Uploading and validating dataset…" : "Validated and stored under your identity."}
                </small>
              </label>
            </div>
          )}

          {Object.keys(selectedStrategy?.schema || {}).length > 0 && (
            <section className="grid gap-2.5 pt-2 border-t border-[var(--cx-border)]">
              <strong className="text-[12px] font-semibold text-[var(--cx-text)]">Strategy parameters</strong>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(selectedStrategy?.schema || {}).map(([name, spec]) => (
                  <div className="grid gap-1" key={name}>
                    <RuntimeParameterField
                      name={name}
                      spec={spec}
                      value={parameterDraft[name]}
                      onChange={(value) => setParameterDraft((current) => ({ ...current, [name]: value }))}
                    />
                    {parameterValidation.errors[name] && (
                      <p className="text-[11px] text-[var(--cx-bad)] m-0" role="alert">
                        {parameterValidation.errors[name]}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          <label className="flex items-center gap-2 text-[12px] text-[var(--cx-text-secondary)]">
            <input
              type="checkbox"
              checked={includeTrades}
              onChange={(event) => setIncludeTrades(event.target.checked)}
            />
            Include trades in the saved report
          </label>

          {run.isError && (
            <p className="text-[12px] text-[var(--cx-bad)] m-0 px-3 py-2 rounded-md border border-[var(--cx-bad)]/35 bg-[var(--cx-bad-soft)]" role="alert">
              {toApiError(run.error).message}
            </p>
          )}
          {upload.isError && (
            <p className="text-[12px] text-[var(--cx-bad)] m-0 px-3 py-2 rounded-md border border-[var(--cx-bad)]/35 bg-[var(--cx-bad-soft)]" role="alert">
              {toApiError(upload.error).message}
            </p>
          )}
          {dataSource === "ONLINE" && !dataConnections.length && !connectionsQuery.isLoading && (
            <p className="flex items-center gap-2 text-[11.5px] text-[var(--cx-warn)] m-0 px-3 py-2 rounded-md border border-[var(--cx-warn)]/35 bg-[var(--cx-warn-soft)]">
              <AlertTriangle size={13} className="shrink-0" />
              Add a market-data connection to the selected trading account before running an online backtest.
            </p>
          )}

          <footer className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cx-border)]">
            <button
              type="button"
              className="cx-btn-ghost"
              onClick={onClose}
              disabled={run.isPending || upload.isPending}
            >
              Close
            </button>
            <button type="submit" className="cx-btn-primary" disabled={!canRun}>
              <Play size={13} /> {run.isPending ? "Queueing…" : "Start backtest"}
            </button>
          </footer>
        </form>
      </FloatingWindow>
    </>
  );
}
