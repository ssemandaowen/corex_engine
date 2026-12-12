import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Briefcase,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock3,
  FileText,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Play,
} from "lucide-react";
import { runtimesApi } from "../../../core/api/runtimes";
import { backtestsApi } from "../../../core/api/backtests";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { EMPTY_CANDLES, useRealtimeState } from "../../../core/realtime/state";
import type { MarketCandle } from "../../../core/realtime/state";
import type { RealtimeMessage } from "../../../core/realtime/client";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { BacktestLauncher } from "./BacktestLauncher";
import { AreaLine, PriceChart, Sparkline } from "./analysisCharts";
import "./analysis.css";

type ModeFilter = "ALL" | "PAPER" | "LIVE";
type DockTab = "activity" | "reports";
type SideTab = "details" | "plots" | "metrics";

/* ───────────────────────── helpers ───────────────────────── */

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function eventRuntimeId(event: RealtimeMessage) {
  const payload = record(event.payload);
  return String(event.meta?.runtimeId || payload.runtimeId || "");
}

function matchesRuntime(event: RealtimeMessage, runtime: RuntimeSummary) {
  const payload = record(event.payload);
  const runtimeId = eventRuntimeId(event);
  const strategyId = String(event.meta?.strategyId || payload.strategyId || "");
  if (runtimeId) return runtimeId === runtime.runtimeId;
  if (strategyId) {
    const expected = String(runtime.strategyId || "").toLowerCase();
    const incoming = strategyId.toLowerCase();
    const nameSuffix = `::${String(runtime.strategyName || "").toLowerCase()}`;
    return incoming === expected || (nameSuffix.length > 2 && incoming.endsWith(nameSuffix));
  }
  const type = event.type.toUpperCase();
  const symbol = String(payload.symbol || "").toUpperCase();
  if (type.startsWith("STRATEGY_") && symbol && symbol === runtime.symbol.toUpperCase()) return true;
  // Keep account/system diagnostics visible in the runtime activity stream even
  // when the server event is not attributable to one specific runtime.
  return ["SYSTEM_LOG", "SYSTEM_ERROR", "WORKER_STATE", "MARKET_LOST"].includes(type);
}

function eventTime(event: RealtimeMessage) {
  const value = Number(event.meta?.ts || record(event.payload).timestamp || 0);
  return value > 0 ? new Date(value).toLocaleTimeString() : "Just now";
}

function eventDescription(event: RealtimeMessage) {
  const payload = record(event.payload);
  const value = payload.message || payload.reason || payload.status || payload.symbol || payload.signal || payload.runtimeId;
  return value == null ? "Server event received" : String(value).slice(0, 180);
}

function runtimeState(runtime: RuntimeSummary) {
  return String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
}

function statusTone(status: string) {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED"].includes(value)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

function formatUptime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${value % 60}s` : `${value}s`;
}

function numericMetrics(event: RealtimeMessage) {
  const payload = record(event.payload);
  const nested = record(payload.metrics);
  const source = Object.keys(nested).length ? nested : payload;
  return Object.entries(source).filter(([key, value]) =>
    typeof value === "number" && Number.isFinite(value)
    && !["ts", "timestamp", "time", "uptimeSeconds"].includes(key),
  ) as Array<[string, number]>;
}

function toMillis(raw: unknown) {
  const value = Number(raw);
  return value > 0 && value < 1_000_000_000_000 ? value * 1000 : value;
}

function fmtNum(value: unknown, digits = 4) {
  if (value == null || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";
}

function signTone(value: unknown) {
  const number = Number(value);
  return number > 0 ? "good" : number < 0 ? "bad" : "";
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

/* One shared 1-second clock so only the uptime labels re-render, not the whole page. */
const clockListeners = new Set<() => void>();
let clockTimer: number | undefined;
let clockSnapshot = Date.now();

function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (clockTimer === undefined) {
    clockSnapshot = Date.now();
    clockTimer = window.setInterval(() => {
      clockSnapshot = Date.now();
      clockListeners.forEach((notify) => notify());
    }, 1000);
  }
  return () => {
    clockListeners.delete(listener);
    if (!clockListeners.size && clockTimer !== undefined) {
      window.clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}

const getClock = () => clockSnapshot;

function Uptime({ since }: { since: number }) {
  const now = useSyncExternalStore(subscribeClock, getClock);
  return <>{formatUptime(Math.max(0, Math.floor((now - since) / 1000)))}</>;
}

/* Layout preferences survive reloads; storage can be unavailable, so every access is guarded. */
function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(`corex.analysis.${key}`);
      return raw == null ? initial : JSON.parse(raw) as T;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(`corex.analysis.${key}`, JSON.stringify(value));
    } catch {
      /* storage unavailable: preference just won't persist */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

/* Drag (or use arrow keys on) a pane edge. Dragging toward the pane's far side grows it. */
function ResizeHandle({ axis, value, min, max, label, onChange }: {
  axis: "x" | "y";
  value: number;
  min: number;
  max: number;
  label: string;
  onChange: (next: number) => void;
}) {
  const startRef = useRef<{ pos: number; value: number } | null>(null);
  const [active, setActive] = useState(false);
  const growKey = axis === "x" ? "ArrowLeft" : "ArrowUp";
  const shrinkKey = axis === "x" ? "ArrowRight" : "ArrowDown";
  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`analysis-resizer ${axis} ${active ? "active" : ""}`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        startRef.current = { pos: axis === "x" ? event.clientX : event.clientY, value };
        setActive(true);
      }}
      onPointerMove={(event) => {
        if (!startRef.current) return;
        const pos = axis === "x" ? event.clientX : event.clientY;
        onChange(clamp(startRef.current.value - (pos - startRef.current.pos), min, max));
      }}
      onPointerUp={() => { startRef.current = null; setActive(false); }}
      onPointerCancel={() => { startRef.current = null; setActive(false); }}
      onKeyDown={(event) => {
        if (event.key === growKey) { event.preventDefault(); onChange(clamp(value + 24, min, max)); }
        if (event.key === shrinkKey) { event.preventDefault(); onChange(clamp(value - 24, min, max)); }
      }}
    />
  );
}

/* ───────────────────────── small views ───────────────────────── */

function KV({ label, value, tone, title }: { label: string; value: string; tone?: string; title?: string }) {
  return <div><dt>{label}</dt><dd className={tone} title={title}>{value}</dd></div>;
}

function SparkRow({ label, values, hint }: { label: string; values: number[]; hint?: string }) {
  return (
    <li className="analysis-spark-row" title={hint}>
      <div><span>{label.replaceAll("_", " ")}</span><small>{values.length} points</small></div>
      <Sparkline values={values} />
      <strong>{fmtNum(values[values.length - 1], 6)}</strong>
    </li>
  );
}

function RuntimeRow({ runtime, selected, onSelect }: { runtime: RuntimeSummary; selected: boolean; onSelect: () => void }) {
  const state = runtimeState(runtime);
  return (
    <button type="button" role="option" aria-selected={selected} className={`analysis-wl-row ${selected ? "selected" : ""}`} onClick={onSelect}>
      <i className={`analysis-wl-dot ${statusTone(state)}`} title={state} />
      <span className="analysis-wl-main">
        <strong>{runtime.symbol}<em className={`analysis-mode ${runtime.mode.toLowerCase()}`}>{runtime.mode}</em></strong>
        <span>{runtime.strategyName}</span>
      </span>
      <span className="analysis-wl-side">
        <span><Uptime since={runtime.startedAt} /></span>
        <span>{runtime.dataDelivery.processedTicks.toLocaleString()} ticks</span>
      </span>
    </button>
  );
}

function ReportDetail({ reportId }: { reportId: string }) {
  const userId = useSession((state) => state.user?.id ?? null);
  const [tradePage, setTradePage] = useState(0);
  const reportQuery = useQuery({
    queryKey: ["backtests", "report", reportId, userId],
    queryFn: () => backtestsApi.get(reportId),
    enabled: Boolean(reportId),
  });
  useEffect(() => setTradePage(0), [reportId]);
  const report = record(reportQuery.data);
  const meta = record(report.meta);
  const summary = Object.keys(record(report.metrics)).length
    ? record(report.metrics)
    : Object.keys(record(report.summary)).length
      ? record(report.summary)
      : record(report.performanceRaw);
  const metrics = Object.entries(summary).filter(([, value]) =>
    ["string", "number", "boolean"].includes(typeof value),
  );
  const equity = (Array.isArray(report.equityCurve) ? report.equityCurve : []).flatMap((raw) => {
    const point = record(raw);
    const time = toMillis(point.time);
    const value = Number(point.equity);
    return Number.isFinite(time) && Number.isFinite(value) ? [value] : [];
  });
  const trades = (Array.isArray(report.trades) ? report.trades : []).map(record);
  const tradePageSize = 12;
  const tradePageCount = Math.max(1, Math.ceil(trades.length / tradePageSize));
  const visibleTrades = trades.slice(tradePage * tradePageSize, (tradePage + 1) * tradePageSize);
  const tradeStart = trades.length ? tradePage * tradePageSize + 1 : 0;
  const tradeEnd = Math.min((tradePage + 1) * tradePageSize, trades.length);
  const tradeTotal = Number(report.totalTradesCount ?? summary.totalTrades ?? trades.length);
  const tradeOutcomes = trades.reduce<{ wins: number; losses: number; breakeven: number; unclassified: number }>((counts, trade) => {
    const rawPnl = trade.netProfit ?? trade.profit;
    const pnl = Number(rawPnl);
    if (rawPnl == null || !Number.isFinite(pnl)) counts.unclassified += 1;
    else if (pnl === 0) counts.breakeven += 1;
    else if (pnl > 0) counts.wins += 1;
    else counts.losses += 1;
    return counts;
  }, { wins: 0, losses: 0, breakeven: 0, unclassified: 0 });
  const tradeOutcomeMax = Math.max(1, ...Object.values(tradeOutcomes));
  const tradeTimeMillis = (value: unknown) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? toMillis(numeric) : Date.parse(String(value ?? ""));
  };
  const formatTradeTime = (value: unknown) => {
    const time = tradeTimeMillis(value);
    return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : "—";
  };
  const formatTradeDuration = (entry: unknown, exit: unknown) => {
    const start = tradeTimeMillis(entry);
    const end = tradeTimeMillis(exit);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end < start) return "—";
    const minutes = Math.floor((end - start) / 60_000);
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  };
  if (reportQuery.isLoading) return <p className="analysis-note">Loading report details…</p>;
  if (reportQuery.isError) return <p className="analysis-note analysis-error">{toApiError(reportQuery.error).message}</p>;
  return (
    <div className="analysis-report">
      <div className="analysis-report-head">
        <strong>{String(meta.strategyName || "Backtest report")}</strong>
        <span>{[meta.symbol, meta.timeframe].filter(Boolean).join(" · ")}</span>
        <span className="status-tag good">Saved report</span>
      </div>
      {metrics.length ? (
        <dl className="analysis-stat-grid">
          {metrics.slice(0, 12).map(([key, value]) => (
            <div key={key}><dt>{key.replaceAll(/([A-Z])/g, " $1")}</dt><dd>{typeof value === "number" ? fmtNum(value) : String(value)}</dd></div>
          ))}
        </dl>
      ) : <p className="analysis-note">This report has no summary metrics.</p>}
      <div className="analysis-report-visuals">
        <section className="analysis-equity-section">
          <h4>Equity curve <small>{equity.length ? `${equity.length} verified points` : ""}</small></h4>
          {equity.length ? <AreaLine values={equity} /> : <p className="analysis-note">This report does not contain an equity curve.</p>}
        </section>
        <section className="analysis-outcomes-section">
          <h4>Trade outcomes <small>{trades.length ? `${trades.length} trades in this report snapshot` : "No trade outcomes"}</small></h4>
          {trades.length ? (
            <div className="analysis-outcomes" role="img" aria-label={`${tradeOutcomes.wins} winning, ${tradeOutcomes.losses} losing, ${tradeOutcomes.breakeven} breakeven and ${tradeOutcomes.unclassified} unclassified trades`}>
              {([
                { key: "wins", label: "Wins", count: tradeOutcomes.wins, tone: "win" },
                { key: "losses", label: "Losses", count: tradeOutcomes.losses, tone: "loss" },
                { key: "breakeven", label: "Breakeven", count: tradeOutcomes.breakeven, tone: "flat" },
                { key: "unclassified", label: "No P&L", count: tradeOutcomes.unclassified, tone: "unknown" },
              ]).map((item) => (
                <div className="analysis-outcome-row" key={item.key}>
                  <span>{item.label}</span>
                  <div className="analysis-outcome-track"><i className={item.tone} style={{ width: `${(item.count / tradeOutcomeMax) * 100}%` }} /></div>
                  <strong>{item.count}</strong>
                </div>
              ))}
            </div>
          ) : <p className="analysis-note">No trades are available to classify.</p>}
          {report.tradesTruncated === true && <p className="analysis-note">Outcome counts reflect only the trades included in this report snapshot.</p>}
        </section>
      </div>
      <section className="analysis-trades-section">
          <h4>Trades <small>{trades.length ? `showing ${tradeStart}–${tradeEnd} of ${tradeTotal.toLocaleString()}` : "0 recorded"}</small></h4>
          {trades.length ? (
            <>
              <div className="analysis-trades-scroll">
                <table className="analysis-table analysis-trades-table">
                  <thead>
                    <tr>
                      <th>Trade ID</th><th>Symbol</th><th>Side</th><th>Entry time</th><th>Exit time</th>
                      <th className="num">Entry</th><th className="num">Exit</th><th className="num">Size</th>
                      <th className="num">Gross P&amp;L</th><th className="num">Fees</th><th className="num">Net P&amp;L</th>
                      <th title="Elapsed time from entry to exit">Hold time</th><th>Exit reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTrades.map((trade, index) => {
                      const profit = trade.netProfit ?? trade.profit ?? 0;
                      const grossProfit = trade.grossProfit ?? trade.profitBeforeFees;
                      const commission = trade.commission ?? trade.commissionPaid;
                      const tradeId = trade.id || trade.tradeId || "—";
                      return (
                        <tr key={String(tradeId === "—" ? tradePage * tradePageSize + index : tradeId)}>
                          <td title={String(tradeId)}>{String(tradeId)}</td>
                          <td>{String(trade.symbol || meta.symbol || "—")}</td>
                          <td>{String(trade.side || trade.direction || "—").toUpperCase()}</td>
                          <td><time>{formatTradeTime(trade.entryTime)}</time></td>
                          <td><time>{formatTradeTime(trade.exitTime)}</time></td>
                          <td className="num">{fmtNum(trade.entryPrice)}</td>
                          <td className="num">{fmtNum(trade.exitPrice)}</td>
                          <td className="num">{fmtNum(trade.quantity)}</td>
                          <td className={`num ${signTone(grossProfit)}`}>{fmtNum(grossProfit)}</td>
                          <td className="num">{commission == null ? "—" : fmtNum(commission)}</td>
                          <td className={`num ${signTone(profit)}`}>{fmtNum(profit)}</td>
                          <td>{formatTradeDuration(trade.entryTime, trade.exitTime)}</td>
                          <td>{String(trade.exitReason || trade.reason || "—")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="analysis-trades-pagination">
                <span>Page {tradePage + 1} of {tradePageCount}</span>
                <div>
                  <button type="button" className="quiet-button" disabled={tradePage === 0} onClick={() => setTradePage((page) => Math.max(0, page - 1))}>Previous</button>
                  <button type="button" className="quiet-button" disabled={tradePage >= tradePageCount - 1} onClick={() => setTradePage((page) => Math.min(tradePageCount - 1, page + 1))}>Next</button>
                </div>
              </div>
            </>
          ) : <p className="analysis-note">No trades in this report.</p>}
          {report.tradesTruncated === true && <p className="analysis-note">This report snapshot stores {trades.length} of at least {tradeTotal} trades. The full trade ledger is not available in this report payload.</p>}
        </section>
      <details className="analysis-report-raw">
        <summary>Report metadata</summary>
        <pre>{JSON.stringify(meta, null, 2)}</pre>
      </details>
    </div>
  );
}

/* ───────────────────────── page ───────────────────────── */

export default function AnalysisPage() {
  const userId = useSession((state) => state.user?.id ?? null);
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<ModeFilter>("ALL");
  const [selectedRuntimeId, setSelectedRuntimeId] = useState(searchParams.get("runtimeId") || "");
  const [selectedReportId, setSelectedReportId] = useState("");
  const [dockTab, setDockTab] = useState<DockTab>("activity");
  const [sideTab, setSideTab] = useState<SideTab>("details");
  const [backtestOpen, setBacktestOpen] = useState(false);
  const [dockMaximized, setDockMaximized] = useState(false);

  const [sideOpen, setSideOpen] = usePersistentState("sideOpen", true);
  const [sideWidth, setSideWidth] = usePersistentState("sideWidth", 340);
  const [runtimesOpen, setRuntimesOpen] = usePersistentState("runtimesOpen", true);
  // Keep the lower workspace visible on entry; a previously collapsed dock
  // must not make the page appear to have lost its lower content.
  const [dockOpen, setDockOpen] = useState(true);
  const [dockHeight, setDockHeight] = usePersistentState("dockHeight", 320);
  const sideW = clamp(Number(sideWidth) || 340, 260, 560);
  const dockH = clamp(Number(dockHeight) || 320, 280, 640);

  const runtimesQuery = useQuery({
    queryKey: ["runtimes", userId],
    queryFn: runtimesApi.list,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const reportsQuery = useQuery({
    queryKey: ["backtests", userId],
    queryFn: backtestsApi.list,
    enabled: dockTab === "reports" && dockOpen,
  });
  const activity = useRealtimeState((state) => state.activity);

  const runtimes = runtimesQuery.data || [];
  const modeCounts = useMemo(() => ({
    ALL: runtimes.length,
    PAPER: runtimes.filter((runtime) => runtime.mode.toUpperCase() === "PAPER").length,
    LIVE: runtimes.filter((runtime) => runtime.mode.toUpperCase() === "LIVE").length,
  }), [runtimes]);
  const runningCount = runtimes.filter((runtime) => ["ACTIVE", "RUNNING", "WARMING_UP"].includes(runtimeState(runtime))).length;
  const filteredRuntimes = useMemo(
    () => mode === "ALL" ? runtimes : runtimes.filter((runtime) => runtime.mode.toUpperCase() === mode),
    [mode, runtimes],
  );
  const selectedRuntime = filteredRuntimes.find((runtime) => runtime.runtimeId === selectedRuntimeId)
    || filteredRuntimes[0]
    || null;
  const selectedIndex = selectedRuntime ? filteredRuntimes.findIndex((runtime) => runtime.runtimeId === selectedRuntime.runtimeId) : -1;

  const runtimeTelemetry = useRealtimeState((state) => selectedRuntime ? state.runtimeTelemetry[selectedRuntime.runtimeId] : undefined);
  const marketCandles = useRealtimeState((state) => selectedRuntime
    ? state.marketCandles[selectedRuntime.symbol.toUpperCase()] || EMPTY_CANDLES
    : EMPTY_CANDLES);
  const runtimeChartQuery = useQuery({
    queryKey: ["runtimes", "telemetry", selectedRuntime?.runtimeId, userId],
    queryFn: () => runtimesApi.telemetry(selectedRuntime!.strategyId, selectedRuntime!.symbol),
    enabled: Boolean(selectedRuntime),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // Reconcile chart history periodically so a missed WebSocket interval
    // does not leave the live chart permanently behind.
    refetchInterval: selectedRuntime ? 15_000 : false,
    refetchIntervalInBackground: false,
  });
  const chartCandles = useMemo(() => {
    const byTime = new Map<number, MarketCandle>();
    const rawCandles = Array.isArray(runtimeChartQuery.data?.candles) ? runtimeChartQuery.data.candles : [];
    for (const raw of rawCandles) {
      const candle = record(raw);
      const time = toMillis(candle.time);
      const values = [Number(candle.open), Number(candle.high), Number(candle.low), Number(candle.close)];
      if (!Number.isFinite(time) || !values.every(Number.isFinite)) continue;
      byTime.set(time, {
        symbol: selectedRuntime?.symbol || "",
        time,
        open: values[0],
        high: values[1],
        low: values[2],
        close: values[3],
        volume: Number(candle.volume || 0),
      });
    }
    for (const candle of marketCandles) byTime.set(candle.time, candle);
    return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-500);
  }, [runtimeChartQuery.data, marketCandles, selectedRuntime?.symbol]);
  const chartTelemetry = record(runtimeChartQuery.data);
  const timeframe = String(chartTelemetry.timeframe || "");

  const runtimeEvents = useMemo(
    () => selectedRuntime
      ? activity.filter((event) => matchesRuntime(event, selectedRuntime)).slice(0, 60)
      : [],
    [activity, selectedRuntime],
  );

  const metricSeries = useMemo(() => {
    const events = (runtimeTelemetry?.metrics || []).slice().reverse();
    const keys = [...new Set(events.flatMap((event) => numericMetrics(event).map(([key]) => key)))].slice(0, 8);
    return keys.map((key) => ({
      key,
      values: events
        .map((event) => numericMetrics(event).find(([name]) => name === key)?.[1])
        .filter((value): value is number => typeof value === "number"),
    }));
  }, [runtimeTelemetry?.metrics]);

  const strategyPlots = useMemo(() => {
    const seriesByName = new Map<string, Array<{ time: number; value: number }>>();
    const marks: Array<{ time: number; name: string; message: string }> = [];
    for (const event of (runtimeTelemetry?.plots || []).slice().reverse()) {
      if (event.type !== "STRATEGY_PLOT_UPDATE") continue;
      const payload = record(event.payload);
      for (const [name, rawPoints] of Object.entries(record(payload.series))) {
        if (!Array.isArray(rawPoints)) continue;
        const points = rawPoints.flatMap((raw) => {
          const point = record(raw);
          const time = Number(point.time);
          const value = Number(point.value);
          return Number.isFinite(time) && Number.isFinite(value) ? [{ time, value }] : [];
        });
        if (points.length) {
          seriesByName.set(name, [...(seriesByName.get(name) || []), ...points].slice(-300));
        }
      }
      if (Array.isArray(payload.marks)) {
        for (const rawMark of payload.marks) {
          const mark = record(rawMark);
          const time = Number(mark.time);
          if (Number.isFinite(time)) {
            marks.push({ time, name: String(mark.name || "Mark"), message: String(mark.message || "") });
          }
        }
      }
    }
    return {
      series: Array.from(seriesByName, ([name, points]) => ({ name, points })),
      marks: marks.slice(-12).reverse(),
    };
  }, [runtimeTelemetry?.plots]);
  const reports = reportsQuery.data || [];

  useEffect(() => {
    const requested = searchParams.get("runtimeId");
    if (requested) setSelectedRuntimeId(requested);
  }, [searchParams]);

  useEffect(() => {
    if (filteredRuntimes.some((runtime) => runtime.runtimeId === selectedRuntimeId)) return;
    const requestedRuntimeId = searchParams.get("runtimeId");
    if (requestedRuntimeId === selectedRuntimeId && (runtimesQuery.isLoading || runtimesQuery.isFetching)) return;
    setSelectedRuntimeId(filteredRuntimes[0]?.runtimeId || "");
  }, [filteredRuntimes, selectedRuntimeId, searchParams, runtimesQuery.isLoading, runtimesQuery.isFetching]);

  useEffect(() => {
    if (reportsQuery.isLoading || !reports.length) return;
    if (!reports.some((report) => report.id === selectedReportId)) {
      setSelectedReportId(reports[0]?.id || "");
    }
  }, [reports, reportsQuery.isLoading, selectedReportId]);

  const step = (direction: -1 | 1) => {
    if (!filteredRuntimes.length) return;
    const next = (selectedIndex + direction + filteredRuntimes.length) % filteredRuntimes.length;
    setSelectedRuntimeId(filteredRuntimes[next].runtimeId);
  };

  const openDockTab = (tab: DockTab) => { setDockTab(tab); setDockOpen(true); };
  const state = selectedRuntime ? runtimeState(selectedRuntime) : "";
  const unrealized = chartTelemetry.unrealizedPnl;

  return (
    <section
      className={`analysis-shell ${sideOpen ? "" : "side-closed"}`}
      style={{ "--side-w": `${sideW}px` } as CSSProperties}
    >
      {/* ── toolbar: identity + live stats on the left, actions on the right ── */}
      <header className="analysis-toolbar">
        <div className="analysis-toolbar-id">
          {selectedRuntime ? (
            <>
              <div className="analysis-stepper">
                <button type="button" className="icon-button" onClick={() => step(-1)} disabled={filteredRuntimes.length < 2} title="Previous runtime" aria-label="Previous runtime"><ChevronLeft size={15} /></button>
                <button type="button" className="icon-button" onClick={() => step(1)} disabled={filteredRuntimes.length < 2} title="Next runtime" aria-label="Next runtime"><ChevronRight size={15} /></button>
              </div>
              <strong className="analysis-symbol">{selectedRuntime.symbol}</strong>
              {timeframe && <span className="analysis-tf">{timeframe}</span>}
              <span className="analysis-strategy-name" title={selectedRuntime.runtimeId}>{selectedRuntime.strategyName.replace(/&#x([0-9a-f]+);/gi, (match, code) => { const point = Number.parseInt(code, 16); return point <= 0x10ffff ? String.fromCodePoint(point) : match; }).replace(/&#([0-9]+);/g, (match, code) => { const point = Number.parseInt(code, 10); return point <= 0x10ffff ? String.fromCodePoint(point) : match; })}</span>
              <em className={`analysis-mode ${selectedRuntime.mode.toLowerCase()}`}>{selectedRuntime.mode}</em>
              <span className={`status-tag ${statusTone(state)}`}>{state}</span>
              <span className="analysis-stat"><Clock3 size={12} /> <Uptime since={selectedRuntime.startedAt} /></span>
              <span className="analysis-stat" title={`Position: ${String(chartTelemetry.position || "—")}`} aria-label={`Position: ${String(chartTelemetry.position || "—")}`}><Briefcase size={12} /> {String(chartTelemetry.position || "—")}</span>
              <span className={`analysis-stat ${signTone(unrealized)}`} title={`Unrealized P&L: ${fmtNum(unrealized)}`} aria-label={`Unrealized P&L: ${fmtNum(unrealized)}`}><ChartNoAxesCombined size={12} /> {fmtNum(unrealized)}</span>
              {selectedRuntime.dataDelivery.failedTicks > 0 && (
                <span className="status-tag bad" title="Ticks the engine failed to deliver to this runtime">{selectedRuntime.dataDelivery.failedTicks.toLocaleString()} failed ticks</span>
              )}
            </>
          ) : (
            <strong className="analysis-title">Analysis</strong>
          )}
        </div>
        <div className="analysis-toolbar-actions">
          <button
            type="button"
            className="icon-button"
            onClick={() => setSideOpen((open) => !open)}
            title={sideOpen ? "Hide inspector" : "Show inspector"}
            aria-label={sideOpen ? "Hide inspector" : "Show inspector"}
            aria-pressed={sideOpen}
          >
            {sideOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
          <button className="primary-button analysis-start-backtest" type="button" onClick={() => setBacktestOpen(true)}>
            <Play size={12} /> New backtest
          </button>
        </div>
      </header>

      {/* ── workspace: chart stage + inspector ── */}
      <div className="analysis-body">
        <div className="analysis-stage">
          {selectedRuntime ? (
            <PriceChart
              candles={chartCandles}
              marks={strategyPlots.marks}
              title={`${selectedRuntime.symbol}${timeframe ? ` · ${timeframe}` : ""}`}
              loading={runtimeChartQuery.isFetching}
              notice={runtimeChartQuery.isError ? "Chart snapshot unavailable. Showing live candles only." : undefined}
            />
          ) : (
            <div className="analysis-empty">
              <Activity size={24} />
              <strong>{runtimesQuery.isLoading ? "Loading runtimes…" : "No runtime selected"}</strong>
              <p>Pick a runtime from the list on the right to see its candles, plots and activity as the engine emits them.</p>
            </div>
          )}
        </div>

        {sideOpen && (
          <aside className="analysis-side" aria-label="Runtime inspector">
            <ResizeHandle axis="x" value={sideW} min={260} max={560} label="Resize inspector" onChange={setSideWidth} />

            <section className="analysis-side-section">
              <button type="button" className="analysis-section-head" aria-expanded={runtimesOpen} onClick={() => setRuntimesOpen((open) => !open)}>
                <ChevronDown size={14} className={`chev ${runtimesOpen ? "" : "closed"}`} />
                <strong>Runtimes</strong>
                <span>{filteredRuntimes.length}{runningCount ? ` · ${runningCount} running` : ""}</span>
              </button>
              {runtimesOpen && (
                <>
                  <div className="analysis-segmented" role="tablist" aria-label="Runtime mode">
                    {(["ALL", "PAPER", "LIVE"] as ModeFilter[]).map((value) => (
                      <button key={value} type="button" role="tab" aria-selected={mode === value} className={mode === value ? "active" : ""} onClick={() => setMode(value)}>
                        {value === "ALL" ? "All" : value[0] + value.slice(1).toLowerCase()} <span>{modeCounts[value]}</span>
                      </button>
                    ))}
                  </div>
                  <div className="analysis-watchlist" role="listbox" aria-label="Runtimes">
                    {runtimesQuery.isLoading && <p className="analysis-note">Loading registered runtimes…</p>}
                    {runtimesQuery.isError && <p className="analysis-note analysis-error">{toApiError(runtimesQuery.error).message}</p>}
                    {!runtimesQuery.isLoading && !runtimesQuery.isError && !filteredRuntimes.length && (
                      mode === "LIVE" ? (
                        <p className="analysis-note"><AlertTriangle size={13} /> LIVE execution is gated. The engine rejects LIVE starts until its live-execution capability is enabled, so no live runtime is shown.</p>
                      ) : (
                        <p className="analysis-note">No matching runtime. Start a PAPER strategy from <Link to="/strategies">Strategies</Link> and it will appear here.</p>
                      )
                    )}
                    {filteredRuntimes.map((runtime) => (
                      <RuntimeRow key={runtime.runtimeId} runtime={runtime} selected={selectedRuntime?.runtimeId === runtime.runtimeId} onSelect={() => setSelectedRuntimeId(runtime.runtimeId)} />
                    ))}
                  </div>
                </>
              )}
            </section>

            <section className="analysis-side-section grow">
              <div className="analysis-tabs" role="tablist" aria-label="Inspector">
                <button type="button" role="tab" aria-selected={sideTab === "details"} className={sideTab === "details" ? "active" : ""} onClick={() => setSideTab("details")}>Details</button>
                <button type="button" role="tab" aria-selected={sideTab === "plots"} className={sideTab === "plots" ? "active" : ""} onClick={() => setSideTab("plots")}>Plots <span>{strategyPlots.series.length}</span></button>
                <button type="button" role="tab" aria-selected={sideTab === "metrics"} className={sideTab === "metrics" ? "active" : ""} onClick={() => setSideTab("metrics")}>Metrics <span>{metricSeries.length}</span></button>
              </div>
              <div className="analysis-side-body">
                {!selectedRuntime && <p className="analysis-note">Select a runtime to inspect it.</p>}

                {selectedRuntime && sideTab === "details" && (
                  <>
                    <h4 className="analysis-group-title">Runtime</h4>
                    <dl className="analysis-kv">
                      <KV label="Strategy" value={selectedRuntime.strategyName} />
                      <KV label="Symbol" value={selectedRuntime.symbol} />
                      <KV label="Timeframe" value={timeframe || "—"} />
                      <KV label="Mode" value={selectedRuntime.mode} />
                      <KV label="Status" value={state} tone={statusTone(state)} />
                      <KV label="Account" value={selectedRuntime.accountId ? selectedRuntime.accountId.slice(0, 10) : "No account binding"} title={selectedRuntime.accountId || undefined} />
                      <KV label="Runtime ID" value={selectedRuntime.runtimeId.length > 18 ? `${selectedRuntime.runtimeId.slice(0, 18)}…` : selectedRuntime.runtimeId} title={selectedRuntime.runtimeId} />
                    </dl>
                    <h4 className="analysis-group-title">Position</h4>
                    <dl className="analysis-kv">
                      <KV label="Position" value={String(chartTelemetry.position || "—")} />
                      <KV label="Last price" value={fmtNum(chartTelemetry.lastPrice, 6)} />
                      <KV label="Unrealized P&L" value={fmtNum(unrealized)} tone={signTone(unrealized)} />
                    </dl>
                    <h4 className="analysis-group-title">Data delivery</h4>
                    <dl className="analysis-kv">
                      <KV label="Ticks received" value={selectedRuntime.dataDelivery.receivedTicks.toLocaleString()} />
                      <KV label="Ticks processed" value={selectedRuntime.dataDelivery.processedTicks.toLocaleString()} />
                      <KV label="Delivery failures" value={selectedRuntime.dataDelivery.failedTicks.toLocaleString()} tone={selectedRuntime.dataDelivery.failedTicks > 0 ? "bad" : ""} />
                    </dl>
                  </>
                )}

                {selectedRuntime && sideTab === "plots" && (
                  <>
                    {strategyPlots.series.length ? (
                      <ul className="analysis-spark-list">
                        {strategyPlots.series.map((series) => (
                          <SparkRow
                            key={series.name}
                            label={series.name}
                            values={series.points.map((point) => point.value)}
                            hint={`Updated ${new Date(series.points[series.points.length - 1].time).toLocaleTimeString()}`}
                          />
                        ))}
                      </ul>
                    ) : <p className="analysis-note">No strategy plot series have arrived for this runtime in the current session.</p>}
                    {strategyPlots.marks.length > 0 && (
                      <>
                        <h4 className="analysis-group-title">Recent marks <small>also drawn on the chart</small></h4>
                        <table className="analysis-table compact">
                          <tbody>
                            {strategyPlots.marks.map((mark, index) => (
                              <tr key={`${mark.time}-${mark.name}-${index}`}>
                                <td><time>{new Date(mark.time).toLocaleTimeString()}</time></td>
                                <td className="strong">{mark.name}</td>
                                <td>{mark.message}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </>
                    )}
                  </>
                )}

                {selectedRuntime && sideTab === "metrics" && (
                  metricSeries.length ? (
                    <ul className="analysis-spark-list">
                      {metricSeries.map(({ key, values }) => <SparkRow key={key} label={key} values={values} hint="Samples from this session" />)}
                    </ul>
                  ) : <p className="analysis-note">Metric trends appear when the engine emits STRATEGY_METRICS_TICK events for this runtime. Market candles come from a separate stream and are never inferred from strategy events.</p>
                )}
              </div>
            </section>
          </aside>
        )}
      </div>

      <BacktestLauncher
        open={backtestOpen}
        onClose={() => setBacktestOpen(false)}
      />

      {/* ── bottom dock: activity + backtest reports ── */}
      <section
        className={`analysis-dock ${dockOpen ? "" : "collapsed"} ${dockMaximized ? "maximized" : ""}`}
        style={dockOpen && !dockMaximized ? { height: dockH } : undefined}
      >
        {dockOpen && !dockMaximized && <ResizeHandle axis="y" value={dockH} min={120} max={640} label="Resize bottom panel" onChange={setDockHeight} />}
        <div className="analysis-tabs dock-tabs" role="tablist" aria-label="Bottom panel">
          <button type="button" role="tab" aria-selected={dockTab === "activity"} className={dockTab === "activity" ? "active" : ""} onClick={() => openDockTab("activity")}>
            <Activity size={13} /> Activity <span>{runtimeEvents.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={dockTab === "reports"} className={dockTab === "reports" ? "active" : ""} onClick={() => openDockTab("reports")}>
            <FileText size={13} /> Backtest reports <span>{reportsQuery.data ? reports.length : "—"}</span>
          </button>
          <span className="spacer" />
          <button type="button" className="icon-button analysis-dock-max" title={dockMaximized ? "Restore panel" : "Maximize panel"} aria-label={dockMaximized ? "Restore panel" : "Maximize panel"} onClick={() => { setDockMaximized((value) => !value); setDockOpen(true); }}>
            {dockMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button type="button" className="icon-button" title={dockOpen ? "Collapse panel" : "Expand panel"} aria-label={dockOpen ? "Collapse panel" : "Expand panel"} aria-expanded={dockOpen} onClick={() => { setDockOpen((open) => !open); setDockMaximized(false); }}>
            {dockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>

        {dockOpen && (
          <div className="analysis-dock-body">
            {dockTab === "activity" ? (
              runtimeEvents.length ? (
                <table className="analysis-table">
                  <thead><tr><th>Time</th><th>Event</th><th>Detail</th></tr></thead>
                  <tbody>
                    {runtimeEvents.map((event, index) => (
                      <tr key={event.meta?.eventId || index}>
                        <td><time>{eventTime(event)}</time></td>
                        <td className="strong">{event.type.replaceAll("_", " ")}</td>
                        <td>{eventDescription(event)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="analysis-note"><Activity size={13} /> Listening for live runtime events…</p>
            ) : (
              <div className="analysis-reports">
                <div className="analysis-report-list">
                  {reportsQuery.isLoading && <p className="analysis-note">Loading saved reports…</p>}
                  {reportsQuery.isError && <p className="analysis-note analysis-error">{toApiError(reportsQuery.error).message}</p>}
                  {!reportsQuery.isLoading && !reports.length && <p className="analysis-note">No saved backtest reports were returned by the engine.</p>}
                  {reports.map((report) => (
                    <button type="button" key={report.id} className={`analysis-report-row ${selectedReportId === report.id ? "active" : ""}`} onClick={() => setSelectedReportId(report.id)}>
                      <strong>{report.strategyName || report.strategyId || "Backtest"}</strong>
                      <span>{[report.symbol, report.timeframe].filter(Boolean).join(" · ")}</span>
                      <small>{new Date(report.timestamp).toLocaleString()}</small>
                    </button>
                  ))}
                </div>
                <div className="analysis-report-detail">
                  {selectedReportId ? <ReportDetail reportId={selectedReportId} /> : <p className="analysis-note">Select a saved report to inspect its summary.</p>}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </section>
  );
}