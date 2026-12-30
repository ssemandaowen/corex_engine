import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  CircleDashed,
  CircleX,
  Cpu,
  Database,
  HardDrive,
  Radio,
  Server,
  Workflow,
} from "lucide-react";
import { overviewApi } from "../../../core/api/overview";
import { accountsApi } from "../../../core/api/accounts";
import { runtimesApi } from "../../../core/api/runtimes";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { useRealtimeState } from "../../../core/realtime/state";
import type { RealtimeMessage } from "../../../core/realtime/client";

function toneForStatus(value: string | undefined): "good" | "warn" | "bad" | "neutral" {
  const normalized = String(value || "").toUpperCase();
  if (["CONNECTED", "OPERATIONAL", "ONLINE", "HEALTHY", "ACTIVE", "RUNNING"].includes(normalized)) return "good";
  if (["DISCONNECTED", "OFFLINE", "ERROR", "FAILED", "UNHEALTHY", "DISABLED"].includes(normalized)) return "bad";
  if (["CONNECTING", "RECONNECTING", "WARMING_UP", "STARTING", "IDLE", "UNKNOWN", "PENDING", "PAUSED", "STOPPING"].includes(normalized)) return "warn";
  return "neutral";
}

function StatusIcon({ tone }: { tone: "good" | "warn" | "bad" | "neutral" }) {
  if (tone === "good") return <CheckCircle2 size={14} />;
  if (tone === "bad") return <CircleX size={14} />;
  return <CircleDashed size={14} />;
}

function formatNum(value: string | number | null | undefined, suffix = "") {
  if (value === null || value === undefined || value === "") return "—";
  return `${value}${suffix}`;
}

function formatUptime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${value % 60}s` : `${value}s`;
}

function parsePct(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = Number.parseFloat(String(value).replace("%", "").trim());
  return Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : null;
}

function activitySummary(msg: RealtimeMessage) {
  const payload = msg.payload && typeof msg.payload === "object" ? msg.payload as Record<string, unknown> : {};
  const detail = payload.message || payload.reason || payload.error || payload.status || payload.symbol || payload.runtimeId || "";
  return {
    title: msg.type.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
    detail: detail ? String(detail).slice(0, 120) : "Server event",
    time: msg.meta?.ts ? new Date(msg.meta.ts).toLocaleTimeString() : "Just now",
  };
}

export default function OverviewPage() {
  const navigate = useNavigate();
  const userId = useSession((state) => state.user?.id ?? null);
  const heartbeat = useQuery({ queryKey: ["overview", "heartbeat", userId], queryFn: overviewApi.heartbeat });
  const feed = useQuery({ queryKey: ["overview", "feed", userId], queryFn: overviewApi.feedMetrics });
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const runtimes = useQuery({ queryKey: ["runtimes", userId], queryFn: runtimesApi.list });
  const activity = useRealtimeState((state) => state.activity);
  const realtimeStatus = useRealtimeState((state) => state.status);

  const health = heartbeat.data;
  const metrics = feed.data;
  const broker = metrics?.broker;

  const activeAccounts = useMemo(
    () => (accounts.data || []).filter((account) => account.status !== "archived"),
    [accounts.data],
  );
  const paperCount = activeAccounts.filter((account) => account.type === "paper").length;
  const liveCount = activeAccounts.filter((account) => account.type === "live").length;

  const allRuntimes = runtimes.data || [];
  const activeRuntimes = useMemo(
    () => allRuntimes.filter((runtime) => ["ACTIVE", "RUNNING", "WARMING_UP"].includes(String(runtime.status || runtime.state).toUpperCase())),
    [allRuntimes],
  );

  const cpuPct = parsePct(health?.resources.cpuPct);
  const ramPct = parsePct(health?.resources.ramPct);

  const hasError = heartbeat.isError || feed.isError;
  const errorText = [
    heartbeat.error ? toApiError(heartbeat.error).message : "",
    feed.error ? toApiError(feed.error).message : "",
  ].filter(Boolean).join(" · ");

  const recentEvents = useMemo(() => activity.slice(0, 8), [activity]);

  return (
    <div className="cx-page-scroll">
      <div className="max-w-[1440px] mx-auto px-6 py-6 grid gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--cx-border)]">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-[var(--cx-text)] m-0">Operations Overview</h1>
            <p className="text-[12.5px] text-[var(--cx-text-muted)] mt-1 mb-0">
              Live CoreX engine health, market feed telemetry, accounts, and active strategy instances.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Link to="/strategies" className="cx-btn-secondary">
              <Workflow size={14} /> Open Strategies
            </Link>
            <Link to="/analysis" className="cx-btn-primary">
              <Activity size={14} /> Live Analysis
            </Link>
          </div>
        </header>

        {hasError && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <AlertTriangle size={17} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <strong className="block text-[12.5px]">Operational snapshot error</strong>
              <p className="text-[12px] opacity-90 m-0 mt-0.5">{errorText}</p>
            </div>
          </div>
        )}

        {/* Top Infrastructure Health & Resource Strip */}
        <section aria-label="Infrastructure health" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              label: "Engine Core",
              value: health?.status ?? (heartbeat.isLoading ? "Checking…" : "Unavailable"),
              sub: health ? `Uptime ${health.uptime}` : "No heartbeat",
              icon: Server,
              tone: health ? toneForStatus(health.status) : "warn",
            },
            {
              label: "Database",
              value: health?.db ?? (heartbeat.isLoading ? "Checking…" : "Unavailable"),
              sub: "PostgreSQL ledger & store",
              icon: Database,
              tone: health ? toneForStatus(health.db) : "warn",
            },
            {
              label: "Backtest Worker",
              value: health?.worker ?? (heartbeat.isLoading ? "Checking…" : "Unavailable"),
              sub: "Simulation job queue",
              icon: Cpu,
              tone: health ? toneForStatus(health.worker) : "warn",
            },
            {
              label: "Market Feed",
              value: health?.connectivity.marketData ?? (heartbeat.isLoading ? "Checking…" : "Unavailable"),
              sub: broker?.provider ? `${broker.provider} · ${formatNum(broker.lastLatency ?? health?.connectivity.latency, " ms")}` : "Provider stream",
              icon: Radio,
              tone: health ? toneForStatus(health.connectivity.marketData) : "warn",
            },
          ].map(({ label, value, sub, icon: Icon, tone }) => (
            <article key={label} className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-2.5">
              <div className="flex items-center justify-between gap-2 text-[var(--cx-text-muted)] text-[11.5px] font-medium">
                <span>{label}</span>
                <Icon size={15} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="cx-status-badge" data-tone={tone}>
                  <StatusIcon tone={tone} />
                  {String(value).toUpperCase()}
                </span>
              </div>
              <span className="text-[11px] text-[var(--cx-text-muted)] truncate">{sub}</span>
            </article>
          ))}
        </section>

        {/* Primary KPI & Resource Split */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Trading Accounts Summary */}
          <article className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[var(--cx-text)] font-semibold text-[13px]">
                <Boxes size={15} className="text-[var(--cx-accent)]" />
                <span>Trading Accounts</span>
              </div>
              <Link to="/accounts" className="text-[11.5px] text-[var(--cx-accent)] hover:underline inline-flex items-center gap-1">
                Manage <ArrowUpRight size={12} />
              </Link>
            </div>
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div>
                <span className="block text-[11px] text-[var(--cx-text-muted)]">Active</span>
                <strong className="text-[22px] font-semibold text-[var(--cx-text)]">
                  {accounts.isSuccess ? activeAccounts.length : "—"}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--cx-text-muted)]">Paper</span>
                <strong className="text-[22px] font-semibold text-[var(--cx-accent)]">
                  {accounts.isSuccess ? paperCount : "—"}
                </strong>
              </div>
              <div>
                <span className="block text-[11px] text-[var(--cx-text-muted)]">Live</span>
                <strong className="text-[22px] font-semibold text-[var(--cx-warn)]">
                  {accounts.isSuccess ? liveCount : "—"}
                </strong>
              </div>
            </div>
            <p className="text-[11px] text-[var(--cx-text-muted)] m-0 pt-2 border-t border-[var(--cx-border)]">
              Separate account identities isolate data connectors and runtime bindings.
            </p>
          </article>

          {/* Feed & Subscription Telemetry */}
          <article className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[var(--cx-text)] font-semibold text-[13px]">
                <Radio size={15} className="text-[var(--cx-accent)]" />
                <span>Market Data Feed</span>
              </div>
              <span className="cx-status-badge" data-tone={broker?.connected ? "good" : metrics ? "bad" : "neutral"}>
                {broker?.connected ? "CONNECTED" : metrics ? "DISCONNECTED" : realtimeStatus.toUpperCase()}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-y-2 gap-x-4 text-[12px] m-0">
              <div>
                <dt className="text-[11px] text-[var(--cx-text-muted)]">Provider</dt>
                <dd className="m-0 font-medium text-[var(--cx-text)]">{broker?.provider || "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--cx-text-muted)]">Latency</dt>
                <dd className="m-0 font-mono font-medium text-[var(--cx-text)]">{formatNum(broker?.lastLatency, " ms")}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--cx-text-muted)]">WebSocket</dt>
                <dd className="m-0 font-medium text-[var(--cx-text)]">{broker ? (broker.websocketEnabled ? "Enabled" : "Disabled") : "—"}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-[var(--cx-text-muted)]">Reconnects</dt>
                <dd className="m-0 font-mono font-medium text-[var(--cx-text)]">{formatNum(broker?.reconnectAttempts)}</dd>
              </div>
            </dl>
            <div className="pt-2 border-t border-[var(--cx-border)] text-[11px] text-[var(--cx-text-muted)] truncate">
              Symbols: {broker?.symbols.length ? broker.symbols.join(", ") : "None subscribed"}
            </div>
            {broker?.lastDisconnectReason && (
              <p className="text-[11px] text-[var(--cx-warn)] m-0">Last disconnect: {broker.lastDisconnectReason}</p>
            )}
          </article>

          {/* Engine Host Compute */}
          <article className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-4 grid gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[var(--cx-text)] font-semibold text-[13px]">
                <HardDrive size={15} className="text-[var(--cx-accent)]" />
                <span>Host Utilization</span>
              </div>
              <span className="text-[11px] font-mono text-[var(--cx-text-muted)]">{health?.uptime ?? "—"}</span>
            </div>
            <div className="grid gap-3">
              <div>
                <div className="flex justify-between text-[11.5px] mb-1">
                  <span className="text-[var(--cx-text-muted)]">CPU Load</span>
                  <span className="font-mono text-[var(--cx-text)]">{formatNum(health?.resources.cpuPct, "%")}</span>
                </div>
                <div className="h-2 rounded-full bg-[var(--cx-bg-sunken)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--cx-accent)] transition-[width] duration-300"
                    style={{ width: `${cpuPct ?? 0}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-[11.5px] mb-1">
                  <span className="text-[var(--cx-text-muted)]">Host Memory</span>
                  <span className="font-mono text-[var(--cx-text)]">
                    {health?.resources.ramUsedMb
                      ? `${health.resources.ramUsedMb} / ${health.resources.ramTotalMb} MB`
                      : formatNum(health?.resources.ramPct, "%")}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[var(--cx-bg-sunken)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--cx-good)] transition-[width] duration-300"
                    style={{ width: `${ramPct ?? 0}%` }}
                  />
                </div>
              </div>
            </div>
            <div className="pt-2 border-t border-[var(--cx-border)] flex justify-between text-[11px] text-[var(--cx-text-muted)]">
              <span>Heap used</span>
              <span className="font-mono text-[var(--cx-text)]">{health?.resources.ram ?? "—"}</span>
            </div>
          </article>
        </section>

        {/* Active Runtimes Table + Recent Lifecycle Activity */}
        <section className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <article className="xl:col-span-2 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
              <div className="flex items-center gap-2">
                <Activity size={15} className="text-[var(--cx-accent)]" />
                <h2 className="text-[13px] font-semibold text-[var(--cx-text)] m-0">Registered Runtimes</h2>
                <span className="text-[11px] text-[var(--cx-text-muted)]">
                  · {activeRuntimes.length} active of {allRuntimes.length}
                </span>
              </div>
              <Link to="/runtimes" className="text-[11.5px] text-[var(--cx-accent)] hover:underline">
                Registry
              </Link>
            </div>
            {runtimes.isLoading ? (
              <div className="p-5 grid gap-2.5">
                <div className="h-4 w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
                <div className="h-4 w-5/6 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
              </div>
            ) : allRuntimes.length ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[var(--cx-border)] text-left text-[11px] text-[var(--cx-text-muted)] bg-[var(--cx-bg-sunken)]">
                      <th className="py-2 px-4 font-medium">Strategy</th>
                      <th className="py-2 px-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium">Mode</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium text-right">Ticks</th>
                      <th className="py-2 px-3 font-medium text-right">Uptime</th>
                      <th className="py-2 px-4 font-medium text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allRuntimes.slice(0, 10).map((runtime) => {
                      const st = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
                      return (
                        <tr key={runtime.runtimeId} className="border-b border-[var(--cx-border)] last:border-b-0 hover:bg-[var(--cx-bg-hover)]">
                          <td className="py-2.5 px-4 font-medium text-[var(--cx-text)]">{runtime.strategyName}</td>
                          <td className="py-2.5 px-3 font-mono text-[var(--cx-text)]">{runtime.symbol}</td>
                          <td className="py-2.5 px-3 text-[var(--cx-text-secondary)]">{runtime.mode}</td>
                          <td className="py-2.5 px-3">
                            <span className="cx-status-badge" data-tone={toneForStatus(st)}>{st}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[var(--cx-text-secondary)]">
                            {runtime.dataDelivery.processedTicks.toLocaleString()}
                            {runtime.dataDelivery.failedTicks > 0 && (
                              <span className="text-[var(--cx-bad)] ml-1">({runtime.dataDelivery.failedTicks} err)</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-[var(--cx-text-muted)]">
                            {formatUptime(runtime.uptimeSeconds)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              className="cx-btn-ghost py-1 px-2 text-[11px]"
                              onClick={() => navigate(`/analysis?runtimeId=${encodeURIComponent(runtime.runtimeId)}`)}
                            >
                              Chart <ArrowUpRight size={11} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 text-center">
                <p className="text-[12.5px] font-medium text-[var(--cx-text)] m-0">No strategy runtimes active</p>
                <p className="text-[11.5px] text-[var(--cx-text-muted)] mt-1 mb-4">
                  Start a PAPER instance from Strategies or Runtimes to monitor live tick delivery here.
                </p>
                <Link to="/runtimes" className="cx-btn-secondary">Start a Runtime</Link>
              </div>
            )}
          </article>

          <article className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
              <h2 className="text-[13px] font-semibold text-[var(--cx-text)] m-0">Recent Lifecycle Events</h2>
              <span className="text-[11px] text-[var(--cx-text-muted)]">{recentEvents.length} shown</span>
            </div>
            {recentEvents.length ? (
              <ul className="divide-y divide-[var(--cx-border)] m-0 p-0 list-none">
                {recentEvents.map((item, index) => {
                  const summary = activitySummary(item);
                  return (
                    <li key={item.meta?.eventId || `${item.type}-${index}`} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-[12px] font-medium text-[var(--cx-text)]">{summary.title}</strong>
                        <time className="text-[10.5px] font-mono text-[var(--cx-text-muted)] shrink-0">{summary.time}</time>
                      </div>
                      <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-0.5 truncate">{summary.detail}</p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="p-8 text-center text-[12px] text-[var(--cx-text-muted)]">
                Listening for engine lifecycle and execution events.
              </div>
            )}
          </article>
        </section>
      </div>
    </div>
  );
}
