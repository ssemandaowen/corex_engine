import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { Activity, Bell, BookOpen, Boxes, ChartNoAxesCombined, LayoutDashboard, LogOut, PanelLeftClose, Server, ServerOff, Settings, ShieldCheck, Workflow, Wifi, WifiOff } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../core/api/auth";
import { realtimeApi } from "../core/api/realtime";
import { overviewApi } from "../core/api/overview";
import { toApiError } from "../core/api/http";
import { useSession } from "../core/auth/session";
import { useAccountSelection } from "../core/account/selection";
import { useStrategyWorkspace } from "../features/strategies/state/workspace";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { PageLoading } from "../core/ui/PageLoading";
import { CoreXRealtimeClient } from "../core/realtime/client";
import { useRealtimeState } from "../core/realtime/state";
import { getWebSocketUrl } from "../core/config/runtime";
import { FeedMetricsSchema, SystemHeartbeatSchema } from "../core/contracts/overview";
import type { RealtimeMessage } from "../core/realtime/client";

const ACTIVITY_TYPES = new Set([
  "SYSTEM_LOG", "SYSTEM_ERROR", "MARKET_LOST", "WORKER_STATE",
  "STRATEGY_LOADED", "STRATEGY_UNLOADED", "STRATEGY_START", "STRATEGY_STOP", "STRATEGY_STATE",
  "STRATEGY_PARAMS_UPDATED", "STRATEGY_SIGNAL", "STRATEGY_SIGNAL_EXECUTED",
  "STRATEGY_METRICS_TICK", "STRATEGY_PLOT_UPDATE",
  "RUNTIME_STOPPED", "RUNTIME_FAILED",
  "RUNTIME_MEMORY_WARNING", "BROKER_DISCONNECTED", "BROKER_CONNECTION_LOST",
  "RISK_BREACH", "RISK_ALERT", "ORDER_CREATED", "ORDER_FILLED", "ORDER_REJECTED",
  "ORDER_CANCELLED", "ORDER_UPDATED", "POSITION_UPDATED", "PORTFOLIO_UPDATED",
]);

function activityTitle(type: string) {
  const labels: Record<string, string> = {
    SYSTEM_ERROR: "System error",
    SYSTEM_LOG: "System log",
    MARKET_LOST: "Market connection lost",
    STRATEGY_LOADED: "Strategy loaded",
    STRATEGY_UNLOADED: "Strategy unloaded",
    STRATEGY_START: "Strategy started",
    STRATEGY_STOP: "Strategy stopped",
    STRATEGY_STATE: "Strategy state changed",
    STRATEGY_PARAMS_UPDATED: "Strategy parameters updated",
    STRATEGY_METRICS_TICK: "Strategy metrics updated",
    STRATEGY_PLOT_UPDATE: "Strategy plot updated",
    RUNTIME_STOPPED: "Runtime stopped",
    RUNTIME_FAILED: "Runtime failed to start",
    ORDER_REJECTED: "Order rejected",
    STRATEGY_SIGNAL: "Strategy signal",
    STRATEGY_SIGNAL_EXECUTED: "Signal executed",
    RUNTIME_MEMORY_WARNING: "Runtime memory warning",
    WORKER_STATE: "Worker state changed",
    BACKTEST_PROGRESS: "Backtest progress",
    BACKTEST_UPLOAD_CREATED: "Dataset uploaded",
    BACKTEST_UPLOAD_DELETED: "Dataset deleted",
    BACKTEST_UPLOAD_ARCHIVED: "Dataset archived",
    ORDER_CREATED: "Order created",
    ORDER_FILLED: "Order filled",
    ORDER_CANCELLED: "Order cancelled",
    ORDER_UPDATED: "Order updated",
    POSITION_UPDATED: "Position updated",
    PORTFOLIO_UPDATED: "Portfolio updated",
  };
  return labels[type] || type.replaceAll("_", " ").toLowerCase();
}

function activityDetail(message: RealtimeMessage) {
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  const upload = payload.upload && typeof payload.upload === "object"
    ? payload.upload as Record<string, unknown>
    : {};
  const value = payload.message || payload.reason || payload.error || payload.errorCode || payload.status
    || payload.symbol || upload.symbol || payload.jobId || payload.runtimeId;
  return value == null ? "Server event received" : String(value).slice(0, 140);
}

function activityTime(message: RealtimeMessage) {
  const timestamp = Number(message.meta?.ts || 0);
  return timestamp > 0 ? new Date(timestamp).toLocaleTimeString() : "Just now";
}

const destinations = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/strategies", label: "Strategies", icon: Workflow },
  { to: "/runtimes", label: "Runtimes", icon: Activity },
  { to: "/analysis", label: "Analysis", icon: ChartNoAxesCombined },
  { to: "/docs", label: "Docs", icon: BookOpen },
  { to: "/accounts", label: "Accounts", icon: Boxes },
  { to: "/settings", label: "Settings", icon: Settings },
];

function SignIn() {
  const establish = useSession((state) => state.establish);
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => creating
      ? authApi.signUp(name.trim(), email.trim(), password)
      : authApi.signIn(email.trim(), password),
    onSuccess: (result) => {
      queryClient.clear();
      establish(result.token, result.user);
    },
    onError: (reason) => setError(toApiError(reason).message),
  });

  const switchMode = () => {
    setCreating((value) => !value);
    setError("");
    mutation.reset();
  };

  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={(event) => { event.preventDefault(); setError(""); mutation.mutate(); }}>
        <div className="brand-mark"><img src="/corex.svg" alt="CoreX" /></div>
        <p className="eyebrow">COREX OPERATIONS</p>
        <h1>{creating ? "Create your CoreX account" : "Sign in to Console"}</h1>
        <p className="muted">{creating ? "Register a new account to access the trading console." : "Authenticate with your CoreX account."}</p>
        {creating && <label>Full name<input autoComplete="name" type="text" value={name} onChange={(event) => setName(event.target.value)} required /></label>}
        <label>Email address<input autoComplete="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
        <label>Password<input autoComplete={creating ? "new-password" : "current-password"} type="password" minLength={creating ? 8 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        {creating && <p className="auth-footnote">Use at least 8 characters. New registrations receive a standard user role.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button full-width" type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? (creating ? "Creating account…" : "Authenticating…") : (creating ? "Create account" : "Sign in")}
        </button>
        <button className="secondary-button full-width" type="button" onClick={switchMode} disabled={mutation.isPending}>
          {creating ? "Already have an account? Sign in" : "New to CoreX? Create an account"}
        </button>
        {!creating && <p className="auth-footnote">Session credentials remain in memory and are cleared when this tab is closed or refreshed.</p>}
      </form>
    </main>
  );
}

const OverviewPage = lazy(() => import("../features/overview/pages/OverviewPage"));
const StrategiesPage = lazy(() => import("../features/strategies/pages/StrategiesPage"));
const RuntimesPage = lazy(() => import("../features/runtimes/pages/RuntimesPage"));
const AnalysisPage = lazy(() => import("../features/analysis/pages/AnalysisPage"));
const StrategyDocsPage = lazy(() => import("../features/docs/pages/StrategyDocsPage"));
const AccountsPage = lazy(() => import("../features/accounts/pages/AccountsPage"));
const SettingsPage = lazy(() => import("../features/settings/pages/SettingsPage"));

const workspacePages = [
  { path: "/", name: "Overview", element: <OverviewPage /> },
  { path: "/strategies", name: "Strategies", element: <StrategiesPage /> },
  { path: "/runtimes", name: "Runtimes", element: <RuntimesPage /> },
  { path: "/analysis", name: "Analysis", element: <AnalysisPage /> },
  { path: "/docs", name: "Docs", element: <StrategyDocsPage /> },
  { path: "/accounts", name: "Accounts", element: <AccountsPage /> },
  { path: "/settings", name: "Settings", element: <SettingsPage /> },
] as const;

function PersistentPages({ path }: { path: string }) {
  const pagePath = workspacePages.some((page) => page.path === path) ? path : "/";
  const [visited, setVisited] = useState<string[]>([pagePath]);

  useEffect(() => {
    setVisited((current) => current.includes(pagePath) ? current : [...current, pagePath]);
  }, [pagePath]);

  if (!workspacePages.some((page) => page.path === path)) return <Navigate to="/" replace />;

  return (
    <Suspense fallback={<PageLoading />}>
      <div className="persistent-page-stack">
        {workspacePages.filter((page) => visited.includes(page.path)).map((page) => (
          <div className="persistent-page" key={page.path} hidden={page.path !== pagePath}>
            <PageErrorBoundary pageName={page.name}>{page.element}</PageErrorBoundary>
          </div>
        ))}
      </div>
    </Suspense>
  );
}

function ConsoleShell() {
  const location = useLocation();
  const user = useSession((state) => state.user);
  const clear = useSession((state) => state.clear);
  const realtimeStatus = useRealtimeState((state) => state.status);
  const engineHealth = useQuery({
    queryKey: ["overview", "heartbeat", user?.id ?? null],
    queryFn: overviewApi.heartbeat,
    staleTime: Infinity,
    retry: false,
  });
  const engineOnline = !engineHealth.isError
    && engineHealth.data?.status === "OPERATIONAL"
    && engineHealth.data.db === "CONNECTED"
    && engineHealth.data.worker === "CONNECTED";
  const activity = useRealtimeState((state) => state.activity);
  const clearActivity = useRealtimeState((state) => state.clearActivity);
  const queryClient = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const signOut = useMutation({
    mutationFn: authApi.signOut,
    onSettled: () => {
      queryClient.clear();
      useAccountSelection.getState().selectAccount(null);
      clear();
    },
  });
  const current = destinations.find((item) => item.to === location.pathname);

  return (
    <div className={`console-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          {collapsed ? <button className="sidebar-brand-logo" type="button" aria-label="Open sidebar" title="Open sidebar" onClick={() => setCollapsed(false)}><img src="/corex.svg" alt="CoreX" /></button> : <div className="sidebar-brand-logo"><img src="/corex.svg" alt="CoreX" /></div>}
          {!collapsed && <div className="sidebar-brand-copy"><strong>COREX</strong><span>TRADING CONSOLE</span></div>}
          {!collapsed && <button className="sidebar-toggle-top" type="button" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={() => setCollapsed(true)}><PanelLeftClose size={17} /></button>}
        </div>
        <div className="nav-caption">{!collapsed && "WORKSPACE"}</div>
        <nav aria-label="Primary navigation">
          {destinations.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === "/"} title={collapsed ? label : undefined} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
              <Icon size={17} strokeWidth={1.8} />{!collapsed && <span>{label}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {!collapsed && <div className="sidebar-note"><ShieldCheck size={15} /><span>Server-authoritative<br />operations</span></div>}
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>Console</span><span className="slash">/</span><strong>{current?.label ?? "CoreX"}</strong></div>
          <div className="topbar-actions">
            <span
              className={`engine-health-icon ${engineOnline ? "online" : "offline"}`}
              title={engineHealth.isLoading ? "Checking CoreX engine health" : engineOnline ? "CoreX engine operational" : "CoreX engine offline or degraded"}
              aria-label={engineHealth.isLoading ? "Checking CoreX engine health" : engineOnline ? "CoreX engine operational" : "CoreX engine offline or degraded"}
            >
              {engineOnline ? <Server size={17} /> : <ServerOff size={17} />}
            </span>
            <span className={`connection-signal ${realtimeStatus}`} role="img" aria-label={realtimeStatus === "connected" ? "Network connected" : realtimeStatus === "connecting" || realtimeStatus === "reconnecting" ? "Network connecting" : "Network disconnected"} title={realtimeStatus === "connected" ? "Network connected" : realtimeStatus === "connecting" || realtimeStatus === "reconnecting" ? "Network reconnecting" : "Network disconnected"}>{realtimeStatus === "connected" ? <Wifi size={17} /> : <WifiOff size={17} />}</span>
            <div className="activity-anchor">
              <button className="icon-button activity-trigger" aria-label="Open activity" aria-expanded={activityOpen} title="Recent server activity" onClick={() => setActivityOpen((open) => !open)}>
                <Bell size={17} />
                {activity.length > 0 && <span className="activity-count">{Math.min(activity.length, 99)}</span>}
              </button>
              {activityOpen && (
                <section className="activity-panel" role="dialog" aria-label="Recent server activity">
                  <div className="activity-panel-heading"><strong>Recent activity</strong><button className="quiet-button" onClick={clearActivity}>Clear</button></div>
                  {activity.length ? (
                    <ul className="activity-list">
                      {activity.slice(0, 30).map((event, index) => (
                        <li key={event.meta?.eventId || `${event.type}-${index}`}>
                          <div><strong>{activityTitle(event.type)}</strong><time>{activityTime(event)}</time></div>
                          <p>{activityDetail(event)}</p>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="activity-empty">No recent server events.</p>}
                </section>
              )}
            </div>
            <div className="user-chip"><div className="avatar">{user?.name?.slice(0, 1).toUpperCase() ?? "U"}</div><div className="user-meta"><strong>{user?.name}</strong><span>{user?.role}</span></div></div>
            <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => signOut.mutate()}><LogOut size={17} /></button>
          </div>
        </header>
        <main className="content">
          <Routes>
            <Route path="/backtests" element={<Navigate to="/analysis" replace />} />
            <Route path="*" element={<PersistentPages path={location.pathname} />} />
          </Routes>
        </main>
        <footer className="statusbar"><span><span className="status-dot" />REST client configured</span><span>CoreX Console · F0 foundation</span></footer>
      </div>
    </div>
  );
}

export default function App() {
  const authenticated = useSession((state) => state.authenticated);
  const userId = useSession((state) => state.user?.id ?? null);
  const clear = useSession((state) => state.clear);
  const queryClient = useQueryClient();
  const setRealtimeStatus = useRealtimeState((state) => state.setStatus);
  const pushActivity = useRealtimeState((state) => state.pushActivity);
  const pushRuntimeTelemetry = useRealtimeState((state) => state.pushRuntimeTelemetry);
  const pushMarketCandle = useRealtimeState((state) => state.pushMarketCandle);
  const clearUserRealtimeState = useRealtimeState((state) => state.clearUserRealtimeState);

  useEffect(() => {
    if (!authenticated || !userId) {
      setRealtimeStatus("offline");
      clearUserRealtimeState();
      return;
    }

    const realtime = new CoreXRealtimeClient(
      getWebSocketUrl(),
      { acquireTicket: realtimeApi.acquireTicket },
      undefined,
      userId,
    );
    realtime.subscribe(["feed", "market", "strategy", "system", "execution", "runtime"], ["*"]);
    const unsubscribeStatus = realtime.onStatus((status) => {
      setRealtimeStatus(status);
      // Reconcile snapshots after every connection/reconnection so events missed
      // while offline cannot leave the console displaying stale state.
      if (status === "connected") void queryClient.invalidateQueries();
    });
    const unsubscribeMessages = realtime.onMessage((message) => {
      const { type, payload } = message;
      const normalized = type.toUpperCase();
      const invalidate = (queryKey: readonly unknown[]) => {
        void queryClient.invalidateQueries({ queryKey });
      };
      const record = payload && typeof payload === "object"
        ? payload as Record<string, unknown>
        : {};

      const isRoutineCompilerError = normalized === "SYSTEM_ERROR" && record.source === "strategy_compiler";
      if (ACTIVITY_TYPES.has(normalized) && !isRoutineCompilerError) pushActivity(message);
      if (normalized === "STRATEGY_METRICS_TICK" || normalized === "STRATEGY_PLOT_UPDATE") {
        pushRuntimeTelemetry(message);
      }
      if (normalized === "DATA_TICK" || normalized === "DATA_CANDLE") pushMarketCandle(message);

      if (normalized === "STATUS_UPDATE") {
        const snapshot = payload && typeof payload === "object"
          ? (payload as { systemStatus?: unknown }).systemStatus
          : undefined;
        const parsed = SystemHeartbeatSchema.safeParse(snapshot);
        if (parsed.success) queryClient.setQueryData(["overview", "heartbeat", userId], parsed.data);
        else invalidate(["overview", "heartbeat"]);
      } else if (normalized === "FEED_METRICS") {
        // Feed telemetry is already a complete server snapshot. Cache the
        // validated event directly instead of generating a REST request per tick.
        const parsed = FeedMetricsSchema.safeParse(payload);
        if (parsed.success) queryClient.setQueryData(["overview", "feed", userId], parsed.data);
        else invalidate(["overview", "feed"]);
      } else if (normalized === "MARKET_LOST") {
        invalidate(["overview", "heartbeat"]);
        invalidate(["overview", "feed"]);
      } else if ([
        "STRATEGY_LOADED", "STRATEGY_UNLOADED", "STRATEGY_START",
        "STRATEGY_STOP", "STRATEGY_STATE", "STRATEGY_PARAMS_UPDATED",
        "RUNTIME_STOPPED", "RUNTIME_FAILED", "RUNTIME_MEMORY_WARNING",
      ].includes(normalized)) {
        invalidate(["strategies"]);
        invalidate(["runtimes"]);
      } else if (normalized === "STRATEGY_METRICS_TICK") {
        const runtimeId = String(record.runtimeId || "");
        if (runtimeId) queryClient.setQueryData(["runtimes", "metrics", runtimeId, userId], record);
      } else if (normalized === "STRATEGY_PLOT_UPDATE") {
        const runtimeId = String(record.runtimeId || "");
        if (runtimeId) queryClient.setQueryData(["runtimes", "plots", runtimeId, userId], record);
      } else if (normalized === "STRATEGY_SIGNAL" || normalized === "STRATEGY_SIGNAL_EXECUTED") {
        invalidate(["runtimes"]);
      } else if (normalized === "PARAM_UPDATE" || normalized === "CONFIG_UPDATE") {
        invalidate(["settings"]);
        invalidate(["accounts"]);
      } else if (normalized === "WORKER_STATE") {
        invalidate(["backtests"]);
        invalidate(["overview", "heartbeat"]);
      } else if (normalized === "BACKTEST_PROGRESS") {
        const jobId = String(record.jobId || "");
        if (jobId) {
          queryClient.setQueryData(["backtests", "jobs", jobId, userId], record);
          queryClient.setQueryData(["backtests", "jobs", userId], (current: unknown) => {
            const jobs = Array.isArray(current) ? current as Array<Record<string, unknown>> : [];
            const existing = jobs.find((job) => String(job.id || job.jobId || "") === jobId) || {};
            const updated = { ...existing, ...record, id: jobId };
            return [updated, ...jobs.filter((job) => String(job.id || job.jobId || "") !== jobId)].slice(0, 100);
          });
          if (["DONE", "ERROR", "CANCELLED"].includes(String(record.status || "").toUpperCase())) {
            invalidate(["backtests", userId]);
          }
        }
      } else if ([
        "BACKTEST_UPLOAD_CREATED", "BACKTEST_UPLOAD_DELETED", "BACKTEST_UPLOAD_ARCHIVED",
      ].includes(normalized)) {
        invalidate(["backtests", "uploads"]);
      } else if ([
        "ORDER_CREATED", "ORDER_FILLED", "ORDER_CANCELLED", "ORDER_UPDATED",
        "POSITION_UPDATED", "PORTFOLIO_UPDATED",
      ].includes(normalized)) {
        invalidate(["accounts"]);
        invalidate(["orders"]);
        invalidate(["positions"]);
        invalidate(["portfolio"]);
        invalidate(["runtimes", "telemetry"]);
      } else if (normalized === "RUNTIME_MEMORY_WARNING" || normalized === "RUNTIME_STOPPED") {
        invalidate(["runtimes"]);
      } else if (normalized === "DATA_TICK") {
        const symbol = String(record.symbol || "").toUpperCase();
        if (symbol) queryClient.setQueryData(["market", "ticks", symbol], record);
      } else if (normalized === "DATA_CANDLE") {
        const symbol = String(record.symbol || "").toUpperCase();
        if (symbol) queryClient.setQueryData(["market", "candles", symbol], record);
      } else if (normalized === "SYSTEM_LOG" || normalized === "SYSTEM_ERROR") {
        // These are retained in the activity stream rather than triggering REST reads.
      }
    });
    void realtime.connect();

    return () => {
      unsubscribeMessages();
      unsubscribeStatus();
      realtime.disconnect();
      setRealtimeStatus("offline");
    };
  }, [authenticated, userId, clearUserRealtimeState, pushActivity, pushRuntimeTelemetry, pushMarketCandle, queryClient, setRealtimeStatus]);

  useEffect(() => {
    // Account selection and open strategy buffers are user-owned UI state.
    // Clear them at every authenticated identity boundary, never stop runtimes.
    useAccountSelection.getState().selectAccount(null);
    useStrategyWorkspace.getState().clearWorkspace();
    clearUserRealtimeState();
    setRealtimeStatus("offline");
  }, [userId, clearUserRealtimeState, setRealtimeStatus]);

  useEffect(() => {
    const handleUnauthorized = () => {
      queryClient.clear();
      useAccountSelection.getState().selectAccount(null);
      useStrategyWorkspace.getState().clearWorkspace();
      clearUserRealtimeState();
      clear();
    };
    window.addEventListener("corex:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("corex:unauthorized", handleUnauthorized);
  }, [clear, clearUserRealtimeState, queryClient]);

  return authenticated ? <ConsoleShell key={userId || "authenticated"} /> : <SignIn />;
}