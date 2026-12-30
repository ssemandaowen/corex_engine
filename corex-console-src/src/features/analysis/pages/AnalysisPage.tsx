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
  Download,
  Eye,
  EyeOff,
  FileText,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Settings2,
} from "lucide-react";
import { runtimesApi } from "../../../core/api/runtimes";
import { backtestsApi } from "../../../core/api/backtests";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { EMPTY_CANDLES, EMPTY_TICKS, useRealtimeState } from "../../../core/realtime/state";
import type { MarketCandle } from "../../../core/realtime/state";
import type { RealtimeMessage } from "../../../core/realtime/client";
import { http, toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { BacktestLauncher } from "./BacktestLauncher";
import { AreaLine, PriceChart, Sparkline } from "./analysisCharts";
import { PlotSettingsPopover } from "../components/PlotSettingsPopover";
import {
  defaultPlotSettings,
  extractStrategyPlots,
  type PlotSeriesSettings,
} from "../lib/strategyPlots";

type ModeFilter = "ALL" | "PAPER" | "LIVE";
type DockTab = "activity" | "reports";
type SideTab = "details" | "plots" | "metrics";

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

function statusTone(status: string): "good" | "bad" | "warn" | "neutral" {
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

function timeframeToMs(tf: string): number {
  const clean = tf.trim().toLowerCase();
  const match = /^(\d+)([smhdw])$/.exec(clean);
  if (!match) return 60_000;
  const n = Number(match[1]);
  const unit = match[2];
  if (unit === "s") return n * 1_000;
  if (unit === "m") return n * 60_000;
  if (unit === "h") return n * 3_600_000;
  if (unit === "d") return n * 86_400_000;
  if (unit === "w") return n * 604_800_000;
  return 60_000;
}

function fmtNum(value: unknown, digits = 4) {
  if (value == null || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString(undefined, { maximumFractionDigits: digits }) : "—";
}

function signTone(value: unknown) {
  const number = Number(value);
  return number > 0 ? "text-[var(--cx-good)]" : number < 0 ? "text-[var(--cx-bad)]" : "";
}

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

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
      // Storage unavailable
    }
  }, [key, value]);
  return [value, setValue] as const;
}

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
      data-active={String(active)}
      className={axis === "x" ? "cx-resizer-x" : "cx-resizer-y"}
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

function KV({ label, value, toneClass, title }: { label: string; value: string; toneClass?: string; title?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-[var(--cx-border)]/60 text-[12px]">
      <dt className="text-[var(--cx-text-muted)]">{label}</dt>
      <dd className={`m-0 font-medium font-mono text-right truncate ${toneClass || "text-[var(--cx-text)]"}`} title={title}>{value}</dd>
    </div>
  );
}

function SparkRow({ label, values, hint }: { label: string; values: number[]; hint?: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2 border-b border-[var(--cx-border)]/60 text-[11.5px]" title={hint}>
      <div className="min-w-0">
        <span className="block font-medium text-[var(--cx-text)] truncate">{label.replaceAll("_", " ")}</span>
        <small className="text-[10.5px] text-[var(--cx-text-muted)]">{values.length} pts</small>
      </div>
      <Sparkline values={values} />
      <strong className="font-mono text-[var(--cx-text)] shrink-0">{fmtNum(values[values.length - 1], 5)}</strong>
    </li>
  );
}

function RuntimeRow({ runtime, selected, onSelect }: { runtime: RuntimeSummary; selected: boolean; onSelect: () => void }) {
  const state = runtimeState(runtime);
  const dotTone = statusTone(state);
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md border text-left transition-colors ${
        selected
          ? "bg-[var(--cx-bg-active)] border-[var(--cx-accent)]/45"
          : "bg-transparent border-transparent hover:bg-[var(--cx-bg-hover)]"
      }`}
    >
      <i
        className={`w-2 h-2 rounded-full shrink-0 ${
          dotTone === "good" ? "bg-[var(--cx-good)]" : dotTone === "bad" ? "bg-[var(--cx-bad)]" : dotTone === "warn" ? "bg-[var(--cx-warn)]" : "bg-[var(--cx-text-muted)]"
        }`}
        title={state}
      />
      <span className="min-w-0 flex-1 grid">
        <strong className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--cx-text)]">
          <span>{runtime.symbol}</span>
          <em className="not-italic px-1 py-0.2 rounded text-[9.5px] font-mono bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] text-[var(--cx-text-secondary)]">
            {runtime.mode}
          </em>
        </strong>
        <span className="text-[11px] text-[var(--cx-text-muted)] truncate">{runtime.strategyName}</span>
      </span>
      <span className="text-right font-mono text-[10.5px] text-[var(--cx-text-muted)] grid shrink-0">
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
  const drawdown = useMemo(() => {
    if (Array.isArray(report.drawdownCurve)) {
      return report.drawdownCurve.flatMap((raw) => {
        if (typeof raw === "number" && Number.isFinite(raw)) return [raw];
        const point = record(raw);
        const value = Number(point.drawdownPct ?? point.drawdown ?? point.value);
        return Number.isFinite(value) ? [value] : [];
      });
    }
    if (Array.isArray(report.equityCurve)) {
      return report.equityCurve.flatMap((raw) => {
        const point = record(raw);
        const value = Number(point.drawdownPct ?? point.drawdown);
        return Number.isFinite(value) ? [value] : [];
      });
    }
    return [];
  }, [report.drawdownCurve, report.equityCurve]);
  const artifacts = useMemo(() => {
    if (!Array.isArray(report.artifacts)) return [];
    return report.artifacts.map(record).filter((a) => typeof a.url === "string" || typeof a.href === "string" || typeof a.path === "string");
  }, [report.artifacts]);
  const trades = (Array.isArray(report.trades) ? report.trades : []).map(record);
  const tradePageSize = 12;
  const tradePageCount = Math.max(1, Math.ceil(trades.length / tradePageSize));
  const visibleTrades = trades.slice(tradePage * tradePageSize, (tradePage + 1) * tradePageSize);
  const tradeStart = trades.length ? tradePage * tradePageSize + 1 : 0;
  const tradeEnd = Math.min((tradePage + 1) * tradePageSize, trades.length);
  const tradeTotal = Number(report.totalTradesCount ?? summary.totalTrades ?? trades.length);

  const triggerBlobDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    if (!reportQuery.data) return;
    triggerBlobDownload(`backtest-${reportId}.json`, JSON.stringify(reportQuery.data, null, 2), "application/json");
  };

  const exportTradesCsv = () => {
    if (!trades.length) return;
    const headers = ["TradeId", "Symbol", "Side", "EntryTime", "ExitTime", "EntryPrice", "ExitPrice", "Quantity", "GrossProfit", "Commission", "NetProfit", "Reason"];
    const escapeCell = (value: unknown) => {
      const str = value == null ? "" : String(value);
      return /[",\n]/.test(str) ? `"${str.replaceAll('"', '""')}"` : str;
    };
    const rows = trades.map((trade) => [
      trade.id ?? trade.tradeId ?? "",
      trade.symbol ?? meta.symbol ?? "",
      trade.side ?? trade.direction ?? "",
      trade.entryTime ?? "",
      trade.exitTime ?? "",
      trade.entryPrice ?? "",
      trade.exitPrice ?? "",
      trade.quantity ?? "",
      trade.grossProfit ?? trade.profitBeforeFees ?? "",
      trade.commission ?? trade.commissionPaid ?? "",
      trade.netProfit ?? trade.profit ?? "",
      trade.exitReason ?? trade.reason ?? "",
    ].map(escapeCell).join(","));
    triggerBlobDownload(`backtest-${reportId}-trades.csv`, [headers.join(","), ...rows].join("\n"), "text/csv;charset=utf-8");
  };

  const downloadArtifact = async (rawUrl: string, name: string) => {
    const response = await http.get(rawUrl, { responseType: "blob" });
    const url = URL.createObjectURL(response.data as Blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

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

  if (reportQuery.isLoading) return <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Loading report details…</p>;
  if (reportQuery.isError) return <p className="text-[12px] text-[var(--cx-bad)] m-0">{toApiError(reportQuery.error).message}</p>;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[var(--cx-border)]">
        <div className="flex flex-wrap items-center gap-2.5">
          <strong className="text-[14px] text-[var(--cx-text)]">{String(meta.strategyName || "Backtest report")}</strong>
          <span className="text-[12px] text-[var(--cx-text-muted)] font-mono">{[meta.symbol, meta.timeframe].filter(Boolean).join(" · ")}</span>
          <span className="cx-status-badge" data-tone="good">Saved report</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="cx-btn-secondary py-1 px-2.5 text-[11px]" onClick={exportJson} disabled={!reportQuery.data}>
            <Download size={12} /> JSON
          </button>
          <button type="button" className="cx-btn-secondary py-1 px-2.5 text-[11px]" onClick={exportTradesCsv} disabled={!trades.length}>
            <Download size={12} /> Trades CSV ({trades.length})
          </button>
          {artifacts.map((artifact, idx) => {
            const url = String(artifact.url || artifact.href || artifact.path);
            const label = String(artifact.name || artifact.filename || `Artifact ${idx + 1}`);
            return (
              <button
                key={`${url}-${idx}`}
                type="button"
                className="cx-btn-ghost py-1 px-2.5 text-[11px]"
                onClick={() => void downloadArtifact(url, label)}
              >
                <Download size={12} /> {label}
              </button>
            );
          })}
        </div>
      </div>

      {metrics.length ? (
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 m-0">
          {metrics.slice(0, 12).map(([key, value]) => (
            <div key={key} className="p-2.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
              <dt className="text-[10.5px] uppercase tracking-wider text-[var(--cx-text-muted)] truncate">
                {key.replaceAll(/([A-Z])/g, " $1")}
              </dt>
              <dd className="m-0 mt-1 text-[13px] font-mono font-semibold text-[var(--cx-text)]">
                {typeof value === "number" ? fmtNum(value) : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : <p className="text-[12px] text-[var(--cx-text-muted)] m-0">This report has no summary metrics.</p>}

      <div className={`grid grid-cols-1 gap-4 ${drawdown.length ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        <section className="grid gap-2">
          <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0">
            Equity curve <small className="font-normal text-[var(--cx-text-muted)]">{equity.length ? `${equity.length} verified points` : ""}</small>
          </h4>
          {equity.length ? <AreaLine values={equity} /> : <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No equity curve in report.</p>}
        </section>

        {drawdown.length > 0 && (
          <section className="grid gap-2">
            <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0">
              Drawdown curve <small className="font-normal text-[var(--cx-text-muted)]">{drawdown.length} pts</small>
            </h4>
            <AreaLine values={drawdown} />
          </section>
        )}

        <section className="grid gap-2">
          <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0">
            Trade outcomes <small className="font-normal text-[var(--cx-text-muted)]">{trades.length ? `${trades.length} in snapshot` : "None"}</small>
          </h4>
          {trades.length ? (
            <div className="p-3 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] grid gap-2">
              {[
                { key: "wins", label: "Wins", count: tradeOutcomes.wins, bar: "bg-[var(--cx-good)]" },
                { key: "losses", label: "Losses", count: tradeOutcomes.losses, bar: "bg-[var(--cx-bad)]" },
                { key: "breakeven", label: "Breakeven", count: tradeOutcomes.breakeven, bar: "bg-[var(--cx-text-muted)]" },
                { key: "unclassified", label: "No P&L", count: tradeOutcomes.unclassified, bar: "bg-[var(--cx-warn)]" },
              ].map((item) => (
                <div className="grid grid-cols-[80px_1fr_36px] items-center gap-2 text-[11.5px]" key={item.key}>
                  <span className="text-[var(--cx-text-secondary)]">{item.label}</span>
                  <div className="h-2 rounded-full bg-[var(--cx-bg-elevated)] overflow-hidden">
                    <div className={`h-full rounded-full ${item.bar}`} style={{ width: `${(item.count / tradeOutcomeMax) * 100}%` }} />
                  </div>
                  <strong className="text-right font-mono text-[var(--cx-text)]">{item.count}</strong>
                </div>
              ))}
            </div>
          ) : <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No trades available to classify.</p>}
        </section>
      </div>

      <section className="grid gap-2">
        <h4 className="text-[12.5px] font-semibold text-[var(--cx-text)] m-0">
          Trades <small className="font-normal text-[var(--cx-text-muted)]">{trades.length ? `showing ${tradeStart}–${tradeEnd} of ${tradeTotal.toLocaleString()}` : "0 recorded"}</small>
        </h4>
        {trades.length ? (
          <>
            <div className="overflow-x-auto border border-[var(--cx-border)] rounded-md">
              <table className="w-full border-collapse text-[11.5px]">
                <thead>
                  <tr className="border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-left text-[var(--cx-text-muted)]">
                    <th className="py-2 px-2.5 font-medium">Trade ID</th>
                    <th className="py-2 px-2.5 font-medium">Symbol</th>
                    <th className="py-2 px-2.5 font-medium">Side</th>
                    <th className="py-2 px-2.5 font-medium">Entry time</th>
                    <th className="py-2 px-2.5 font-medium">Exit time</th>
                    <th className="py-2 px-2.5 font-medium text-right">Entry</th>
                    <th className="py-2 px-2.5 font-medium text-right">Exit</th>
                    <th className="py-2 px-2.5 font-medium text-right">Size</th>
                    <th className="py-2 px-2.5 font-medium text-right">Gross P&amp;L</th>
                    <th className="py-2 px-2.5 font-medium text-right">Fees</th>
                    <th className="py-2 px-2.5 font-medium text-right">Net P&amp;L</th>
                    <th className="py-2 px-2.5 font-medium">Hold</th>
                    <th className="py-2 px-2.5 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--cx-border)]">
                  {visibleTrades.map((trade, index) => {
                    const profit = trade.netProfit ?? trade.profit ?? 0;
                    const grossProfit = trade.grossProfit ?? trade.profitBeforeFees;
                    const commission = trade.commission ?? trade.commissionPaid;
                    const tradeId = trade.id || trade.tradeId || "—";
                    return (
                      <tr key={String(tradeId === "—" ? tradePage * tradePageSize + index : tradeId)} className="hover:bg-[var(--cx-bg-hover)]">
                        <td className="py-1.5 px-2.5 font-mono truncate max-w-[110px]" title={String(tradeId)}>{String(tradeId)}</td>
                        <td className="py-1.5 px-2.5 font-mono">{String(trade.symbol || meta.symbol || "—")}</td>
                        <td className="py-1.5 px-2.5">{String(trade.side || trade.direction || "—").toUpperCase()}</td>
                        <td className="py-1.5 px-2.5 font-mono whitespace-nowrap"><time>{formatTradeTime(trade.entryTime)}</time></td>
                        <td className="py-1.5 px-2.5 font-mono whitespace-nowrap"><time>{formatTradeTime(trade.exitTime)}</time></td>
                        <td className="py-1.5 px-2.5 font-mono text-right">{fmtNum(trade.entryPrice)}</td>
                        <td className="py-1.5 px-2.5 font-mono text-right">{fmtNum(trade.exitPrice)}</td>
                        <td className="py-1.5 px-2.5 font-mono text-right">{fmtNum(trade.quantity)}</td>
                        <td className={`py-1.5 px-2.5 font-mono text-right ${signTone(grossProfit)}`}>{fmtNum(grossProfit)}</td>
                        <td className="py-1.5 px-2.5 font-mono text-right">{commission == null ? "—" : fmtNum(commission)}</td>
                        <td className={`py-1.5 px-2.5 font-mono text-right font-semibold ${signTone(profit)}`}>{fmtNum(profit)}</td>
                        <td className="py-1.5 px-2.5 font-mono whitespace-nowrap">{formatTradeDuration(trade.entryTime, trade.exitTime)}</td>
                        <td className="py-1.5 px-2.5 text-[var(--cx-text-muted)]">{String(trade.exitReason || trade.reason || "—")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-[11.5px] text-[var(--cx-text-muted)]">
              <span>Page {tradePage + 1} of {tradePageCount}</span>
              <div className="flex items-center gap-2">
                <button type="button" className="cx-btn-ghost py-1 px-2.5" disabled={tradePage === 0} onClick={() => setTradePage((page) => Math.max(0, page - 1))}>Previous</button>
                <button type="button" className="cx-btn-ghost py-1 px-2.5" disabled={tradePage >= tradePageCount - 1} onClick={() => setTradePage((page) => Math.min(tradePageCount - 1, page + 1))}>Next</button>
              </div>
            </div>
          </>
        ) : <p className="text-[12px] text-[var(--cx-text-muted)] m-0">No trades in this report.</p>}
      </section>

      <details className="rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] p-2.5 text-[11.5px]">
        <summary className="cursor-pointer font-medium text-[var(--cx-text-secondary)]">Report metadata</summary>
        <pre className="mt-2 mb-0 text-[11px] font-mono text-[var(--cx-text-muted)] overflow-x-auto">{JSON.stringify(meta, null, 2)}</pre>
      </details>
    </div>
  );
}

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
  const [editingPlotName, setEditingPlotName] = useState<string | null>(null);

  const [sideOpen, setSideOpen] = usePersistentState("sideOpen", true);
  const [sideWidth, setSideWidth] = usePersistentState("sideWidth", 340);
  const [runtimesOpen, setRuntimesOpen] = usePersistentState("runtimesOpen", true);
  const [dockOpen, setDockOpen] = usePersistentState("dockOpen", true);
  const [dockHeight, setDockHeight] = usePersistentState("dockHeight", 280);
  const [plotPrefsByStrategy, setPlotPrefsByStrategy] = usePersistentState<Record<string, Record<string, PlotSeriesSettings>>>("plotSettings", {});
  const sideW = clamp(Number(sideWidth) || 340, 260, 560);
  const dockH = clamp(Number(dockHeight) || 280, 140, 640);

  const runtimesQuery = useQuery({
    queryKey: ["runtimes", userId],
    queryFn: runtimesApi.list,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const reportsQuery = useQuery({
    queryKey: ["backtests", userId],
    queryFn: backtestsApi.list,
    enabled: dockTab === "reports" && dockOpen,
  });

  const activity = useRealtimeState((state) => state.activity);
  const realtimeStatus = useRealtimeState((state) => state.status);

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

  const symbolUpper = selectedRuntime ? selectedRuntime.symbol.toUpperCase() : "";
  const runtimeTelemetry = useRealtimeState((state) => selectedRuntime ? state.runtimeTelemetry[selectedRuntime.runtimeId] : undefined);
  const marketCandles = useRealtimeState((state) => symbolUpper ? state.marketCandles[symbolUpper] || EMPTY_CANDLES : EMPTY_CANDLES);
  const marketTicks = useRealtimeState((state) => symbolUpper ? state.marketTicks[symbolUpper] || EMPTY_TICKS : EMPTY_TICKS);
  const lastMarketUpdateAt = useRealtimeState((state) => symbolUpper ? state.lastMarketUpdateAt[symbolUpper] ?? null : null);

  const runtimeChartQuery = useQuery({
    queryKey: ["runtimes", "telemetry", selectedRuntime?.runtimeId, userId],
    queryFn: () => runtimesApi.telemetry(selectedRuntime!.strategyId, selectedRuntime!.symbol),
    enabled: Boolean(selectedRuntime),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const chartTelemetry = record(runtimeChartQuery.data);
  const marketDataSource = record(chartTelemetry.marketDataSource);
  const candleSource = typeof chartTelemetry.candleSource === "string" ? chartTelemetry.candleSource : "";
  const timeframe = String(marketDataSource.timeframe || chartTelemetry.timeframe || "1m");
  const tfMs = timeframeToMs(timeframe);
  const marketSourceLabel = useMemo(() => {
    const connector = typeof marketDataSource.connectorType === "string" ? marketDataSource.connectorType : "";
    const sourceId = typeof marketDataSource.sourceId === "string" ? marketDataSource.sourceId : "";
    const parts = [connector || sourceId, candleSource].filter(Boolean);
    return parts.join(" · ");
  }, [marketDataSource.connectorType, marketDataSource.sourceId, candleSource]);

  // Clear stale buffered WS plot deltas on runtime switch and rehydrate fresh snapshot on WS reconnect
  const prevRuntimeIdRef = useRef<string>("");
  const prevRealtimeStatusRef = useRef<string>(realtimeStatus);
  const refetchTelemetry = runtimeChartQuery.refetch;
  useEffect(() => {
    const curId = selectedRuntime?.runtimeId || "";
    const prevId = prevRuntimeIdRef.current;
    if (prevId && prevId !== curId) {
      useRealtimeState.getState().clearRuntimeTelemetry(prevId);
    }
    prevRuntimeIdRef.current = curId;
  }, [selectedRuntime?.runtimeId, selectedRuntime?.symbol]);

  useEffect(() => {
    const prevStatus = prevRealtimeStatusRef.current;
    prevRealtimeStatusRef.current = realtimeStatus;
    if (
      selectedRuntime?.runtimeId
      && realtimeStatus === "connected"
      && (prevStatus === "reconnecting" || prevStatus === "offline")
    ) {
      useRealtimeState.getState().clearRuntimeTelemetry(selectedRuntime.runtimeId);
      void refetchTelemetry();
    }
  }, [realtimeStatus, selectedRuntime?.runtimeId, refetchTelemetry]);

  // Merge authoritative historical candles, activeCandle, live DATA_CANDLE updates, and timeframe-bucketed DATA_TICK updates
  const chartCandles = useMemo(() => {
    const byTime = new Map<number, MarketCandle>();
    const ingestCandle = (raw: unknown) => {
      const candle = record(raw);
      const time = toMillis(candle.time ?? candle.timestamp ?? candle.ts);
      const values = [Number(candle.open), Number(candle.high), Number(candle.low), Number(candle.close)];
      if (!Number.isFinite(time) || !values.every(Number.isFinite)) return;
      byTime.set(time, {
        symbol: symbolUpper,
        time,
        open: values[0],
        high: values[1],
        low: values[2],
        close: values[3],
        volume: Number(candle.volume || 0),
      });
    };
    const rawCandles = Array.isArray(runtimeChartQuery.data?.candles) ? runtimeChartQuery.data.candles : [];
    for (const raw of rawCandles) ingestCandle(raw);
    if (chartTelemetry.activeCandle) ingestCandle(chartTelemetry.activeCandle);
    for (const candle of marketCandles) {
      byTime.set(candle.time, candle);
    }
    for (const tick of marketTicks) {
      const bucket = Math.floor(tick.time / tfMs) * tfMs;
      const existing = byTime.get(bucket);
      if (existing) {
        byTime.set(bucket, {
          ...existing,
          high: Math.max(existing.high, tick.price),
          low: Math.min(existing.low, tick.price),
          close: tick.price,
          volume: existing.volume + tick.volume,
        });
      } else {
        byTime.set(bucket, {
          symbol: symbolUpper,
          time: bucket,
          open: tick.price,
          high: tick.price,
          low: tick.price,
          close: tick.price,
          volume: tick.volume,
        });
      }
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-1000);
  }, [runtimeChartQuery.data, chartTelemetry.activeCandle, marketCandles, marketTicks, symbolUpper, tfMs]);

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

  const strategyPlots = useMemo(
    () => extractStrategyPlots(chartTelemetry, runtimeTelemetry?.plots || [], selectedRuntime?.runtimeId),
    [chartTelemetry, runtimeTelemetry?.plots, selectedRuntime?.runtimeId],
  );

  const strategyPrefsKey = selectedRuntime?.strategyId || "default";
  const resolvedPlotSettings = useMemo(() => {
    const saved = plotPrefsByStrategy[strategyPrefsKey] || {};
    const out: Record<string, PlotSeriesSettings> = {};
    strategyPlots.series.forEach((series, index) => {
      out[series.name] = {
        ...defaultPlotSettings(series, index),
        ...(saved[series.name] || {}),
      };
    });
    return out;
  }, [plotPrefsByStrategy, strategyPrefsKey, strategyPlots.series]);

  const updatePlotSettings = (name: string, patch: Partial<PlotSeriesSettings>) => {
    const idx = Math.max(0, strategyPlots.series.findIndex((s) => s.name === name));
    const series = strategyPlots.series[idx] || { name, points: [] };
    const base = resolvedPlotSettings[name] || defaultPlotSettings(series, idx);
    setPlotPrefsByStrategy((current) => ({
      ...current,
      [strategyPrefsKey]: {
        ...(current[strategyPrefsKey] || {}),
        [name]: { ...base, ...patch },
      },
    }));
  };

  const togglePlotVisibility = (name: string) => {
    const current = resolvedPlotSettings[name];
    updatePlotSettings(name, { visible: current ? !current.visible : false });
  };

  const resetPlotSettings = (name: string) => {
    setPlotPrefsByStrategy((current) => {
      const nextStrategyPrefs = { ...(current[strategyPrefsKey] || {}) };
      delete nextStrategyPrefs[name];
      return { ...current, [strategyPrefsKey]: nextStrategyPrefs };
    });
  };

  useEffect(() => {
    setEditingPlotName(null);
  }, [selectedRuntime?.runtimeId]);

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
      className="cx-analysis-shell"
      style={{
        "--cx-analysis-side-w": `${sideW}px`,
        "--cx-analysis-dock-h": `${dockH}px`,
      } as CSSProperties}
    >
      {/* ── Toolbar ── */}
      <header className="flex items-center justify-between gap-3 px-3.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-surface)] min-w-0 overflow-hidden">
        <div className="flex items-center gap-2.5 min-w-0 overflow-x-auto">
          {selectedRuntime ? (
            <>
              <div className="flex items-center gap-0.5 shrink-0">
                <button type="button" className="cx-icon-btn w-7 h-7" onClick={() => step(-1)} disabled={filteredRuntimes.length < 2} title="Previous runtime" aria-label="Previous runtime">
                  <ChevronLeft size={15} />
                </button>
                <button type="button" className="cx-icon-btn w-7 h-7" onClick={() => step(1)} disabled={filteredRuntimes.length < 2} title="Next runtime" aria-label="Next runtime">
                  <ChevronRight size={15} />
                </button>
              </div>
              <strong className="text-[14px] font-semibold font-mono text-[var(--cx-text)] shrink-0">{selectedRuntime.symbol}</strong>
              {timeframe && <span className="cx-status-badge font-mono shrink-0">{timeframe}</span>}
              {marketSourceLabel && (
                <span className="cx-status-badge font-mono shrink-0" title={`Market data source: ${marketSourceLabel}`}>
                  {marketSourceLabel}
                </span>
              )}
              <span className="text-[12px] text-[var(--cx-text-secondary)] truncate" title={selectedRuntime.runtimeId}>
                {selectedRuntime.strategyName}
              </span>
              <span className="cx-status-badge shrink-0">{selectedRuntime.mode}</span>
              <span className="cx-status-badge shrink-0" data-tone={statusTone(state)}>{state}</span>
              <span className="hidden lg:inline-flex items-center gap-1 text-[11.5px] font-mono text-[var(--cx-text-muted)] shrink-0">
                <Clock3 size={12} /> <Uptime since={selectedRuntime.startedAt} />
              </span>
              <span className="hidden md:inline-flex items-center gap-1 text-[11.5px] font-mono text-[var(--cx-text-secondary)] shrink-0" title={`Position: ${String(chartTelemetry.position || "—")}`}>
                <Briefcase size={12} /> {String(chartTelemetry.position || "—")}
              </span>
              <span className={`hidden sm:inline-flex items-center gap-1 text-[11.5px] font-mono shrink-0 ${signTone(unrealized) || "text-[var(--cx-text-secondary)]"}`} title={`Unrealized P&L: ${fmtNum(unrealized)}`}>
                <ChartNoAxesCombined size={12} /> {fmtNum(unrealized)}
              </span>
              {selectedRuntime.dataDelivery.failedTicks > 0 && (
                <span className="cx-status-badge shrink-0" data-tone="bad">
                  {selectedRuntime.dataDelivery.failedTicks.toLocaleString()} failed ticks
                </span>
              )}
            </>
          ) : (
            <strong className="text-[14px] font-semibold text-[var(--cx-text)]">Analysis</strong>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="cx-icon-btn"
            onClick={() => setSideOpen((open) => !open)}
            title={sideOpen ? "Hide inspector" : "Show inspector"}
            aria-label={sideOpen ? "Hide inspector" : "Show inspector"}
            aria-pressed={sideOpen}
          >
            {sideOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
          <button className="cx-btn-primary text-[11.5px] py-1.5 px-3" type="button" onClick={() => setBacktestOpen(true)}>
            <Play size={12} /> New backtest
          </button>
        </div>
      </header>

      {/* ── Workspace: Canvas Chart Stage + Resizable Side Inspector ── */}
      <div className="cx-analysis-body">
        <div className="cx-analysis-stage">
          {selectedRuntime ? (
            <PriceChart
              candles={chartCandles}
              marks={strategyPlots.marks}
              plotSeries={strategyPlots.series}
              plotSettings={resolvedPlotSettings}
              onTogglePlotVisibility={togglePlotVisibility}
              onOpenPlotSettings={(name) => setEditingPlotName(name)}
              timeframeMs={tfMs}
              title={`${selectedRuntime.symbol}${timeframe ? ` · ${timeframe}` : ""}`}
              marketSourceLabel={marketSourceLabel || undefined}
              runtimeKey={selectedRuntime.runtimeId}
              loading={runtimeChartQuery.isFetching}
              notice={runtimeChartQuery.isError ? "Chart snapshot unavailable. Showing live stream only." : undefined}
              streamStatus={realtimeStatus}
              lastUpdatedAt={lastMarketUpdateAt ?? (chartCandles.length ? chartCandles[chartCandles.length - 1].time : null)}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center gap-2 text-[var(--cx-text-muted)]">
              <Activity size={24} className="text-[var(--cx-accent)]" />
              <strong className="text-[14px] text-[var(--cx-text)]">
                {runtimesQuery.isLoading ? "Loading runtimes…" : "No runtime selected"}
              </strong>
              <p className="max-w-[380px] text-[12px] m-0">
                Pick a runtime from the inspector or launch a backtest to review historical performance.
              </p>
            </div>
          )}
        </div>

        {sideOpen && (
          <aside className="cx-analysis-side" aria-label="Runtime inspector">
            <ResizeHandle axis="x" value={sideW} min={260} max={560} label="Resize inspector" onChange={setSideWidth} />

            <section className="flex flex-col border-b border-[var(--cx-border)] max-h-[45%] min-h-0">
              <button
                type="button"
                className="flex items-center gap-2 px-3.5 py-2.5 bg-[var(--cx-bg-elevated)] border-0 text-left shrink-0"
                aria-expanded={runtimesOpen}
                onClick={() => setRuntimesOpen((open) => !open)}
              >
                <ChevronDown size={14} className={`transition-transform ${runtimesOpen ? "" : "-rotate-90"} text-[var(--cx-text-muted)]`} />
                <strong className="text-[12px] font-semibold text-[var(--cx-text)] flex-1">Runtimes</strong>
                <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">
                  {filteredRuntimes.length}{runningCount ? ` · ${runningCount} running` : ""}
                </span>
              </button>

              {runtimesOpen && (
                <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2 overflow-hidden">
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] shrink-0" role="tablist" aria-label="Runtime mode">
                    {(["ALL", "PAPER", "LIVE"] as ModeFilter[]).map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={mode === value}
                        onClick={() => setMode(value)}
                        className={`py-1 px-2 rounded text-[11px] font-medium transition-colors ${
                          mode === value
                            ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                            : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                        }`}
                      >
                        {value === "ALL" ? "All" : value[0] + value.slice(1).toLowerCase()} <span className="font-mono opacity-80">{modeCounts[value]}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto grid gap-1" role="listbox" aria-label="Runtimes">
                    {runtimesQuery.isLoading && <p className="text-[12px] text-[var(--cx-text-muted)] p-2 m-0">Loading runtimes…</p>}
                    {runtimesQuery.isError && <p className="text-[12px] text-[var(--cx-bad)] p-2 m-0">{toApiError(runtimesQuery.error).message}</p>}
                    {!runtimesQuery.isLoading && !runtimesQuery.isError && !filteredRuntimes.length && (
                      mode === "LIVE" ? (
                        <p className="text-[11.5px] text-[var(--cx-text-muted)] p-2 m-0">
                          <AlertTriangle size={12} className="inline mr-1 text-[var(--cx-warn)]" />
                          LIVE execution is gated until live-execution capability is enabled.
                        </p>
                      ) : (
                        <p className="text-[11.5px] text-[var(--cx-text-muted)] p-2 m-0">
                          No matching runtime. Start a PAPER strategy from <Link to="/strategies" className="text-[var(--cx-accent)] hover:underline">Strategies</Link>.
                        </p>
                      )
                    )}
                    {filteredRuntimes.map((runtime) => (
                      <RuntimeRow
                        key={runtime.runtimeId}
                        runtime={runtime}
                        selected={selectedRuntime?.runtimeId === runtime.runtimeId}
                        onSelect={() => setSelectedRuntimeId(runtime.runtimeId)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="flex-1 min-h-0 flex flex-col">
              <div className="flex border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0" role="tablist" aria-label="Inspector">
                {[
                  { id: "details" as const, label: "Details" },
                  { id: "plots" as const, label: "Plots", count: strategyPlots.series.length },
                  { id: "metrics" as const, label: "Metrics", count: metricSeries.length },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={sideTab === tab.id}
                    onClick={() => setSideTab(tab.id)}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[11.5px] font-medium border-b-2 transition-colors ${
                      sideTab === tab.id
                        ? "border-[var(--cx-accent)] text-[var(--cx-text)] bg-[var(--cx-bg-surface)]"
                        : "border-transparent text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span className="px-1 rounded bg-[var(--cx-bg-sunken)] text-[10px] font-mono">{tab.count}</span>
                    )}
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
                {!selectedRuntime && <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Select a runtime to inspect it.</p>}

                {selectedRuntime && sideTab === "details" && (
                  <div className="grid gap-4">
                    <div>
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Runtime</h4>
                      <dl className="m-0">
                        <KV label="Strategy" value={selectedRuntime.strategyName} />
                        <KV label="Symbol" value={selectedRuntime.symbol} />
                        <KV label="Timeframe" value={timeframe || "—"} />
                        <KV label="Mode" value={selectedRuntime.mode} />
                        <KV label="Status" value={state} />
                        <KV label="Account" value={selectedRuntime.accountId ? selectedRuntime.accountId.slice(0, 10) : "Unbound"} title={selectedRuntime.accountId || undefined} />
                        <KV label="Runtime ID" value={selectedRuntime.runtimeId.length > 18 ? `${selectedRuntime.runtimeId.slice(0, 18)}…` : selectedRuntime.runtimeId} title={selectedRuntime.runtimeId} />
                      </dl>
                    </div>
                    {(Boolean(marketSourceLabel) || Object.keys(marketDataSource).length > 0) && (
                      <div>
                        <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Market data source</h4>
                        <dl className="m-0">
                          <KV label="Connector" value={String(marketDataSource.connectorType || "Unavailable")} />
                          <KV label="Source ID" value={String(marketDataSource.sourceId || "Unavailable")} />
                          <KV label="Candle origin" value={candleSource || "Unavailable"} />
                          {marketDataSource.connectionId != null && (
                            <KV label="Connection" value={String(marketDataSource.connectionId).slice(0, 14)} title={String(marketDataSource.connectionId)} />
                          )}
                          <KV label="Timezone" value={String(marketDataSource.timezone || "UTC")} />
                        </dl>
                      </div>
                    )}
                    <div>
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Position</h4>
                      <dl className="m-0">
                        <KV label="Position" value={String(chartTelemetry.position || "—")} />
                        <KV label="Last price" value={fmtNum(chartTelemetry.lastPrice, 6)} />
                        <KV label="Unrealized P&L" value={fmtNum(unrealized)} toneClass={signTone(unrealized)} />
                      </dl>
                    </div>
                    <div>
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Execution snapshot</h4>
                      {(() => {
                        const rawPositions = Array.isArray(chartTelemetry.positions) ? chartTelemetry.positions.map(record) : null;
                        const rawOrders = Array.isArray(chartTelemetry.orders) ? chartTelemetry.orders.map(record) : null;
                        const rawFills = Array.isArray(chartTelemetry.fills) ? chartTelemetry.fills.map(record) : null;

                        if (!rawPositions && !rawOrders && !rawFills) {
                          return (
                            <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0">
                              {runtimeChartQuery.isError
                                ? "Execution snapshot unavailable for this runtime."
                                : "No positions, orders, or fills returned in the runtime snapshot."}
                            </p>
                          );
                        }

                        return (
                          <div className="grid gap-2.5">
                            <dl className="m-0">
                              {rawPositions && <KV label="Open positions" value={String(rawPositions.length)} />}
                              {rawOrders && <KV label="Orders" value={String(rawOrders.length)} />}
                              {rawFills && <KV label="Recent fills" value={String(rawFills.length)} />}
                            </dl>

                            {rawPositions && rawPositions.length > 0 && (
                              <div className="grid gap-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">Positions</span>
                                <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)] rounded border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
                                  {rawPositions.map((pos, idx) => {
                                    const sym = String(pos.symbol ?? pos.instrumentId ?? selectedRuntime.symbol);
                                    const side = String(pos.side ?? "—").toUpperCase();
                                    const qty = pos.signedQuantity ?? pos.quantity;
                                    const entry = pos.entryPrice;
                                    const upnl = pos.unrealizedPnl;
                                    return (
                                      <li key={String(pos.id ?? pos.instrumentId ?? idx)} className="px-2.5 py-1.5 text-[11px] font-mono grid gap-0.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <strong className="text-[var(--cx-text)]">{sym} · {side}</strong>
                                          <span className={signTone(upnl) || "text-[var(--cx-text-secondary)]"}>
                                            {upnl == null ? "—" : fmtNum(upnl)}
                                          </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--cx-text-muted)]">
                                          <span>Qty {qty == null ? "—" : String(qty)}</span>
                                          <span>Entry {entry == null ? "—" : fmtNum(entry, 5)}</span>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            )}

                            {rawOrders && rawOrders.length > 0 && (
                              <div className="grid gap-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">Orders</span>
                                <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)] rounded border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] max-h-[150px] overflow-y-auto">
                                  {rawOrders.map((ord, idx) => {
                                    const ordId = String(ord.orderId ?? ord.id ?? `#${idx + 1}`);
                                    const sym = String(ord.symbol ?? selectedRuntime.symbol);
                                    const side = String(ord.side ?? "—").toUpperCase();
                                    const status = String(ord.status ?? ord.state ?? "—").toUpperCase();
                                    const qty = ord.quantity ?? ord.qty;
                                    const price = ord.price ?? ord.limitPrice;
                                    return (
                                      <li key={ordId} className="px-2.5 py-1.5 text-[11px] font-mono grid gap-0.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <strong className="text-[var(--cx-text)] truncate">{sym} {side}</strong>
                                          <span className="text-[10px] text-[var(--cx-text-secondary)]">{status}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--cx-text-muted)]">
                                          <span>Qty {qty == null ? "—" : String(qty)}</span>
                                          <span>{price == null ? "MKT" : `@ ${fmtNum(price, 5)}`}</span>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            )}

                            {rawFills && rawFills.length > 0 && (
                              <div className="grid gap-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)]">Fills</span>
                                <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)] rounded border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] max-h-[150px] overflow-y-auto">
                                  {rawFills.map((fill, idx) => {
                                    const fillId = String(fill.fillId ?? fill.id ?? `#${idx + 1}`);
                                    const sym = String(fill.symbol ?? selectedRuntime.symbol);
                                    const side = String(fill.side ?? "—").toUpperCase();
                                    const qty = fill.quantity ?? fill.qty;
                                    const price = fill.price ?? fill.fillPrice;
                                    const ts = Number(fill.timestamp ?? fill.ts ?? fill.time ?? 0);
                                    return (
                                      <li key={fillId} className="px-2.5 py-1.5 text-[11px] font-mono grid gap-0.5">
                                        <div className="flex items-center justify-between gap-2">
                                          <strong className="text-[var(--cx-text)] truncate">{sym} {side}</strong>
                                          <span className="text-[var(--cx-text-secondary)]">{price == null ? "—" : fmtNum(price, 5)}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--cx-text-muted)]">
                                          <span>Qty {qty == null ? "—" : String(qty)}</span>
                                          <span>{ts > 0 ? new Date(toMillis(ts)).toLocaleTimeString() : "—"}</span>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div>
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Data delivery</h4>
                      <dl className="m-0">
                        <KV label="Ticks received" value={selectedRuntime.dataDelivery.receivedTicks.toLocaleString()} />
                        <KV label="Ticks processed" value={selectedRuntime.dataDelivery.processedTicks.toLocaleString()} />
                        <KV label="Delivery failures" value={selectedRuntime.dataDelivery.failedTicks.toLocaleString()} toneClass={selectedRuntime.dataDelivery.failedTicks > 0 ? "text-[var(--cx-bad)]" : ""} />
                      </dl>
                    </div>
                  </div>
                )}

                {selectedRuntime && sideTab === "plots" && (
                  <div className="grid gap-3">
                    {strategyPlots.series.length ? (
                      <div className="grid gap-2">
                        <p className="text-[11px] text-[var(--cx-text-muted)] m-0">
                          Active plots rendered directly on the price chart.
                        </p>
                        <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)] rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]">
                          {strategyPlots.series.map((series, index) => {
                            const settings = resolvedPlotSettings[series.name] ?? defaultPlotSettings(series, index);
                            const lastPt = series.points[series.points.length - 1];
                            return (
                              <li
                                key={series.name}
                                className={`flex items-center justify-between gap-2.5 px-3 py-2 text-[12px] ${
                                  settings.visible ? "" : "opacity-60"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/20"
                                    style={{ backgroundColor: settings.color }}
                                  />
                                  <div className="min-w-0">
                                    <strong className="block font-medium text-[var(--cx-text)] truncate">{series.name}</strong>
                                    <small className="block text-[10.5px] text-[var(--cx-text-muted)] font-mono truncate">
                                      {lastPt ? fmtNum(lastPt.value, 5) : "—"} · {series.points.length} pts · {settings.type || series.type || "line"}
                                      {series.paneName ? ` · ${series.paneName}` : ""}
                                      {series.group ? ` (${series.group})` : ""}
                                    </small>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    className="cx-icon-btn w-7 h-7"
                                    onClick={() => togglePlotVisibility(series.name)}
                                    title={settings.visible ? `Hide ${series.name}` : `Show ${series.name}`}
                                    aria-label={settings.visible ? `Hide ${series.name}` : `Show ${series.name}`}
                                  >
                                    {settings.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                                  </button>
                                  <button
                                    type="button"
                                    className="cx-icon-btn w-7 h-7"
                                    onClick={() => setEditingPlotName(series.name)}
                                    title={`${series.name} settings`}
                                    aria-label={`${series.name} settings`}
                                  >
                                    <Settings2 size={13} />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
                        No strategy plots have arrived for this runtime yet.
                      </p>
                    )}

                    {strategyPlots.marks.length > 0 && (
                      <div>
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cx-text-muted)] m-0 mb-1.5">Recent marks</h4>
                        <table className="w-full border-collapse text-[11px]">
                          <tbody className="divide-y divide-[var(--cx-border)]">
                            {strategyPlots.marks.map((mark, index) => (
                              <tr key={`${mark.time}-${mark.name}-${index}`}>
                                <td className="py-1.5 pr-2 font-mono text-[var(--cx-text-muted)]">{new Date(mark.time).toLocaleTimeString()}</td>
                                <td className="py-1.5 pr-2 font-semibold text-[var(--cx-text)]">{mark.name}</td>
                                <td className="py-1.5 text-[var(--cx-text-secondary)]">{mark.message}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {selectedRuntime && sideTab === "metrics" && (
                  metricSeries.length ? (
                    <ul className="m-0 p-0 list-none">
                      {metricSeries.map(({ key, values }) => <SparkRow key={key} label={key} values={values} hint="Samples from this session" />)}
                    </ul>
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
                      Metric trends appear when the engine emits STRATEGY_METRICS_TICK events for this runtime.
                    </p>
                  )
                )}
              </div>
            </section>
          </aside>
        )}
      </div>

      {/* TradingView-style Plot Settings Dialog */}
      {editingPlotName && resolvedPlotSettings[editingPlotName] && (
        <PlotSettingsPopover
          name={editingPlotName}
          series={strategyPlots.series.find((s) => s.name === editingPlotName)}
          settings={resolvedPlotSettings[editingPlotName]}
          onChange={(patch) => updatePlotSettings(editingPlotName, patch)}
          onReset={() => resetPlotSettings(editingPlotName)}
          onClose={() => setEditingPlotName(null)}
        />
      )}

      {/* Modeless Backtest Floating Windows */}
      <BacktestLauncher
        open={backtestOpen}
        onClose={() => setBacktestOpen(false)}
      />

      {/* ── Bottom Dock: Activity + Backtest Reports ── */}
      <section
        className="cx-analysis-dock"
        data-open={String(dockOpen)}
        data-maximized={String(dockMaximized)}
      >
        {dockOpen && !dockMaximized && (
          <ResizeHandle axis="y" value={dockH} min={140} max={640} label="Resize bottom panel" onChange={setDockHeight} />
        )}
        <div className="flex items-center gap-1 px-3 h-9 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0" role="tablist" aria-label="Bottom panel">
          <button
            type="button"
            role="tab"
            aria-selected={dockTab === "activity"}
            onClick={() => openDockTab("activity")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
              dockTab === "activity" && dockOpen
                ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
            }`}
          >
            <Activity size={13} /> Activity <span className="font-mono text-[10.5px] opacity-80">{runtimeEvents.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dockTab === "reports"}
            onClick={() => openDockTab("reports")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium transition-colors ${
              dockTab === "reports" && dockOpen
                ? "bg-[var(--cx-bg-active)] text-[var(--cx-text)]"
                : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)]"
            }`}
          >
            <FileText size={13} /> Backtest reports <span className="font-mono text-[10.5px] opacity-80">{reportsQuery.data ? reports.length : "—"}</span>
          </button>
          <span className="flex-1" />
          <button
            type="button"
            className="cx-icon-btn w-7 h-7"
            title={dockMaximized ? "Restore panel" : "Maximize panel"}
            aria-label={dockMaximized ? "Restore panel" : "Maximize panel"}
            onClick={() => { setDockMaximized((value) => !value); setDockOpen(true); }}
          >
            {dockMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="cx-icon-btn w-7 h-7"
            title={dockOpen ? "Collapse panel" : "Expand panel"}
            aria-label={dockOpen ? "Collapse panel" : "Expand panel"}
            aria-expanded={dockOpen}
            onClick={() => { setDockOpen((open) => !open); setDockMaximized(false); }}
          >
            {dockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>

        {dockOpen && (
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            {dockTab === "activity" ? (
              <div className="flex-1 min-h-0 overflow-y-auto p-3">
                {runtimeEvents.length ? (
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr className="border-b border-[var(--cx-border)] text-left text-[11px] text-[var(--cx-text-muted)]">
                        <th className="py-1.5 pr-3 font-medium">Time</th>
                        <th className="py-1.5 pr-3 font-medium">Event</th>
                        <th className="py-1.5 font-medium">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--cx-border)]">
                      {runtimeEvents.map((event, index) => (
                        <tr key={event.meta?.eventId || index}>
                          <td className="py-1.5 pr-3 font-mono text-[11px] text-[var(--cx-text-muted)] whitespace-nowrap"><time>{eventTime(event)}</time></td>
                          <td className="py-1.5 pr-3 font-medium text-[var(--cx-text)] whitespace-nowrap">{event.type.replaceAll("_", " ")}</td>
                          <td className="py-1.5 text-[var(--cx-text-secondary)] break-words">{eventDescription(event)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="flex items-center gap-2 text-[12px] text-[var(--cx-text-muted)] m-0">
                    <Activity size={14} /> Listening for live runtime events…
                  </p>
                )}
              </div>
            ) : (
              <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] overflow-hidden">
                <div className="min-h-0 overflow-y-auto border-b md:border-b-0 md:border-r border-[var(--cx-border)] p-2 grid gap-1 content-start">
                  {reportsQuery.isLoading && <p className="text-[12px] text-[var(--cx-text-muted)] p-2 m-0">Loading saved reports…</p>}
                  {reportsQuery.isError && <p className="text-[12px] text-[var(--cx-bad)] p-2 m-0">{toApiError(reportsQuery.error).message}</p>}
                  {!reportsQuery.isLoading && !reports.length && (
                    <p className="text-[12px] text-[var(--cx-text-muted)] p-2 m-0">No saved backtest reports returned by the engine.</p>
                  )}
                  {reports.map((report) => (
                    <button
                      type="button"
                      key={report.id}
                      onClick={() => setSelectedReportId(report.id)}
                      className={`w-full text-left p-2.5 rounded-md border transition-colors grid gap-0.5 ${
                        selectedReportId === report.id
                          ? "bg-[var(--cx-bg-active)] border-[var(--cx-accent)]/45"
                          : "bg-transparent border-transparent hover:bg-[var(--cx-bg-hover)]"
                      }`}
                    >
                      <strong className="text-[12px] font-semibold text-[var(--cx-text)] truncate">{report.strategyName || report.strategyId || "Backtest"}</strong>
                      <span className="text-[11px] font-mono text-[var(--cx-text-secondary)]">{[report.symbol, report.timeframe].filter(Boolean).join(" · ")}</span>
                      <small className="text-[10.5px] text-[var(--cx-text-muted)]">{new Date(report.timestamp).toLocaleString()}</small>
                    </button>
                  ))}
                </div>
                <div className="min-h-0 overflow-y-auto p-4">
                  {selectedReportId ? (
                    <ReportDetail reportId={selectedReportId} />
                  ) : (
                    <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Select a saved report to inspect its summary.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </section>
  );
}
