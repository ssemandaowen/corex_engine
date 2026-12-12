import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, CheckCircle2, CircleDashed, CircleX, Radio, Server, Signal, Wifi } from "lucide-react";
import { overviewApi } from "../../../core/api/overview";
import { accountsApi } from "../../../core/api/accounts";
import { runtimesApi } from "../../../core/api/runtimes";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";

function Metric({ label, value, detail, state }: { label: string; value: string; detail: string; state?: "good" | "warn" | "bad" }) {
  return (
    <div className="metric-panel">
      <span>{label}</span>
      <strong className={state ? `metric-value ${state}` : "metric-value"}>{statusVisual(value)}</strong>
      <small>{detail}</small>
    </div>
  );
}

function formatValue(value: string | number | null | undefined, suffix = "") {
  if (value === null || value === undefined || value === "") return "—";
  return `${value}${suffix}`;
}

function statusVisual(value: string) {
  const normalized = value.toUpperCase();
  if (["CONNECTED", "OPERATIONAL", "ONLINE", "HEALTHY"].includes(normalized)) {
    return <span className="status-icon good" role="img" aria-label={value} title={value}><CheckCircle2 size={21} /></span>;
  }
  if (["DISCONNECTED", "OFFLINE", "ERROR", "FAILED", "UNHEALTHY"].includes(normalized)) {
    return <span className="status-icon bad" role="img" aria-label={value} title={value}><CircleX size={21} /></span>;
  }
  if (["CONNECTING", "RECONNECTING", "WARMING_UP", "STARTING", "IDLE", "UNKNOWN", "PENDING"].includes(normalized)) {
    return <span className="status-icon warn" role="img" aria-label={value} title={value}><CircleDashed size={21} /></span>;
  }
  return value;
}

function stateFor(value: string | undefined): "good" | "warn" | "bad" {
  const normalized = String(value || "").toUpperCase();
  if (["CONNECTED", "OPERATIONAL", "ONLINE", "HEALTHY"].includes(normalized)) return "good";
  if (["DISCONNECTED", "OFFLINE", "ERROR", "FAILED", "UNHEALTHY"].includes(normalized)) return "bad";
  return "warn";
}

export default function OverviewPage() {
  const userId = useSession((state) => state.user?.id ?? null);
  const heartbeat = useQuery({ queryKey: ["overview", "heartbeat", userId], queryFn: overviewApi.heartbeat });
  const feed = useQuery({ queryKey: ["overview", "feed", userId], queryFn: overviewApi.feedMetrics });
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const runtimes = useQuery({ queryKey: ["runtimes", userId], queryFn: runtimesApi.list });
  const hasError = heartbeat.isError || feed.isError;
  const heartbeatError = heartbeat.error ? toApiError(heartbeat.error).message : "";
  const feedError = feed.error ? toApiError(feed.error).message : "";
  const health = heartbeat.data;
  const metrics = feed.data;
  const broker = metrics?.broker;
  const transportError = broker?.lastError && typeof broker.lastError === "object"
    ? broker.lastError as { code?: unknown; message?: unknown; hostname?: unknown }
    : null;
  const socketClose = broker?.lastClose && typeof broker.lastClose === "object"
    ? broker.lastClose as { code?: unknown; reason?: unknown }
    : null;
  const runtimeFeedStatuses = Array.isArray(broker?.runtimeStatuses)
    ? broker.runtimeStatuses as Array<Record<string, unknown>>
    : [];
  const activeAccounts = (accounts.data || []).filter((account) => account.status !== "archived");
  const activeRuntimes = (runtimes.data || []).filter((runtime) => ["ACTIVE", "RUNNING", "WARMING_UP"].includes(String(runtime.status || runtime.state).toUpperCase()));
  const paperAccounts = activeAccounts.filter((account) => account.type === "paper").length;
  const liveAccounts = activeAccounts.filter((account) => account.type === "live").length;

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">SYSTEM / OVERVIEW</p>
          <h1>Overview</h1>
          <p className="muted">Live operational state reported by the CoreX engine.</p>
        </div>
        <span className="live-update-hint"><span className="status-dot" /> Updates arrive automatically</span>
      </div>

      {hasError && (
        <div className="notice-card error-notice" role="alert">
          <AlertTriangle size={18} />
          <div>
            <strong>Some operational data could not be loaded</strong>
            <p>{[heartbeatError, feedError].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
      )}

      <div className="overview-grid overview-summary-grid">
        <Metric label="Trading accounts" value={accounts.isSuccess ? String(activeAccounts.length) : "—"} detail={`${paperAccounts} PAPER · ${liveAccounts} LIVE`} />
        <Metric label="Active runtimes" value={runtimes.isSuccess ? String(activeRuntimes.length) : "—"} detail="Active, running or warming up" />
      </div>

      <div className="overview-grid">
        <Metric label="Engine" value={health?.status ?? (heartbeat.isLoading ? "Loading…" : "Unavailable")} detail={health ? `Uptime ${health.uptime}` : "No health snapshot"} state={health ? stateFor(health.status) : "warn"} />
        <Metric label="Database" value={health?.db ?? (heartbeat.isLoading ? "Loading…" : "Unavailable")} detail="PostgreSQL connectivity" state={health ? stateFor(health.db) : "warn"} />
        <Metric label="Worker" value={health?.worker ?? (heartbeat.isLoading ? "Loading…" : "Unavailable")} detail="Background job worker" state={health ? stateFor(health.worker) : "warn"} />
        <Metric label="Market data" value={health?.connectivity.marketData ?? (heartbeat.isLoading ? "Loading…" : "Unavailable")} detail={broker?.provider ? broker.provider : broker?.state ?? "Provider connectivity"} state={health ? stateFor(health.connectivity.marketData) : "warn"} />
        <Metric label="CPU" value={formatValue(health?.resources.cpuPct, "%")} detail="Host CPU utilization" />
        <Metric label="Memory" value={formatValue(health?.resources.ram)} detail={formatValue(health?.resources.ramPct, "%") + " host memory used"} />
      </div>

      <div className="section-heading">
        <div><h2>Feed connection</h2><p className="muted">{broker?.provider || "Provider"} · engine feed telemetry</p></div>
        <span className={`connection-pill ${broker?.connected ? "connected" : metrics ? "offline" : "connecting"}`} role="img" aria-label={broker?.connected ? "Connected" : metrics ? "Disconnected" : "Awaiting data"} title={broker?.connected ? "Connected" : metrics ? "Disconnected" : "Awaiting data"}>{broker?.connected ? <CheckCircle2 size={15} /> : metrics ? <CircleX size={15} /> : <CircleDashed size={15} />}</span>
      </div>

      <div className="detail-grid">
        <article className="detail-panel">
          <div className="detail-title"><Radio size={16} /><strong>Provider connection</strong></div>
          <dl>
            <div><dt>Provider</dt><dd>{broker?.provider || "—"}</dd></div>
            <div><dt>State</dt><dd>{broker?.state ? statusVisual(broker.state) : "—"}</dd></div>
            <div><dt>WebSocket enabled</dt><dd>{broker ? (broker.websocketEnabled ? "Yes" : "No") : "—"}</dd></div>
            <div><dt>Last latency</dt><dd>{formatValue(broker?.lastLatency, " ms")}</dd></div>
            <div><dt>Reconnect attempts</dt><dd>{formatValue(broker?.reconnectAttempts)}</dd></div>
            <div><dt>Subscribed symbols</dt><dd>{broker?.symbols.length ?? "—"}</dd></div>
          </dl>
          {broker?.lastDisconnectReason && <p className="detail-warning">Last disconnect: {broker.lastDisconnectReason}</p>}
          {transportError && <p className="detail-warning">Transport error: {typeof transportError.code === "string" && transportError.code ? `${transportError.code} — ` : ""}{typeof transportError.message === "string" ? transportError.message : "No error message recorded"}{typeof transportError.hostname === "string" && transportError.hostname ? ` (host: ${transportError.hostname})` : ""}</p>}
          {socketClose && <p className="detail-warning">Last socket close: code {String(socketClose.code ?? "unknown")}{typeof socketClose.reason === "string" && socketClose.reason ? ` — ${socketClose.reason}` : ""}</p>}
          {Number(broker?.connectionAttempts || 0) > 0 && <p className="muted">Connection attempts: {String(broker?.connectionAttempts)} · Last successful connection: {broker?.lastConnectedAt ? new Date(Number(broker.lastConnectedAt)).toLocaleString() : "none recorded"}</p>}
          {runtimeFeedStatuses.length > 0 && <div className="runtime-feed-statuses"><strong>Runtime feed health</strong>{runtimeFeedStatuses.map((runtime, index) => <p className="muted" key={String(runtime.runtimeId || index)}>{String(runtime.symbol || "Unknown symbol")} · {String(runtime.mode || "runtime")} · {String(runtime.connectionState || "UNKNOWN")} · {runtime.lastTickAgeMs == null ? "No ticks received" : `last tick ${Math.max(0, Math.round(Number(runtime.lastTickAgeMs) / 1000))}s ago`} · failed ticks {String(runtime.failedTicks ?? 0)}</p>)}</div>}
        </article>
        <article className="detail-panel">
          <div className="detail-title"><Server size={16} /><strong>Engine resources</strong></div>
          <dl>
            <div><dt>Process uptime</dt><dd>{health?.uptime ?? "—"}</dd></div>
            <div><dt>Heap used</dt><dd>{health?.resources.ram ?? "—"}</dd></div>
            <div><dt>Host memory</dt><dd>{health?.resources.ramUsedMb ? `${health.resources.ramUsedMb} / ${health.resources.ramTotalMb} MB` : "—"}</dd></div>
            <div><dt>Market latency</dt><dd>{formatValue(health?.connectivity.latency, " ms")}</dd></div>
          </dl>
        </article>
      </div>

      <div className="overview-footnote">
        <Signal size={14} />
        <span>Snapshots load on entry and refresh after a successful realtime reconnection. No background polling is used.</span>
        <Wifi size={14} />
      </div>
      {!health && !metrics && !heartbeat.isLoading && !feed.isLoading && (
        <div className="empty-panel compact-empty"><div className="empty-icon"><Activity size={20} /></div><h2>No operational snapshot available</h2><p>The engine has not supplied health or feed metrics. Check the API connection and retry.</p></div>
      )}
    </section>
  );
}
