This file is a merged representation of the entire codebase, combined into a single document by Repomix.

# File Summary

## Purpose
This file contains a packed representation of the entire repository's contents.
It is designed to be easily consumable by AI systems for analysis, code review,
or other automated processes.

## File Format
The content is organized as follows:
1. This summary section
2. Repository information
3. Directory structure
4. Repository files (if enabled)
5. Multiple file entries, each consisting of:
  a. A header with the file path (## File: path/to/file)
  b. The full contents of the file in a code block

## Usage Guidelines
- This file should be treated as read-only. Any changes should be made to the
  original repository files, not this packed version.
- When processing this file, use the file path to distinguish
  between different files in the repository.
- Be aware that this file may contain sensitive information. Handle it with
  the same level of security as you would the original repository.

## Notes
- Some files may have been excluded based on .gitignore rules and Repomix's configuration
- Binary files are not included in this packed representation. Please refer to the Repository Structure section for a complete list of file paths, including binary files
- Files matching patterns in .gitignore are excluded
- Files matching default ignore patterns are excluded
- Files are sorted by Git change count (files with more changes are at the bottom)

# Directory Structure
````
public/
  corex.svg
src/
  app/
    App.tsx
    PageErrorBoundary.tsx
  core/
    account/
      selection.ts
    api/
      accounts.ts
      auth.ts
      backtests.ts
      http.ts
      overview.ts
      realtime.ts
      runtimes.ts
      sessionRequests.ts
      settings.ts
      strategies.ts
    auth/
      session.ts
    config/
      runtime.ts
    contracts/
      accounts.ts
      auth.ts
      overview.ts
      runtimes.ts
      settings.ts
      strategies.ts
    realtime/
      client.ts
      state.ts
    ui/
      dialogs.tsx
      FeaturePlaceholder.tsx
      PageLoading.tsx
  features/
    accounts/
      pages/
        AccountsPage.tsx
    analysis/
      pages/
        analysis.css
        analysisCharts.tsx
        AnalysisPage.tsx
        BacktestLauncher.tsx
    backtests/
      pages/
        BacktestsPage.tsx
    docs/
      pages/
        strategy-docs.css
        StrategyDocsPage.tsx
    overview/
      pages/
        OverviewPage.tsx
    runtimes/
      pages/
        RuntimesPage.tsx
    settings/
      pages/
        SettingsPage.tsx
    strategies/
      components/
        ActivityPanel.tsx
        CodeEditor.tsx
        DiagnosticsPanel.tsx
        ParametersPanel.tsx
        PropertiesPanel.tsx
        RuntimePanel.tsx
        RuntimeParameterField.tsx
        StrategyExplorer.tsx
        StrategyTabs.tsx
      lib/
        activity.ts
        params.ts
      pages/
        StrategiesPage.tsx
      state/
        workspace.ts
        workspacePersistence.ts
      runtime-start.css
      strategies-workspace.css
  main.tsx
  styles.css
  vite-env.d.ts
tests/
  account-management-contracts.test.mjs
  analysis-performance.test.mjs
  contracts.test.mjs
  overview-contracts.test.mjs
  realtime-client.test.mjs
  runtime-contracts.test.mjs
  session-isolation.test.mjs
  settings-contracts.test.mjs
  strategy-contracts.test.mjs
  strategy-workspace.test.mjs
.env.example
.gitignore
index.html
package.json
README.md
tsconfig.json
vite.config.ts
````

# Files

## File: public/corex.svg
````xml
<svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="1.5" result="blur" />
      <feComposite in="SourceGraphic" in2="blur" operator="over" />
    </filter>
    <linearGradient id="brandGradient" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#3b82f6" />
      <stop offset="100%" stop-color="#2563eb" />
    </linearGradient>
  </defs>
  
  <path 
    d="M48 16 A24 24 0 1 0 48 48 L39 39 A11 11 0 1 1 39 25 Z" 
    fill="url(#brandGradient)" 
    filter="url(#glow)"
  />
  
  <g fill="#3b82f6" opacity="0.8">
    <rect x="27" y="0" width="10" height="9" rx="1"/>
    <rect x="27" y="55" width="10" height="9" rx="1"/>
    <rect x="0" y="27" width="9" height="10" rx="1"/>
    <rect x="10" y="10" width="10" height="9" rx="1" transform="rotate(45 15 15)"/>
    <rect x="10" y="45" width="10" height="9" rx="1" transform="rotate(-45 15 49)"/>
  </g>
</svg>
````

## File: src/app/App.tsx
````typescript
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
````

## File: src/app/PageErrorBoundary.tsx
````typescript
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  pageName: string;
}

interface State {
  failed: boolean;
  message: string;
}

export class PageErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { failed: true, message: error.message || "Unexpected rendering error." };
  }

  componentDidUpdate(previous: Props) {
    if (previous.pageName !== this.props.pageName && this.state.failed) {
      this.setState({ failed: false, message: "" });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("CoreX page boundary caught an error", {
      page: this.props.pageName,
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  render() {
    if (this.state.failed) {
      return (
        <section className="page">
          <div className="empty-panel" role="alert">
            <h2>This section could not be rendered</h2>
            <p className="boundary-error-detail">{this.state.message}</p>
            <button className="secondary-button" onClick={() => this.setState({ failed: false, message: "" })}>Retry section</button>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
````

## File: src/core/account/selection.ts
````typescript
import { create } from "zustand";

interface AccountSelectionState {
  selectedAccountId: string | null;
  selectAccount: (accountId: string | null) => void;
}

export const useAccountSelection = create<AccountSelectionState>((set) => ({
  selectedAccountId: null,
  selectAccount: (selectedAccountId) => set({ selectedAccountId }),
}));
````

## File: src/core/api/accounts.ts
````typescript
import {
  AccountConnectionResponseSchema,
  AccountConnectionsResponseSchema,
  ConnectorCatalogResponseSchema,
  TradingAccountResponseSchema,
  TradingAccountsResponseSchema,
} from "../contracts/accounts";
import { http } from "./http";

export const accountsApi = {
  async list() {
    const response = await http.get("/api/accounts");
    return TradingAccountsResponseSchema.parse(response.data).payload;
  },
  async create(type: "paper" | "live", label: string) {
    const response = await http.post("/api/accounts", { type, label: label || undefined });
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async setDefault(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/default`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async archive(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/archive`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async restore(accountId: string) {
    const response = await http.patch(`/api/accounts/${encodeURIComponent(accountId)}/restore`);
    return TradingAccountResponseSchema.parse(response.data).payload;
  },
  async connectorCatalog() {
    const response = await http.get("/api/accounts/connector-types");
    return ConnectorCatalogResponseSchema.parse(response.data).payload;
  },
  async connections(accountId: string) {
    const response = await http.get(`/api/accounts/${encodeURIComponent(accountId)}/connections`);
    return AccountConnectionsResponseSchema.parse(response.data).payload;
  },
  async createConnection(accountId: string, connectorType: string, config: Record<string, unknown>, secrets: Record<string, string>) {
    const response = await http.post(`/api/accounts/${encodeURIComponent(accountId)}/connections`, {
      connectorType, config, secrets,
    });
    return AccountConnectionResponseSchema.parse(response.data).payload;
  },
  async updateConnection(accountId: string, connectionId: string, config: Record<string, unknown>, secrets: Record<string, string>) {
    const response = await http.put(
      `/api/accounts/${encodeURIComponent(accountId)}/connections/${encodeURIComponent(connectionId)}`,
      { config, secrets },
    );
    return AccountConnectionResponseSchema.parse(response.data).payload;
  },
  async revokeConnection(accountId: string, connectionId: string) {
    await http.delete(`/api/accounts/${encodeURIComponent(accountId)}/connections/${encodeURIComponent(connectionId)}`);
  },
};
````

## File: src/core/api/auth.ts
````typescript
import { SignInResponseSchema, UserSchema, type CoreXUser } from "../contracts/auth";
import { http } from "./http";

export const authApi = {
  async signIn(email: string, password: string) {
    const response = await http.post("/api/auth/signin", { email, password });
    return SignInResponseSchema.parse(response.data).payload;
  },
  async signUp(name: string, email: string, password: string) {
    const response = await http.post("/api/auth/signup", { name, email, password });
    return SignInResponseSchema.parse(response.data).payload;
  },
  async me(): Promise<CoreXUser> {
    const response = await http.get("/api/auth/me");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The session could not be verified.");
    return UserSchema.parse(body.payload);
  },
  async signOut() {
    await http.post("/api/auth/signout");
  },
};
````

## File: src/core/api/backtests.ts
````typescript
import { http } from "./http";

export interface BacktestReportSummary {
  id: string;
  timestamp: number;
  size: number;
  strategyId: string | null;
  strategyName: string | null;
  symbol: string | null;
  timeframe: string | null;
}

export interface BacktestUploadSummary {
  id: string;
  symbol: string;
  originalname?: string;
  barsCount?: number | null;
  size?: number;
  sizeLabel?: string;
  createdAt?: number;
  dateLabel?: string;
}

export interface BacktestJobSummary {
  id: string;
  type?: string;
  status: string;
  progress?: {
    stage?: string;
    message?: string;
    pct?: number | null;
    steps?: Array<{ stage: string; message: string; pct?: number | null; ts?: number }>;
  };
  error?: string | null;
  result?: unknown;
  createdAt?: string | number;
  updatedAt?: string | number;
}

export interface BacktestRunRequest {
  symbol: string;
  interval: string;
  initialCapital: number;
  dataSource: "ONLINE" | "OFFLINE";
  uploadId?: string;
  accountId?: string;
  dataConnectionId?: string;
  rangeMode: "points" | "dates";
  rangePoints?: number;
  rangeStart?: string;
  rangeEnd?: string;
  includeTrades: boolean;
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopLossPct: number;
  commissionPct: number;
  slippageBps: number;
  spread: number;
  barBudgetMs: number;
  barBudgetStrikes: number;
  batchSize: number;
  allowOutsideUniverse?: boolean;
  params: Record<string, unknown>;
}

function payload<T>(response: { data?: { success?: boolean; payload?: T; message?: string; error?: string } }, fallback: string): T {
  if (!response.data?.success || response.data.payload === undefined) {
    throw new Error(response.data?.message || response.data?.error || fallback);
  }
  return response.data.payload;
}

export const backtestsApi = {
  async list(): Promise<BacktestReportSummary[]> {
    const response = await http.get("/api/backtest");
    const result = payload<unknown>(response, "Backtest reports could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid backtest report list.");
    return result.filter((item: unknown): item is BacktestReportSummary => {
      if (!item || typeof item !== "object") return false;
      const value = item as Record<string, unknown>;
      return typeof value.id === "string" && typeof value.timestamp === "number";
    });
  },

  async get(reportId: string): Promise<Record<string, unknown>> {
    const response = await http.get(`/api/backtest/${encodeURIComponent(reportId)}`);
    return payload<Record<string, unknown>>(response, "The selected report could not be loaded.");
  },

  async uploads(): Promise<BacktestUploadSummary[]> {
    const response = await http.get("/api/backtest/uploads");
    const result = payload<unknown>(response, "Backtest datasets could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid dataset list.");
    return result as BacktestUploadSummary[];
  },

  async upload(file: File, symbol: string): Promise<BacktestUploadSummary> {
    const form = new FormData();
    form.append("dataset", file);
    form.append("symbol", symbol.trim().toUpperCase());
    const response = await http.post("/api/backtest/uploads", form, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return payload<BacktestUploadSummary>(response, "The dataset upload failed.");
  },

  async run(strategyId: string, request: BacktestRunRequest): Promise<{ jobId: string; progressJobId: string; status: string; queuedAt?: string }> {
    const response = await http.post(`/api/backtest/${encodeURIComponent(strategyId)}`, request);
    return payload(response, "The backtest could not be queued.");
  },

  async jobs(): Promise<BacktestJobSummary[]> {
    const response = await http.get("/api/backtest/jobs");
    const result = payload<unknown>(response, "Backtest jobs could not be loaded.");
    if (!Array.isArray(result)) throw new Error("The engine returned an invalid backtest job list.");
    return result as BacktestJobSummary[];
  },

  async job(jobId: string): Promise<BacktestJobSummary> {
    const response = await http.get(`/api/backtest/jobs/${encodeURIComponent(jobId)}`);
    return payload<BacktestJobSummary>(response, "The selected backtest job could not be loaded.");
  },

  async cancel(jobId: string): Promise<{ cancelled: boolean }> {
    const response = await http.post(`/api/backtest/jobs/${encodeURIComponent(jobId)}/cancel`);
    return payload(response, "The backtest cancellation request failed.");
  },

  async deleteUpload(uploadId: string): Promise<void> {
    const response = await http.delete(`/api/backtest/uploads/${encodeURIComponent(uploadId)}`);
    if (!response.data?.success) throw new Error(response.data?.message || response.data?.error || "The dataset could not be deleted.");
  },
};
````

## File: src/core/api/http.ts
````typescript
import axios, { AxiosError } from "axios";
import { runtimeConfig } from "../config/runtime";
import { rotateSessionRequests, sessionRequestSignal } from "./sessionRequests";

const baseURL = runtimeConfig.apiBaseUrl;

let accessToken: string | null = null;

/**
 * Every request belongs to the authenticated session active when it starts.
 * Replacing or clearing that session aborts its outstanding requests so late
 * responses cannot repopulate another user's query cache or form state.
 */
export function setAccessToken(token: string | null) {
  rotateSessionRequests();
  accessToken = token;
}

export function hasAccessToken() {
  return Boolean(accessToken);
}

export interface ApiError {
  code: string;
  message: string;
  status: number;
  details?: unknown;
  /** Compiler/save diagnostics returned alongside a failed validation. */
  diagnostics?: unknown;
  /** Field-level validation errors (e.g. parameter patch failures). */
  errors?: unknown;
}

export const http = axios.create({
  baseURL,
  timeout: 12_000,
  headers: { "Content-Type": "application/json" },
});

http.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  config.signal = sessionRequestSignal(config.signal as AbortSignal | undefined);
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401 && accessToken) {
      setAccessToken(null);
      window.dispatchEvent(new Event("corex:unauthorized"));
    }
    return Promise.reject(error);
  },
);

export function toApiError(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{
      error?: unknown;
      message?: unknown;
      details?: unknown;
      diagnostics?: unknown;
      errors?: unknown;
    }>;
    const body = axiosError.response?.data;
    const code = typeof body?.error === "string" ? body.error : "REQUEST_FAILED";
    // Some legacy routes put a human-readable sentence in `error` (for example
    // "Strategy already exists"). Preserve it instead of replacing it with the
    // generic axios status message.
    const codeLike = /^[A-Z0-9_]+$/.test(code);
    const message = typeof body?.message === "string"
      ? body.message
      : !codeLike
        ? code
        : code === "INVALID_CREDENTIALS"
          ? "Email or password is incorrect, or this account is not present in the connected CoreX database."
          : axiosError.response?.status === 500 && code === "REQUEST_FAILED"
            ? "The CoreX API could not be reached or returned an unexpected server error. Check that the engine is running, then retry."
            : axiosError.message || "The request could not be completed.";
    return {
      code,
      message,
      status: axiosError.response?.status ?? 0,
      details: body?.details,
      diagnostics: body?.diagnostics,
      errors: body?.errors,
    };
  }
  return {
    code: "UNEXPECTED_ERROR",
    message: error instanceof Error ? error.message : "An unexpected error occurred.",
    status: 0,
  };
}

export const apiBaseUrl = baseURL;
````

## File: src/core/api/overview.ts
````typescript
import { FeedMetricsSchema, SystemHeartbeatSchema } from "../contracts/overview";
import { http } from "./http";

export const overviewApi = {
  async heartbeat() {
    const response = await http.get("/api/system/heartbeat");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The engine did not return a health snapshot.");
    return SystemHeartbeatSchema.parse(body.payload);
  },
  async feedMetrics() {
    const response = await http.get("/api/system/feed/metrics");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The engine did not return feed metrics.");
    return FeedMetricsSchema.parse(body.payload);
  },
};
````

## File: src/core/api/realtime.ts
````typescript
import { z } from "zod";
import { http } from "./http";

const TicketResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    ticket: z.string().min(32),
    expiresAt: z.number().int().positive(),
  }),
});

export const realtimeApi = {
  async acquireTicket() {
    const response = await http.post("/api/auth/ws-ticket");
    return TicketResponseSchema.parse(response.data).payload.ticket;
  },
};
````

## File: src/core/api/runtimes.ts
````typescript
import { RuntimeListSchema } from "../contracts/runtimes";
import { http } from "./http";

export const runtimesApi = {
  async start(strategyId: string, input: { accountId: string; symbol: string; timeframe: string; params?: Record<string, unknown> }) {
    const response = await http.post(`/api/run/start/${encodeURIComponent(strategyId)}`, {
      mode: "PAPER",
      accountId: input.accountId,
      symbol: input.symbol,
      timeframe: input.timeframe,
      params: input.params || {},
    });
    if (!response.data?.success || !response.data?.payload?.runtimeId) {
      throw new Error(response.data?.message || response.data?.error || "Runtime start request failed.");
    }
    return response.data.payload as { runtimeId: string; accountId: string; mode: string; symbol: string };
  },
  async list() {
    const response = await http.get("/api/run/runtimes");
    return RuntimeListSchema.parse(response.data).payload;
  },
  async telemetry(strategyId: string, symbol: string, bars = 600) {
    const response = await http.get(`/api/run/telemetry/${encodeURIComponent(strategyId)}`, {
      params: { symbol, bars },
    });
    if (!response.data?.success || !response.data?.payload) {
      throw new Error(response.data?.message || response.data?.error || "Runtime chart data could not be loaded.");
    }
    return response.data.payload as Record<string, unknown>;
  },
  async stop(strategyId: string, runtimeId: string) {
    const response = await http.post(
      `/api/run/stop/${encodeURIComponent(strategyId)}`,
      { runtimeId },
    );
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Runtime stop request failed.");
    }
  },
  async restart(strategyId: string) {
    const response = await http.post(`/api/run/restart/${encodeURIComponent(strategyId)}`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Runtime restart request failed.");
    }
  },
  async patchParams(strategyId: string, params: Record<string, unknown>) {
    const response = await http.patch(
      `/api/run/params/${encodeURIComponent(strategyId)}`,
      { params },
    );
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Parameter update failed.");
    }
    return response.data as { success: true; message?: string; payload?: Record<string, unknown> };
  },
  async resetParams(strategyId: string) {
    const response = await http.post(`/api/run/params/${encodeURIComponent(strategyId)}/reset`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Parameter reset failed.");
    }
    return response.data as { success: true; payload?: Record<string, unknown> };
  },
};
````

## File: src/core/api/sessionRequests.ts
````typescript
let sessionController = new AbortController();

export function rotateSessionRequests() {
  sessionController.abort();
  sessionController = new AbortController();
}

export function sessionRequestSignal(existing?: AbortSignal): AbortSignal {
  return existing
    ? AbortSignal.any([existing, sessionController.signal])
    : sessionController.signal;
}
````

## File: src/core/api/settings.ts
````typescript
import { EngineSettingsResponseSchema, type EngineSettings } from "../contracts/settings";
import { http } from "./http";

export const settingsApi = {
  async getEngine() {
    const response = await http.get("/api/settings/engine");
    return EngineSettingsResponseSchema.parse(response.data).payload;
  },
  async updateEngine(settings: Partial<EngineSettings>) {
    const response = await http.patch("/api/settings/engine", { settings });
    return EngineSettingsResponseSchema.parse(response.data).payload;
  },
};
````

## File: src/core/api/strategies.ts
````typescript
import {
  StrategyDetailSchema,
  StrategyListSchema,
  StrategyMutationResponseSchema,
  StrategySaveResponseSchema,
  StrategySchemaStateResponseSchema,
  ValidateResponseSchema,
  type StrategyDetail,
  type StrategySaveResult,
  type StrategySchemaState,
  type StrategySummary,
  type ValidateResult,
} from "../contracts/strategies";
import { http } from "./http";

export type { StrategySummary } from "../contracts/strategies";

interface Envelope {
  success?: boolean;
  payload?: { id?: string };
  message?: string;
  error?: string;
}

function mutationId(data: unknown, fallback: string) {
  const parsed = StrategyMutationResponseSchema.safeParse(data);
  return parsed.success ? parsed.data.payload?.id || fallback : fallback;
}

export const strategiesApi = {
  async list(): Promise<StrategySummary[]> {
    const response = await http.get("/api/strategies");
    return StrategyListSchema.parse(response.data).payload;
  },

  async get(id: string): Promise<StrategyDetail> {
    const response = await http.get(`/api/strategies/${encodeURIComponent(id)}`);
    return StrategyDetailSchema.parse(response.data).payload;
  },

  async create(name: string): Promise<string> {
    const response = await http.post("/api/strategies", { name });
    const body = response.data as Envelope;
    if (!body.success || !body.payload?.id) {
      throw new Error(body.message || body.error || "Strategy creation failed.");
    }
    return body.payload.id;
  },

  async remove(id: string) {
    const response = await http.delete(`/api/strategies/${encodeURIComponent(id)}`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Strategy deletion failed.");
    }
  },

  /** Dry-run the authoritative compiler without persisting anything. */
  async validate(id: string, code: string): Promise<ValidateResult> {
    const response = await http.post(
      `/api/strategies/${encodeURIComponent(id)}/validate`,
      { code },
    );
    return ValidateResponseSchema.parse(response.data).payload;
  },

  /** Persist source. `baseUpdatedAt` enables stale-write rejection (409). */
  async save(id: string, code: string, baseUpdatedAt?: number | null): Promise<StrategySaveResult> {
    const response = await http.put(
      `/api/strategies/${encodeURIComponent(id)}`,
      { code, ...(baseUpdatedAt != null ? { baseUpdatedAt } : {}) },
    );
    return StrategySaveResponseSchema.parse(response.data).payload;
  },

  async rename(id: string, newName: string): Promise<{ id: string; updatedAt: number | null }> {
    const response = await http.patch(
      `/api/strategies/${encodeURIComponent(id)}/rename`,
      { newName },
    );
    const parsed = StrategyMutationResponseSchema.parse(response.data);
    const payload = parsed.payload;
    const nextId = payload?.id || payload?.name;
    if (!nextId) throw new Error("The server did not confirm the new strategy identity.");
    return { id: nextId, updatedAt: payload?.updatedAt ?? null };
  },

  async duplicate(id: string, name: string): Promise<string> {
    const response = await http.post(
      `/api/strategies/${encodeURIComponent(id)}/duplicate`,
      { name },
    );
    return mutationId(response.data, name);
  },

  async updateMetadata(id: string, description: string) {
    const response = await http.patch(
      `/api/strategies/${encodeURIComponent(id)}/metadata`,
      { description },
    );
    return StrategyMutationResponseSchema.parse(response.data).payload;
  },

  /** Compile the stored source on demand and return its parameter schema. */
  async schemaState(id: string): Promise<StrategySchemaState> {
    const response = await http.get(`/api/strategies/${encodeURIComponent(id)}/schema`);
    return StrategySchemaStateResponseSchema.parse(response.data).payload;
  },
};
````

## File: src/core/auth/session.ts
````typescript
import { create } from "zustand";
import type { CoreXUser } from "../contracts/auth";
import { setAccessToken } from "../api/http";

interface SessionState {
  user: CoreXUser | null;
  authenticated: boolean;
  establish: (token: string, user: CoreXUser) => void;
  clear: () => void;
}

export const useSession = create<SessionState>((set) => ({
  user: null,
  authenticated: false,
  establish: (token, user) => {
    setAccessToken(token);
    set({ user, authenticated: true });
  },
  clear: () => {
    setAccessToken(null);
    set({ user: null, authenticated: false });
  },
}));
````

## File: src/core/config/runtime.ts
````typescript
export const runtimeConfig = {
  apiBaseUrl: import.meta.env.VITE_API_URL || "",
};

export function getWebSocketUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const target = new URL("/ws", window.location.href);
  target.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return target.toString();
}
````

## File: src/core/contracts/accounts.ts
````typescript
import { z } from "zod";

export const TradingAccountSchema = z.object({
  accountId: z.string().min(1),
  userId: z.string().min(1),
  type: z.enum(["paper", "live"]),
  label: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export const TradingAccountsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(TradingAccountSchema),
});

export const TradingAccountResponseSchema = z.object({
  success: z.literal(true),
  payload: TradingAccountSchema,
});

export const ConnectorFieldSchema = z.object({
  type: z.string().optional(),
  required: z.boolean().optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  description: z.string().optional(),
}).passthrough();

const ConnectorAxisSchema = z.string().transform((value) => {
  const normalized = value.trim().toLowerCase().replaceAll("_", "-").replaceAll(" ", "-");
  if (["data", "market", "market-data", "marketdata", "feed", "data-provider", "data-source", "historical-data"].includes(normalized) || normalized.includes("market") || normalized.includes("feed")) return "data" as const;
  if (["execution", "broker", "trade", "execution-provider", "trading", "order-routing"].includes(normalized) || normalized.includes("broker") || normalized.includes("execution") || normalized.includes("trade")) return "execution" as const;
  return "other" as const;
},);

export const ConnectorCatalogItemSchema = z.object({
  connectorType: z.string().min(1),
  axis: ConnectorAxisSchema,
  schema: z.object({
    config: z.record(z.string(), ConnectorFieldSchema).default({}),
    secrets: z.array(z.string()).default([]),
  }).passthrough(),
});

export const ConnectorCatalogResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(ConnectorCatalogItemSchema),
});

export const AccountConnectionSchema = z.object({
  connectionId: z.string().min(1),
  accountId: z.string().min(1),
  connectorType: z.string().min(1),
  axis: ConnectorAxisSchema.nullable().optional(),
  status: z.string(),
  settingsVersion: z.number(),
  hasSecrets: z.boolean(),
  maskedKeys: z.record(z.string(), z.string()),
  config: z.record(z.string(), z.unknown()),
});

export const AccountConnectionsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(AccountConnectionSchema),
});

export const AccountConnectionResponseSchema = z.object({
  success: z.literal(true),
  payload: AccountConnectionSchema,
});

export type TradingAccount = z.infer<typeof TradingAccountSchema>;
export type ConnectorCatalogItem = z.infer<typeof ConnectorCatalogItemSchema>;
export type AccountConnection = z.infer<typeof AccountConnectionSchema>;
````

## File: src/core/contracts/auth.ts
````typescript
import { z } from "zod";

export const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.string(),
  status: z.string().optional(),
  subscriptionTier: z.string().optional(),
  lastLoginAt: z.string().nullable().optional(),
});

export const SignInResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    token: z.string().min(1),
    sessionId: z.string().optional(),
    user: UserSchema,
  }),
});

export type CoreXUser = z.infer<typeof UserSchema>;

export const AccountSchema = z.object({
  accountId: z.string(),
  userId: z.string(),
  type: z.enum(["paper", "live"]),
  label: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export const AccountsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(AccountSchema),
});

export type TradingAccount = z.infer<typeof AccountSchema>;
````

## File: src/core/contracts/overview.ts
````typescript
import { z } from "zod";

const NumericText = z.union([z.string(), z.number()]).nullable().optional();

export const SystemHeartbeatSchema = z.object({
  status: z.string(),
  uptime: z.string(),
  uptimeSeconds: z.number(),
  db: z.string(),
  worker: z.string(),
  resources: z.object({
    cpu: NumericText,
    cpuPct: NumericText,
    ram: NumericText,
    ramUsedMb: NumericText,
    ramTotalMb: NumericText,
    ramPct: NumericText,
  }).passthrough(),
  connectivity: z.object({
    marketData: z.string(),
    marketDataDetail: z.unknown().optional(),
    latency: NumericText,
  }).passthrough(),
}).passthrough();

export const FeedMetricsSchema = z.object({
  broker: z.object({
    provider: z.string().optional(),
    source: z.string().optional(),
    connected: z.boolean(),
    websocketEnabled: z.boolean(),
    state: z.string(),
    lastLatency: NumericText,
    reconnectAttempts: NumericText,
    nextReconnectAt: NumericText,
    lastDisconnectAt: NumericText,
    lastDisconnectReason: z.string().nullable().optional(),
    symbols: z.array(z.string()),
  }).passthrough(),
  engine: z.record(z.string(), z.unknown()),
}).passthrough();

export type SystemHeartbeat = z.infer<typeof SystemHeartbeatSchema>;
export type FeedMetrics = z.infer<typeof FeedMetricsSchema>;
````

## File: src/core/contracts/runtimes.ts
````typescript
import { z } from "zod";

const RuntimeDeliverySchema = z.object({
  receivedTicks: z.number().default(0),
  processedTicks: z.number().default(0),
  failedTicks: z.number().default(0),
  lastTickAt: z.number().default(0),
});

const RuntimeSchema = z.object({
  runtimeId: z.string().min(1),
  strategyId: z.string().min(1),
  strategyName: z.string().min(1),
  accountId: z.string().nullable(),
  symbol: z.string(),
  mode: z.string(),
  state: z.string(),
  status: z.string(),
  startedAt: z.number(),
  uptimeSeconds: z.number(),
  dataDelivery: RuntimeDeliverySchema,
});

export const RuntimeListSchema = z.object({
  success: z.literal(true),
  payload: z.array(RuntimeSchema),
});

export type RuntimeSummary = z.infer<typeof RuntimeSchema>;
````

## File: src/core/contracts/settings.ts
````typescript
import { z } from "zod";

export const EngineSettingsSchema = z.object({
  userId: z.string().nullable().optional(),
  maxConcurrentStrategies: z.number().int().min(1),
  defaultPaperBalance: z.number().positive(),
  defaultTimeframe: z.string().min(1),
  defaultMode: z.string().min(1),
  riskMaxDailyLossPct: z.number().nullable(),
  riskMaxPositionPct: z.number().nullable(),
  notifications: z.record(z.string(), z.unknown()),
});

export const EngineSettingsResponseSchema = z.object({
  success: z.literal(true),
  payload: EngineSettingsSchema,
});

export type EngineSettings = z.infer<typeof EngineSettingsSchema>;
````

## File: src/core/contracts/strategies.ts
````typescript
import { z } from "zod";

/**
 * Parameter schema as produced by corex-strategy-engine ParamSchema.serialize /
 * the persisted `schema` JSONB column. Only fields the engine actually emits are
 * modelled; unknown keys are preserved so future additions are not dropped.
 */
export const ParamSpecSchema = z.object({
  type: z.string().optional(),
  default: z.unknown().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  minLength: z.number().optional(),
  maxLength: z.number().optional(),
  pattern: z.string().optional(),
}).passthrough();

export const ParamSchemaMap = z.record(z.string(), ParamSpecSchema);

const StrategySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  symbols: z.array(z.string()).default([]),
  schema: ParamSchemaMap.default({}),
  schemaStatus: z.string().optional(),
  params: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.number().nullable().optional(),
  lastModified: z.number().nullable().optional(),
  status: z.string().optional(),
});

export const StrategyListSchema = z.object({
  success: z.literal(true),
  payload: z.array(StrategySchema),
});

export const StrategyDetailSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    id: z.string().min(1),
    code: z.string(),
    description: z.string().nullable().optional(),
    schema: ParamSchemaMap.default({}),
    params: z.record(z.string(), z.unknown()).default({}),
    scriptHash: z.string().nullable().optional(),
    createdAt: z.number().nullable().optional(),
    updatedAt: z.number().nullable().optional(),
  }),
});

export const DiagnosticSchema = z.object({
  severity: z.string().default("error"),
  message: z.string(),
  code: z.string().optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
}).passthrough();

export const DiagnosticsSchema = z.array(DiagnosticSchema);

export const ValidateResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    valid: z.boolean(),
    checkedSource: z.string().default("unsaved"),
    checkedAt: z.number(),
    diagnostics: z.array(DiagnosticSchema).default([]),
    schema: ParamSchemaMap.default({}),
    symbols: z.array(z.string()).default([]),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const StrategySaveResponseSchema = z.object({
  success: z.literal(true),
  message: z.string().optional(),
  payload: z.object({
    id: z.string().min(1),
    code: z.string(),
    description: z.string().nullable().optional(),
    schema: ParamSchemaMap.default({}),
    params: z.record(z.string(), z.unknown()).default({}),
    updatedAt: z.number().nullable().optional(),
  }),
});

export const StrategySchemaStateResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    status: z.string(),
    schema: ParamSchemaMap.default({}),
    error: z.string().optional(),
  }),
});

export const StrategyMutationResponseSchema = z.object({
  success: z.literal(true),
  message: z.string().optional(),
  payload: z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
    updatedAt: z.number().nullable().optional(),
  }).partial().optional(),
});

export type StrategySummary = z.infer<typeof StrategySchema>;
export type StrategyDetail = z.infer<typeof StrategyDetailSchema>["payload"];
export type ParamSpec = z.infer<typeof ParamSpecSchema>;
export type ParamSpecMap = z.infer<typeof ParamSchemaMap>;
export type StrategyDiagnostic = z.infer<typeof DiagnosticSchema>;
export type ValidateResult = z.infer<typeof ValidateResponseSchema>["payload"];
export type StrategySaveResult = z.infer<typeof StrategySaveResponseSchema>["payload"];
export type StrategySchemaState = z.infer<typeof StrategySchemaStateResponseSchema>["payload"];
````

## File: src/core/realtime/client.ts
````typescript
import { z } from "zod";

export type RealtimeStatus = "offline" | "connecting" | "connected" | "reconnecting";

const RealtimeEnvelopeSchema = z.object({
  type: z.string().min(1),
  payload: z.unknown(),
  meta: z.object({
    schema: z.literal("corex.ws.v1"),
    eventId: z.string().optional(),
    ts: z.number().optional(),
    channel: z.string().optional(),
    userId: z.string().optional(),
    accountId: z.string().nullable().optional(),
    runtimeId: z.string().optional(),
    strategyId: z.string().optional(),
  }).passthrough(),
}).passthrough();

export interface RealtimeTicketProvider {
  acquireTicket: () => Promise<string>;
}

export interface RealtimeMessage {
  type: string;
  payload: unknown;
  meta?: {
    schema?: string;
    eventId?: string;
    ts?: number;
    channel?: string;
    userId?: string;
    accountId?: string | null;
    runtimeId?: string;
    strategyId?: string;
  };
}

type Listener = (message: RealtimeMessage) => void;
type StatusListener = (status: RealtimeStatus) => void;

/**
 * Browser WebSocket cannot attach an Authorization header. This client therefore
 * obtains a short-lived, single-use ticket and never places a reusable JWT in the URL.
 * The server validates the original session again when the upgrade is accepted.
 */
export class CoreXRealtimeClient {
  private socket: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private seenEventIds = new Set<string>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private channels = new Set<string>(["status"]);
  private symbols = new Set<string>();
  private readonly url: string;
  private readonly tickets: RealtimeTicketProvider;
  private readonly socketFactory: (url: string) => WebSocket;
  private readonly expectedUserId?: string;

  constructor(
    url: string,
    tickets: RealtimeTicketProvider,
    socketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
    expectedUserId?: string,
  ) {
    this.url = url;
    this.tickets = tickets;
    this.socketFactory = socketFactory;
    this.expectedUserId = expectedUserId;
  }

  onMessage(listener: Listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  onStatus(listener: StatusListener) { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener); }

  subscribe(channels: string[], symbols: string[] = []) {
    channels.forEach((channel) => this.channels.add(channel));
    symbols.forEach((symbol) => this.symbols.add(symbol.toUpperCase()));
    this.sendSubscription("SUBSCRIBE", channels, symbols);
  }

  unsubscribe(channels: string[], symbols: string[] = []) {
    channels.forEach((channel) => this.channels.delete(channel));
    symbols.forEach((symbol) => this.symbols.delete(symbol.toUpperCase()));
    this.sendSubscription("UNSUBSCRIBE", channels, symbols);
  }

  async connect() {
    if (!this.stopped) return;
    this.stopped = false;
    await this.open();
  }

  disconnect() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.close(1000, "Client shutdown");
    this.socket = null;
    this.setStatus("offline");
  }

  private async open() {
    if (this.stopped) return;
    this.setStatus(this.attempt ? "reconnecting" : "connecting");
    try {
      const ticket = await this.tickets.acquireTicket();
      if (this.stopped) return;
      if (!ticket || ticket.length > 2048) throw new Error("Invalid realtime ticket.");
      const target = new URL(this.url);
      target.searchParams.set("ticket", ticket);
      const socket = this.socketFactory(target.toString());
      this.socket = socket;
      socket.onopen = () => {
        this.attempt = 0;
        this.setStatus("connected");
        this.sendSubscription("SUBSCRIBE", [...this.channels], [...this.symbols]);
      };
      socket.onmessage = (event) => this.receive(String(event.data));
      socket.onerror = () => socket.close();
      socket.onclose = () => {
        if (this.socket === socket) this.socket = null;
        if (!this.stopped) this.scheduleReconnect();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private receive(raw: string) {
    try {
      const parsed = RealtimeEnvelopeSchema.parse(JSON.parse(raw)) as RealtimeMessage;
      // Server-side user scoping is authoritative. This client-side check is
      // defense in depth against a misrouted user-owned event.
      if (this.expectedUserId && parsed.meta?.userId && parsed.meta.userId !== this.expectedUserId) return;
      const id = parsed.meta?.eventId;
      if (id && this.seenEventIds.has(id)) return;
      if (id) {
        this.seenEventIds.add(id);
        if (this.seenEventIds.size > 2_000) this.seenEventIds.clear();
      }
      this.listeners.forEach((listener) => listener(parsed));
    } catch {
      // Malformed frames are contained; they never take down the app shell.
    }
  }

  private sendSubscription(type: "SUBSCRIBE" | "UNSUBSCRIBE", channels: string[], symbols: string[]) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ type, payload: { channels, symbols } }));
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.setStatus("reconnecting");
    const delay = Math.min(30_000, 750 * 2 ** this.attempt);
    const jitter = Math.floor(Math.random() * Math.min(1_000, delay / 3));
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.open();
    }, delay + jitter);
  }

  private setStatus(status: RealtimeStatus) {
    this.statusListeners.forEach((listener) => listener(status));
  }
}
````

## File: src/core/realtime/state.ts
````typescript
import { create } from "zustand";
import type { RealtimeMessage, RealtimeStatus } from "./client";

interface RuntimeTelemetry {
  metrics: RealtimeMessage[];
  plots: RealtimeMessage[];
}

export interface MarketCandle {
  symbol: string;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface RealtimeState {
  status: RealtimeStatus;
  activity: RealtimeMessage[];
  runtimeTelemetry: Record<string, RuntimeTelemetry>;
  marketCandles: Record<string, MarketCandle[]>;
  setStatus: (status: RealtimeStatus) => void;
  pushActivity: (message: RealtimeMessage) => void;
  pushRuntimeTelemetry: (message: RealtimeMessage) => void;
  pushMarketCandle: (message: RealtimeMessage) => void;
  clearActivity: () => void;
  clearUserRealtimeState: () => void;
}

const EMPTY_CANDLES: MarketCandle[] = [];

export const useRealtimeState = create<RealtimeState>((set) => ({
  status: "offline",
  activity: [],
  runtimeTelemetry: {},
  marketCandles: {},
  setStatus: (status) => set({ status }),
  pushActivity: (message) => set((state) => {
    const eventId = message.meta?.eventId;
    if (eventId && state.activity.some((item) => item.meta?.eventId === eventId)) return state;
    return { activity: [message, ...state.activity].slice(0, 100) };
  }),
  pushRuntimeTelemetry: (message) => set((state) => {
    const payload = message.payload && typeof message.payload === "object"
      ? message.payload as Record<string, unknown>
      : {};
    const runtimeId = String(message.meta?.runtimeId || payload.runtimeId || "");
    if (!runtimeId) return state;
    const kind = message.type.toUpperCase() === "STRATEGY_METRICS_TICK" ? "metrics" : "plots";
    const current = state.runtimeTelemetry[runtimeId] || { metrics: [], plots: [] };
    const existing = current[kind];
    const eventId = message.meta?.eventId;
    if (eventId && existing.some((item) => item.meta?.eventId === eventId)) return state;
    return {
      runtimeTelemetry: {
        ...state.runtimeTelemetry,
        [runtimeId]: { ...current, [kind]: [message, ...existing].slice(0, 300) },
      },
    };
  }),
  pushMarketCandle: (message) => set((state) => {
    const payload = message.payload && typeof message.payload === "object"
      ? message.payload as Record<string, unknown>
      : {};
    const nested = payload.candle && typeof payload.candle === "object"
      ? payload.candle as Record<string, unknown>
      : payload;
    const symbol = String(nested.symbol || payload.symbol || "").trim().toUpperCase();
    const rawTime = Number(nested.time ?? nested.timestamp ?? nested.ts ?? message.meta?.ts);
    const time = rawTime > 0 && rawTime < 1_000_000_000_000 ? rawTime * 1000 : rawTime;
    if (!symbol || !Number.isFinite(time)) return state;
    const previous = state.marketCandles[symbol] || [];
    const isTick = message.type.toUpperCase() === "DATA_TICK";
    let candle: MarketCandle;
    if (isTick) {
      const price = Number(nested.price ?? nested.mid ?? nested.close);
      if (!Number.isFinite(price) || price <= 0) return state;
      const bucket = Math.floor(time / 60_000) * 60_000;
      const current = previous.find((item) => item.time === bucket);
      candle = current
        ? { ...current, high: Math.max(current.high, price), low: Math.min(current.low, price), close: price, volume: current.volume + Number(nested.volume || 0) }
        : { symbol, time: bucket, open: price, high: price, low: price, close: price, volume: Number(nested.volume || 0) };
    } else {
      const open = Number(nested.open);
      const high = Number(nested.high);
      const low = Number(nested.low);
      const close = Number(nested.close);
      if (![open, high, low, close].every(Number.isFinite)) return state;
      candle = { symbol, time, open, high, low, close, volume: Number(nested.volume || 0) };
    }
    const withoutSameTime = previous.filter((item) => item.time !== candle.time);
    return {
      marketCandles: {
        ...state.marketCandles,
        [symbol]: [...withoutSameTime, candle].sort((a, b) => a.time - b.time).slice(-1000),
      },
    };
  }),
  clearActivity: () => set({ activity: [] }),
  clearUserRealtimeState: () => set({ activity: [], runtimeTelemetry: {}, marketCandles: {} }),
}));

export { EMPTY_CANDLES };
````

## File: src/core/ui/dialogs.tsx
````typescript
import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

interface ConfirmDialogProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Shared confirmation dialog for destructive or irreversible workspace actions. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className={`confirm-dialog ${tone}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="confirm-dialog-icon"><AlertTriangle size={22} /></div>
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="confirm-dialog-actions">
          <button className="quiet-button" type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button
            className={tone === "danger" ? "danger-button" : "primary-button"}
            type="button"
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface TextPromptDialogProps {
  title: string;
  description: string;
  label: string;
  value: string;
  placeholder?: string;
  confirmLabel: string;
  busy?: boolean;
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Shared single-value prompt used for create, rename and duplicate. */
interface UnsavedChangesDialogProps {
  name: string;
  busy?: boolean;
  error?: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Three-way guard shown before closing a tab with unsaved source. */
export function UnsavedChangesDialog({
  name,
  busy = false,
  error,
  onSave,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  return (
    <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <div className="confirm-dialog warn" role="dialog" aria-modal="true" aria-label="Unsaved changes">
        <div className="confirm-dialog-icon"><AlertTriangle size={22} /></div>
        <h2>Unsaved changes</h2>
        <p>
          <strong>{name}</strong> has source changes the engine has not received.
          Save before closing, or discard them permanently.
        </p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="confirm-dialog-actions three-way">
          <button className="quiet-button" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="danger-button" type="button" onClick={onDiscard} disabled={busy}>Discard</button>
          <button className="primary-button" type="button" onClick={onSave} disabled={busy}>{busy ? "Saving…" : "Save & close"}</button>
        </div>
      </div>
    </div>
  );
}

export function TextPromptDialog({
  title,
  description,
  label,
  value,
  placeholder,
  confirmLabel,
  busy = false,
  error,
  hint,
  onChange,
  onSubmit,
  onCancel,
}: TextPromptDialogProps) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <form
        className="account-modal strategy-prompt"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
      >
        <div className="account-modal-heading">
          <div>
            <p className="eyebrow">STRATEGY</p>
            <h2>{title}</h2>
            <p className="muted">{description}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onCancel} disabled={busy}>✕</button>
        </div>
        <div className="account-modal-form">
          <label className="account-field">
            <span>{label}</span>
            <input
              autoFocus
              type="text"
              value={value}
              maxLength={64}
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
              disabled={busy}
              required
            />
            {hint && <small>{hint}</small>}
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="account-modal-actions">
            <button type="button" className="quiet-button" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="submit" className="primary-button" disabled={busy || !value.trim()}>{busy ? "Working…" : confirmLabel}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
````

## File: src/core/ui/FeaturePlaceholder.tsx
````typescript
import { SlidersHorizontal } from "lucide-react";

interface Props {
  title: string;
  description: string;
}

export function FeaturePlaceholder({ title, description }: Props) {
  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">COREX CONSOLE</p>
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>
      </div>
      <div className="empty-panel">
        <div className="empty-icon"><SlidersHorizontal size={20} /></div>
        <h2>Foundation is ready</h2>
        <p>This module will be implemented against its verified REST and event contracts. No sample trading data is displayed.</p>
      </div>
    </section>
  );
}
````

## File: src/core/ui/PageLoading.tsx
````typescript
export function PageLoading() {
  return (
    <section className="page" aria-live="polite" aria-busy="true">
      <div className="page-heading">
        <div><div className="loading-line short" /><div className="loading-line long" /></div>
      </div>
      <div className="loading-panel">
        <div className="loading-line medium" />
        <div className="loading-line long" />
      </div>
    </section>
  );
}
````

## File: src/features/accounts/pages/AccountsPage.tsx
````typescript
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Archive, CirclePlus, KeyRound, Link2, Radio, RefreshCw, ShieldCheck, Star, Unplug, Wallet } from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import type { AccountConnection, ConnectorCatalogItem, TradingAccount } from "../../../core/contracts/accounts";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";

function prettyProvider(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function AccountCard({
  account,
  selected,
  onSelect,
  onDefault,
  onArchive,
  busy,
}: {
  account: TradingAccount;
  selected: boolean;
  onSelect: () => void;
  onDefault: () => void;
  onArchive: () => void;
  busy: boolean;
}) {
  const archived = account.status === "archived";
  return (
    <article className={`account-card ${selected ? "selected" : ""} ${archived ? "archived" : ""}`}>
      <button className="account-card-select" onClick={onSelect} disabled={archived}>
        <span className={`account-type-icon ${account.type}`}><Wallet size={18} /></span>
        <span className="account-card-info">
          <strong>{account.label || `${account.type.toUpperCase()} account`}</strong>
          <small>{account.accountId}</small>
        </span>
        <span className={`status-tag ${archived ? "bad" : account.type === "live" ? "warn" : "good"}`}>
          {archived ? "ARCHIVED" : account.type.toUpperCase()}
        </span>
      </button>
      <div className="account-card-footer">
        {account.isDefault && !archived ? <span className="default-indicator"><Star size={12} fill="currentColor" /> Default</span> : <span />}
        <div className="account-card-actions">
          {!archived && !account.isDefault && (
            <button className="quiet-button" onClick={onDefault} disabled={busy}>Make default</button>
          )}
          {!archived && (
            <button className="icon-button danger-icon" aria-label={`Archive ${account.label || account.type} account`} title="Archive account" onClick={onArchive} disabled={busy}>
              <Archive size={14} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function ConnectionCard({
  connection,
  onRevoke,
  onEdit,
  busy,
}: {
  connection: AccountConnection;
  onRevoke: () => void;
  onEdit: () => void;
  busy: boolean;
}) {
  return (
    <article className="connection-card">
      <div className="connection-card-main">
        <div className="connection-provider-icon"><Radio size={17} /></div>
        <div className="connection-card-info">
          <strong>{prettyProvider(connection.connectorType)}</strong>
          <span>{connection.axis === "execution" ? "Execution provider" : connection.axis === "data" ? "Market-data provider" : "Other connector"} · Version {connection.settingsVersion} · {connection.connectionId.slice(0, 12)}</span>
        </div>
        <span className={`status-tag ${connection.status === "active" ? "good" : "neutral"}`}>{connection.status === "active" ? "CONFIGURED" : "REVOKED"}</span>
      </div>
      <div className="connection-card-details">
        <span><KeyRound size={12} /> {connection.hasSecrets ? "Credentials stored" : "No credentials stored"}</span>
        {Object.entries(connection.maskedKeys).map(([key, value]) => (
          <span key={key}>{key}: {value}</span>
        ))}
        {Object.entries(connection.config).map(([key, value]) => (
          <span key={key}>{key}: {String(value)}</span>
        ))}
      </div>
      <div className="connection-card-actions">
        <button className="quiet-button" onClick={onEdit} disabled={busy || connection.status !== "active"}>Edit settings</button>
        <button className="quiet-button" disabled={busy || connection.status === "revoked"} onClick={onRevoke}>
          <Unplug size={12} /> Revoke
        </button>
      </div>
    </article>
  );
}

function ConnectionForm({
  accountId,
  catalog,
  existing,
  onCreated,
  onCancel,
}: {
  accountId: string;
  catalog: ConnectorCatalogItem[];
  existing?: AccountConnection;
  onCreated: () => void;
  onCancel?: () => void;
}) {
  const [connectorType, setConnectorType] = useState(existing?.connectorType || catalog[0]?.connectorType || "");
  const [config, setConfig] = useState<Record<string, string | number | boolean>>(
    () => (existing?.config || {}) as Record<string, string | number | boolean>
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const selected = catalog.find((item) => item.connectorType === connectorType) || catalog[0];
  const create = useMutation({
    mutationFn: () => existing
      ? accountsApi.updateConnection(accountId, existing.connectionId, config, secrets)
      : accountsApi.createConnection(accountId, connectorType, config, secrets),
    onSuccess: () => {
      setConfig({});
      setSecrets({});
      setError("");
      onCreated();
    },
    onError: (reason) => setError(toApiError(reason).message),
  });

  useEffect(() => {
    if (!catalog.some((item) => item.connectorType === connectorType)) {
      setConnectorType(catalog[0]?.connectorType || "");
    }
  }, [catalog, connectorType]);

  const fields = Object.entries(selected?.schema.config || {});
  const secretFields = selected?.schema.secrets || [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const missingSecret = existing ? null : secretFields.find((field) => !secrets[field]?.trim());
    if (missingSecret) {
      setError(`Enter the ${missingSecret} credential to create this connection.`);
      return;
    }
    create.mutate();
  };

  return (
    <form className="connection-form" onSubmit={submit}>
      <div className="connection-form-heading">
        <div><strong>{existing ? "Edit provider connection" : "Add provider connection"}</strong><p className="muted">Credentials are encrypted by the server and never returned in full.</p></div>
        <span className="connection-form-icon"><Link2 size={17} /></span>
      </div>
      <label className="account-field">
        <span>Provider</span>
        <select value={connectorType} disabled={Boolean(existing)} onChange={(event) => { setConnectorType(event.target.value); setConfig({}); setSecrets({}); }}>
          {catalog.map((item) => <option key={item.connectorType} value={item.connectorType}>{prettyProvider(item.connectorType)} · {item.axis === "execution" ? "Execution" : item.axis === "data" ? "Market data" : "Other"}</option>)}
        </select>
      </label>
      {fields.map(([name, definition]) => (
        <label className="account-field" key={name}>
          <span>{prettyProvider(name)} {definition.required && <b>*</b>}</span>
          {definition.type === "boolean" ? (
            <input
              type="checkbox"
              checked={Boolean(config[name] ?? definition.default ?? false)}
              onChange={(event) => setConfig((current) => ({ ...current, [name]: event.target.checked }))}
            />
          ) : (
            <input
              type={definition.type === "number" ? "number" : "text"}
              required={Boolean(definition.required)}
              value={String(config[name] ?? definition.default ?? "")}
              placeholder={definition.default === undefined ? "" : String(definition.default)}
              onChange={(event) => setConfig((current) => ({
                ...current,
                [name]: definition.type === "number" && event.target.value !== "" ? Number(event.target.value) : event.target.value,
              }))}
            />
          )}
          {definition.description && <small>{definition.description}</small>}
        </label>
      ))}
      {secretFields.map((field) => (
        <label className="account-field" key={field}>
          <span>{prettyProvider(field)} credential {!existing && <b>*</b>}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={secrets[field] || ""}
            required={!existing}
            placeholder={existing ? "Leave blank to keep current credential" : ""}
            onChange={(event) => setSecrets((current) => ({ ...current, [field]: event.target.value }))}
          />
        </label>
      ))}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="connection-form-actions">
        {onCancel && <button className="quiet-button" type="button" onClick={onCancel} disabled={create.isPending}>Cancel</button>}
        <button className="primary-button" type="submit" disabled={create.isPending || !selected}>
          <CirclePlus size={14} /> {create.isPending ? "Saving connection…" : existing ? "Update connection" : "Save connection"}
        </button>
      </div>
    </form>
  );
}

export default function AccountsPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const [newType, setNewType] = useState<"paper" | "live">("paper");
  const [newLabel, setNewLabel] = useState("");
  const [formError, setFormError] = useState("");
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "accounts" | "connectors" | "funds">("overview");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showConnectorModal, setShowConnectorModal] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    | { type: "archive-account"; accountId: string; label: string }
    | { type: "revoke-connection"; accountId: string; connectionId: string; label: string }
    | null
  >(null);
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const catalog = useQuery({ queryKey: ["connector-catalog"], queryFn: accountsApi.connectorCatalog });
  const activeAccounts = (accounts.data || []).filter((account) => account.status !== "archived");
  const selectedAccount = activeAccounts.find((account) => account.accountId === selectedAccountId)
    || activeAccounts.find((account) => account.isDefault)
    || activeAccounts[0];
  const connections = useQuery({
    queryKey: ["account-connections", selectedAccount?.accountId, userId],
    queryFn: () => accountsApi.connections(selectedAccount!.accountId),
    enabled: Boolean(selectedAccount),
  });

  useEffect(() => {
    // A trading-account switch must never leave an old account's connector
    // form, credentials, confirmation target or error visible in the new context.
    setEditingConnectionId(null);
    setShowConnectorModal(false);
    setConfirmAction(null);
    setActionError("");
    setNotice("");
    if (selectedAccount && selectedAccount.accountId !== selectedAccountId) selectAccount(selectedAccount.accountId);
    if (!selectedAccount && selectedAccountId) selectAccount(null);
  }, [selectedAccount?.accountId, selectedAccountId, selectAccount]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["accounts"] }),
      queryClient.invalidateQueries({ queryKey: ["account-connections"] }),
    ]);
  };

  const create = useMutation({
    mutationFn: () => accountsApi.create(newType, newLabel.trim()),
    onSuccess: async (account) => {
      setNewLabel("");
      setFormError("");
      setShowCreateModal(false);
      setNotice(`${account.label || account.type.toUpperCase() + " account"} created successfully.`);
      selectAccount(account.accountId);
      setActiveTab("accounts");
      await invalidate();
    },
    onError: (reason) => setFormError(toApiError(reason).message),
  });
  const setDefault = useMutation({
    mutationFn: accountsApi.setDefault,
    onSuccess: async (account) => {
      selectAccount(account.accountId);
      setNotice("Default account updated.");
      await invalidate();
    },
  });
  const archive = useMutation({
    mutationFn: accountsApi.archive,
    onSuccess: async (_account, accountId) => {
      setConfirmAction(null);
      setActionError("");
      if (selectedAccountId === accountId) selectAccount(null);
      setNotice("Account archived. Historical records remain available.");
      await invalidate();
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });
  const restore = useMutation({
    mutationFn: accountsApi.restore,
    onSuccess: async (account) => {
      setActionError("");
      setNotice("Account restored and available for new runtime selection.");
      selectAccount(account.accountId);
      await invalidate();
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });
  const revoke = useMutation({
    mutationFn: ({ accountId, connectionId }: { accountId: string; connectionId: string }) =>
      accountsApi.revokeConnection(accountId, connectionId),
    onSuccess: () => {
      setConfirmAction(null);
      setActionError("");
      setNotice("Provider connection revoked.");
      return queryClient.invalidateQueries({ queryKey: ["account-connections", selectedAccount?.accountId] });
    },
    onError: (reason) => { setConfirmAction(null); setActionError(toApiError(reason).message); },
  });

  const paperCount = activeAccounts.filter((account) => account.type === "paper").length;
  const liveCount = activeAccounts.filter((account) => account.type === "live").length;
  const archivedAccounts = (accounts.data || []).filter((account) => account.status === "archived");

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CONFIGURATION / ACCOUNTS</p>
          <h1>Trading accounts</h1>
          <p className="muted">Separate PAPER and LIVE account identities, each with its own provider connections.</p>
        </div>
        <span className="live-update-hint"><ShieldCheck size={14} /> Account-scoped configuration</span>
      </div>

      {setDefault.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Default account was not changed</strong><p>{toApiError(setDefault.error).message}</p></div></div>}
      {archive.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Account was not archived</strong><p>{toApiError(archive.error).message}</p></div></div>}
      {restore.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Account was not restored</strong><p>{toApiError(restore.error).message}</p></div></div>}
      {revoke.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Provider connection was not revoked</strong><p>{toApiError(revoke.error).message}</p></div></div>}
      {actionError && <div className="notice-card error-notice" role="alert"><AlertTriangle size={18} /><div><strong>Action could not be completed</strong><p>{actionError}</p><button className="quiet-button" onClick={() => setActionError("")}>Dismiss</button></div></div>}
      {notice && <div className="account-toast" role="status"><ShieldCheck size={15} /><span>{notice}</span><button type="button" aria-label="Dismiss notification" onClick={() => setNotice("")}>×</button></div>}

      <nav className="account-primary-tabs" aria-label="Trading account navigation">
        <button className={activeTab === "overview" ? "active" : ""} onClick={() => setActiveTab("overview")}><Wallet size={15} /> Overview</button>
        <button className={activeTab === "accounts" ? "active" : ""} onClick={() => setActiveTab("accounts")}><Archive size={15} /> Accounts <span>{accounts.isSuccess ? accounts.data.length : "—"}</span></button>
        <button className={activeTab === "connectors" ? "active" : ""} onClick={() => setActiveTab("connectors")}><Radio size={15} /> Data &amp; Connectors</button>
        <button className={activeTab === "funds" ? "active" : ""} onClick={() => setActiveTab("funds")}><ShieldCheck size={15} /> Funds &amp; Risk</button>
      </nav>

      {accounts.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /></div>}
      {accounts.isError && <div className="account-empty-state"><div className="empty-icon"><AlertTriangle size={26} /></div><h2>We couldn't load your accounts</h2><p>{toApiError(accounts.error).message}</p><button className="primary-button" onClick={() => void accounts.refetch()}><RefreshCw size={14} /> Try again</button></div>}

      {accounts.isSuccess && activeTab === "overview" && (
        <div className="account-page-content">
          {activeAccounts.length === 0 ? (
            <div className="account-empty-state">
              <div className="empty-icon"><Wallet size={30} /></div>
              <p className="eyebrow">GET STARTED</p>
              <h2>No trading accounts yet</h2>
              <p>Create your first PAPER account to test strategies safely. Once created, manage its identity, data providers and financial controls in the tabs above.</p>
              <button className="primary-button" onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}><CirclePlus size={15} /> Create your first account</button>
            </div>
          ) : (
            <>
              <div className="account-overview-header"><div><p className="eyebrow">ACCOUNT CENTRE</p><h2>Your trading accounts at a glance</h2><p className="muted">A single place to manage account identities, data connections and financial controls.</p></div><button className="primary-button" onClick={() => { setNewType("paper"); setFormError(""); setShowCreateModal(true); }}><CirclePlus size={14} /> Create account</button></div>
              <div className="account-overview-stats">
                <div><span>Active accounts</span><strong>{activeAccounts.length}</strong></div>
                <div><span>PAPER accounts</span><strong>{paperCount}</strong></div>
                <div><span>LIVE accounts</span><strong>{liveCount}</strong></div>
                <div><span>Archived accounts</span><strong>{archivedAccounts.length}</strong></div>
                <div><span>Connections on selected account</span><strong>{connections.isSuccess ? connections.data.length : connections.isLoading ? "…" : "—"}</strong></div>
              </div>
              <div className="account-default-summary">
                <div><span className="eyebrow">DEFAULT ACCOUNT</span><strong>{(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).label || `${(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).type.toUpperCase()} account`}</strong><small>{(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).type.toUpperCase()} · {(activeAccounts.find((account) => account.isDefault) || activeAccounts[0]).accountId}</small></div>
                <button className="quiet-button" onClick={() => setActiveTab("accounts")}>Manage accounts <span aria-hidden="true">→</span></button>
              </div>
              <div className="account-overview-links"><button onClick={() => setActiveTab("connectors")}><Radio size={15} /><span><strong>Data &amp; Connectors</strong><small>Configure account-owned market data and broker connections</small></span><span>→</span></button><button onClick={() => setActiveTab("funds")}><ShieldCheck size={15} /><span><strong>Funds &amp; Risk</strong><small>View journal-backed funding, balances and risk controls</small></span><span>→</span></button></div>
            </>
          )}
        </div>
      )}

      {accounts.isSuccess && activeTab === "accounts" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Accounts</h2><p className="muted">Select an account to make it active for account-specific configuration.</p></div><div className="account-toolbar-actions"><button className="quiet-button" onClick={() => void Promise.all([accounts.refetch(), catalog.refetch(), selectedAccount ? connections.refetch() : Promise.resolve()])} disabled={accounts.isFetching || catalog.isFetching || connections.isFetching}><RefreshCw size={12} /> Refresh</button><button className="primary-button" onClick={() => { setFormError(""); setShowCreateModal(true); }}><CirclePlus size={14} /> Create account</button></div></div>
          {activeAccounts.length ? <div className="account-list">{activeAccounts.map((account) => <AccountCard key={account.accountId} account={account} selected={account.accountId === selectedAccount?.accountId} onSelect={() => selectAccount(account.accountId)} onDefault={() => setDefault.mutate(account.accountId)} onArchive={() => { setActionError(""); setConfirmAction({ type: "archive-account", accountId: account.accountId, label: account.label || account.type.toUpperCase() + " account" }); }} busy={setDefault.isPending || archive.isPending} />)}</div> : <div className="account-empty-state compact"><div className="empty-icon"><Wallet size={25} /></div><h2>No active accounts</h2><p>Create a PAPER account to start testing strategies.</p><button className="primary-button" onClick={() => setShowCreateModal(true)}><CirclePlus size={14} /> Create account</button></div>}
          {archivedAccounts.length > 0 && <details className="archived-account-list"><summary><Archive size={13} /> Archived accounts ({archivedAccounts.length})</summary><p className="muted">Archived accounts are retained records, not active trading accounts. They remain available here so historical orders, trades and reports keep their account references.</p>{archivedAccounts.map((account) => <div key={account.accountId}><span>{account.label || account.type.toUpperCase()} · {account.accountId}</span><span className="archived-account-actions"><span>Archived</span><button className="quiet-button" onClick={() => restore.mutate(account.accountId)} disabled={restore.isPending}>Restore</button></span></div>)}</details>}
          {selectedAccount && <div className="selected-account-summary"><div><span className="eyebrow">SELECTED ACCOUNT</span><h3>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</h3><small>{selectedAccount.accountId} · {selectedAccount.type.toUpperCase()} · {selectedAccount.status}</small></div><div className="selected-account-actions">{selectedAccount.isDefault ? <span className="default-indicator"><Star size={12} fill="currentColor" /> Default account</span> : <button className="quiet-button" onClick={() => setDefault.mutate(selectedAccount.accountId)} disabled={setDefault.isPending}>Make default</button>}<button className="quiet-button" onClick={() => setActiveTab("connectors")}>Manage data &amp; connectors →</button></div></div>}
        </div>
      )}

      {accounts.isSuccess && activeTab === "connectors" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Data &amp; Connectors</h2><p className="muted">Manage the data and execution providers assigned to each trading account.</p></div><label className="account-context-picker"><span>ACCOUNT</span><select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)}>{activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}</select></label></div>
          {!selectedAccount ? <div className="account-empty-state compact"><div className="empty-icon"><Radio size={25} /></div><h2>Create an account first</h2><p>Provider connections belong to a trading account. Create one before configuring connectors.</p><button className="primary-button" onClick={() => setActiveTab("accounts")}>Go to Accounts</button></div> : <>
            <div className="selected-account-context"><span>MANAGING CONNECTORS FOR</span><strong>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</strong><small>{selectedAccount.accountId}</small></div>
            <div className="account-section-heading compact-heading"><div><h3>Provider connections</h3><p className="muted">Each connection owns its credentials and versioned settings. Multiple instances of a provider are supported. Configured means saved securely; it is not a live connectivity check.</p></div><button className="primary-button" onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }} disabled={!catalog.data}><CirclePlus size={14} /> Add connector</button></div>
            {connections.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /></div>}
            {connections.isError && <div className="notice-card error-notice"><AlertTriangle size={17} /><div><strong>Could not load connections</strong><p>{toApiError(connections.error).message}</p><button className="quiet-button" onClick={() => void connections.refetch()}>Try again</button></div></div>}
            {connections.data?.length ? <div className="connections-grid">{connections.data.map((connection) => <ConnectionCard key={connection.connectionId} connection={connection} onEdit={() => { setEditingConnectionId(connection.connectionId); setShowConnectorModal(true); }} onRevoke={() => { setActionError(""); setConfirmAction({ type: "revoke-connection", accountId: selectedAccount.accountId, connectionId: connection.connectionId, label: prettyProvider(connection.connectorType) }); }} busy={revoke.isPending} />)}</div> : connections.isSuccess && <div className="account-empty-state compact"><div className="empty-icon"><Link2 size={23} /></div><h3>No connectors configured</h3><p>Connect a supported data or execution provider to this account. You can add more than one connection, including multiple instances of the same provider.</p><button className="primary-button" onClick={() => { setEditingConnectionId(null); setShowConnectorModal(true); }} disabled={!catalog.data}><CirclePlus size={14} /> Add first connector</button></div>}
            {catalog.isError && <p className="form-error" role="alert">Provider catalogue unavailable: {toApiError(catalog.error).message}</p>}
          </>}
        </div>
      )}

      {accounts.isSuccess && activeTab === "funds" && (
        <div className="account-page-content">
          <div className="account-section-heading"><div><h2>Funds &amp; Risk</h2><p className="muted">Account-owned financial state and risk configuration.</p></div><label className="account-context-picker"><span>ACCOUNT</span><select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)}>{activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}</select></label></div>
          {!selectedAccount ? <div className="account-empty-state compact"><div className="empty-icon"><Wallet size={25} /></div><h2>No account selected</h2><p>Create or select an account before viewing its financial workspace.</p><button className="primary-button" onClick={() => setActiveTab("accounts")}>Go to Accounts</button></div> : <div className="account-ledger-placeholder"><div className="empty-icon"><ShieldCheck size={25} /></div><span className="eyebrow">ACCOUNTING JOURNAL</span><h3>Ledger-backed funds &amp; risk controls</h3><p>Funding, withdrawals, balances, equity, realized and unrealized P&amp;L, and account-level risk limits must be powered by the accounting journal. The current account API does not expose these ledger-backed operations yet, so no editable balance or simulated figures are shown here.</p><div><strong>{selectedAccount.label || `${selectedAccount.type.toUpperCase()} account`}</strong><small>{selectedAccount.accountId}</small></div></div>}
        </div>
      )}

      {confirmAction && <div className="modal-backdrop confirm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !archive.isPending && !revoke.isPending) setConfirmAction(null); }}><div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="account-confirm-title" aria-describedby="account-confirm-description">
        <div className="confirm-dialog-icon"><AlertTriangle size={23} /></div>
        <h2 id="account-confirm-title">{confirmAction.type === "archive-account" ? "Archive this account?" : "Revoke this connection?"}</h2>
        <p id="account-confirm-description">{confirmAction.type === "archive-account"
          ? `“${confirmAction.label}” will be removed from active account selection. Its historical records and provider connection records will be retained. You can restore the account later. Any active runtime will prevent archiving.`
          : `“${confirmAction.label}” will no longer be available for new runtime assignments. Its saved history remains retained; credentials will not be displayed again.`}</p>
        <div className="confirm-dialog-actions">
          <button className="quiet-button" onClick={() => setConfirmAction(null)} disabled={archive.isPending || revoke.isPending}>Cancel</button>
          <button className="danger-button" onClick={() => {
            if (confirmAction.type === "archive-account") archive.mutate(confirmAction.accountId);
            else revoke.mutate({ accountId: confirmAction.accountId, connectionId: confirmAction.connectionId });
          }} disabled={archive.isPending || revoke.isPending}>{archive.isPending || revoke.isPending ? "Working…" : confirmAction.type === "archive-account" ? "Archive account" : "Revoke connection"}</button>
        </div>
      </div></div>}

      {showCreateModal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !create.isPending) setShowCreateModal(false); }}><div className="account-modal" role="dialog" aria-modal="true" aria-labelledby="create-account-title">
        <div className="account-modal-heading"><div><p className="eyebrow">NEW ACCOUNT</p><h2 id="create-account-title">Create trading account</h2><p className="muted">The account will belong to your signed-in user.</p></div><button className="icon-button" aria-label="Close" onClick={() => setShowCreateModal(false)} disabled={create.isPending}>×</button></div>
        <form className="account-modal-form" onSubmit={(event) => { event.preventDefault(); setFormError(""); create.mutate(); }}>
          <label className="account-field"><span>Account type</span><select value={newType} onChange={(event) => setNewType(event.target.value as "paper" | "live")}><option value="paper">PAPER · Simulated execution</option><option value="live">LIVE · Broker execution</option></select></label>
          <label className="account-field"><span>Account label (optional)</span><input value={newLabel} onChange={(event) => setNewLabel(event.target.value)} maxLength={80} placeholder={newType === "paper" ? "e.g. Strategy testing" : "e.g. Main brokerage"} /></label>
          {newType === "live" && <div className="account-info-note"><AlertTriangle size={14} /><span>LIVE execution is currently disabled. This creates the account identity only.</span></div>}
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <div className="account-modal-actions"><button type="button" className="quiet-button" onClick={() => setShowCreateModal(false)} disabled={create.isPending}>Cancel</button><button type="submit" className="primary-button" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create account"}</button></div>
        </form>
      </div></div>}

      {showConnectorModal && selectedAccount && catalog.data && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowConnectorModal(false); }}><div className="account-modal connector-modal" role="dialog" aria-modal="true" aria-labelledby="connector-modal-title">
        <div className="account-modal-heading"><div><p className="eyebrow">ACCOUNT CONNECTOR</p><h2 id="connector-modal-title">{editingConnectionId ? "Edit connection" : "Add provider connection"}</h2><p className="muted">{selectedAccount.label || selectedAccount.type.toUpperCase()} · credentials remain protected.</p></div><button className="icon-button" aria-label="Close" onClick={() => setShowConnectorModal(false)}>×</button></div>
        <ConnectionForm key={`${selectedAccount.accountId}-${editingConnectionId || "new"}`} accountId={selectedAccount.accountId} catalog={catalog.data} existing={connections.data?.find((connection) => connection.connectionId === editingConnectionId)} onCreated={() => { setEditingConnectionId(null); setShowConnectorModal(false); setNotice(editingConnectionId ? "Connector settings updated." : "Provider connection created."); void queryClient.invalidateQueries({ queryKey: ["account-connections", selectedAccount.accountId] }); }} onCancel={() => { setShowConnectorModal(false); setEditingConnectionId(null); }} />
      </div></div>}

    </section>
  );
}
````

## File: src/features/analysis/pages/analysis.css
````css
/* ════════════ Analysis workspace: chart-first terminal layout ════════════
   One shell, no floating cards. Panes are separated by 1px lines:
   toolbar  →  [ chart stage | inspector ]  →  bottom dock                  */

.analysis-shell{--stage:#0f1620;--row-line:rgba(37,50,67,.55);position:relative;display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100%;min-height:560px;background:var(--bg);color:var(--text);font-size:11px}
.analysis-shell button{font:inherit}
.analysis-shell :focus-visible{outline:1px solid var(--accent);outline-offset:-1px}
.analysis-shell .good{color:var(--good)}
.analysis-shell .bad{color:var(--bad)}
.analysis-shell .warn{color:var(--warn)}

/* ── toolbar ── */
.analysis-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:42px;padding:0 10px 0 8px;border-bottom:1px solid var(--line);background:var(--panel)}
.analysis-toolbar-id{display:flex;align-items:center;gap:10px;min-width:0;overflow:hidden;white-space:nowrap}
.analysis-toolbar-actions{display:flex;align-items:center;gap:8px;flex:none}
.analysis-stepper{display:flex;align-items:center;gap:2px;padding-right:8px;border-right:1px solid var(--line)}
.analysis-stepper .icon-button{width:26px;height:26px}
.analysis-title{padding-left:6px;font-size:14px}
.analysis-symbol{font-size:14px;letter-spacing:-.01em}
.analysis-tf{padding:2px 6px;border-radius:4px;background:var(--panel-2);color:var(--muted);font-size:10px}
.analysis-strategy-name{overflow:hidden;text-overflow:ellipsis;color:var(--muted);font-size:11px}
.analysis-stat{display:inline-flex;align-items:center;gap:5px;padding-left:10px;border-left:1px solid var(--line);font-size:11px;font-variant-numeric:tabular-nums}
.analysis-stat i{color:var(--muted);font-style:normal}
.analysis-mode{padding:2px 5px;border:1px solid var(--line);border-radius:4px;color:var(--muted);font-size:9px;font-style:normal;font-weight:700;letter-spacing:.04em}
.analysis-mode.paper{color:#8dbbff;border-color:rgba(104,166,255,.35);background:rgba(104,166,255,.08)}
.analysis-mode.live{color:#f0bf70;border-color:rgba(231,180,93,.4);background:rgba(231,180,93,.09)}
.analysis-toolbar .status-tag,.analysis-wl-main .analysis-mode{font-size:9px}
.analysis-toolbar .analysis-start-backtest{display:flex;align-items:center;gap:6px;height:30px;margin:0;padding:0 12px}

/* ── body: chart stage + inspector ── */
.analysis-body{display:flex;min-height:0}
.analysis-stage{position:relative;flex:1;min-width:0;min-height:0;background:var(--stage)}
.analysis-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;padding:24px;text-align:center;color:var(--muted)}
.analysis-empty svg{color:#8ebaff}
.analysis-empty strong{color:var(--text);font-size:12px}
.analysis-empty p{max-width:440px;margin:0;font-size:11px;line-height:1.6}

/* ── chart ── */
.pc{position:absolute;inset:0;outline:0;user-select:none}
.pc:focus-visible{box-shadow:inset 0 0 0 1px var(--accent)}
.pc-svg{display:block;touch-action:none;cursor:crosshair}
.pc-svg.dragging{cursor:grabbing}
.pc-grid{stroke:rgba(145,161,181,.09);stroke-width:1}
.pc-axis-line{stroke:var(--line);stroke-width:1}
.pc-axis-text{fill:var(--muted);font-size:10px;font-variant-numeric:tabular-nums}
.pc-candle line{stroke-width:1}
.pc-candle rect{stroke-width:.5}
.pc-candle.up line,.pc-candle.up rect{stroke:var(--good);fill:var(--good)}
.pc-candle.down line,.pc-candle.down rect{stroke:var(--bad);fill:var(--bad)}
.pc-vol.up{fill:rgba(67,198,154,.28)}
.pc-vol.down{fill:rgba(238,119,119,.28)}
.pc-mark polygon{fill:var(--warn);stroke:#0f1620;stroke-width:1}
.pc-last line{stroke-width:1;stroke-dasharray:3 3}
.pc-last text{fill:#07111f;font-size:10px;font-weight:700;font-variant-numeric:tabular-nums}
.pc-last.up line{stroke:var(--good)}
.pc-last.up rect{fill:var(--good)}
.pc-last.down line{stroke:var(--bad)}
.pc-last.down rect{fill:var(--bad)}
.pc-cross{pointer-events:none}
.pc-cross line{stroke:rgba(145,161,181,.5);stroke-width:1;stroke-dasharray:3 3}
.pc-cross rect{fill:#2a3a4f}
.pc-cross text{fill:var(--text);font-size:10px;font-variant-numeric:tabular-nums}
.pc-legend{position:absolute;top:8px;left:12px;display:grid;gap:3px;max-width:calc(100% - 200px);pointer-events:none}
.pc-legend-title{display:flex;align-items:baseline;gap:8px}
.pc-legend-title strong{font-size:13px}
.pc-legend-title span{color:var(--muted);font-size:10px}
.pc-legend-values{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:11px;font-variant-numeric:tabular-nums}
.pc-legend-values i{margin-right:3px;color:var(--muted);font-style:normal}
.pc-pos{color:var(--good)}
.pc-neg{color:var(--bad)}
.pc-vol-label{color:var(--muted)}
.pc-notice{width:fit-content;padding:2px 7px;border:1px solid rgba(231,180,93,.3);border-radius:4px;color:var(--warn);font-size:10px}
.pc-tools{position:absolute;top:6px;display:flex;gap:4px}
.pc-tools button{display:flex;align-items:center;gap:4px;height:24px;padding:0 7px;border:1px solid var(--line);border-radius:5px;background:rgba(19,27,37,.9);color:var(--muted);font-size:10px}
.pc-tools button:hover{color:var(--text);border-color:#35465c}

/* ── inspector ── */
.analysis-side{position:relative;display:flex;flex-direction:column;flex:none;width:var(--side-w);min-width:0;border-left:1px solid var(--line);background:var(--panel)}
.analysis-side-section{display:flex;flex-direction:column;min-height:0;border-bottom:1px solid var(--line)}
.analysis-side-section.grow{flex:1;border-bottom:0}
.analysis-section-head{display:flex;align-items:center;gap:6px;width:100%;height:32px;padding:0 10px;border:0;border-bottom:1px solid var(--line);background:var(--panel-2);color:var(--text);text-align:left}
.analysis-section-head strong{font-size:11px}
.analysis-section-head span{margin-left:auto;color:var(--muted);font-size:10px}
.analysis-section-head .chev{color:var(--muted);transition:transform .15s}
.analysis-section-head .chev.closed{transform:rotate(-90deg)}
.analysis-segmented{display:flex;gap:2px;margin:8px 10px;padding:2px;border:1px solid var(--line);border-radius:6px;background:#0e151e}
.analysis-segmented button{flex:1;height:22px;border:0;border-radius:4px;background:transparent;color:var(--muted);font-size:10px}
.analysis-segmented button span{margin-left:3px;opacity:.75}
.analysis-segmented button.active{background:var(--panel-2);color:var(--text)}
.analysis-watchlist{max-height:232px;overflow:auto}
.analysis-wl-row{display:grid;grid-template-columns:8px minmax(0,1fr) auto;align-items:center;gap:9px;width:100%;padding:7px 12px 7px 10px;border:0;border-left:2px solid transparent;border-bottom:1px solid var(--row-line);background:transparent;color:var(--text);text-align:left}
.analysis-wl-row:hover{background:rgba(255,255,255,.03)}
.analysis-wl-row.selected{border-left-color:var(--accent);background:var(--accent-soft)}
.analysis-wl-dot{width:7px;height:7px;border-radius:50%;background:#66758a}
.analysis-wl-dot.good{background:var(--good)}
.analysis-wl-dot.warn{background:var(--warn)}
.analysis-wl-dot.bad{background:var(--bad)}
.analysis-wl-main{display:grid;gap:2px;min-width:0}
.analysis-wl-main strong{display:flex;align-items:center;gap:6px;font-size:12px}
.analysis-wl-main>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:10px}
.analysis-wl-side{display:grid;gap:2px;text-align:right;color:var(--muted);font-size:10px;font-variant-numeric:tabular-nums}

/* tabs shared by inspector and dock */
.analysis-tabs{display:flex;align-items:center;gap:2px;height:34px;padding:0 4px;border-bottom:1px solid var(--line)}
.analysis-tabs button:not(.icon-button){display:flex;align-items:center;gap:6px;height:100%;padding:0 10px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--muted);font-size:11px}
.analysis-tabs button.active{border-bottom-color:var(--accent);color:var(--text)}
.analysis-tabs button span:not(.spacer){min-width:16px;padding:1px 5px;border-radius:9px;background:var(--panel-2);font-size:9px;text-align:center}
.analysis-tabs .spacer{flex:1}
.analysis-side-body{flex:1;min-height:0;overflow:auto;padding-bottom:10px}

/* key/value + sparkline rows (replace the old stat and metric cards) */
.analysis-group-title{display:flex;align-items:baseline;gap:8px;margin:0;padding:12px 12px 4px;color:var(--muted);font-size:10px;font-weight:600}
.analysis-group-title small{font-weight:400;opacity:.8}
.analysis-kv{margin:0;padding:0 12px}
.analysis-kv>div{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid var(--row-line)}
.analysis-kv dt{color:var(--muted)}
.analysis-kv dd{margin:0;text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.analysis-spark-list{list-style:none;margin:0;padding:0}
.analysis-spark-row{display:grid;grid-template-columns:minmax(0,1fr) 84px minmax(48px,auto);align-items:center;gap:10px;padding:7px 12px;border-bottom:1px solid var(--row-line)}
.analysis-spark-row>div{display:grid;min-width:0}
.analysis-spark-row>div span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-transform:capitalize}
.analysis-spark-row>div small{color:var(--muted);font-size:10px}
.analysis-spark-row strong{font-size:12px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.analysis-spark{display:block;width:84px;height:24px}
.analysis-spark polyline{fill:none;stroke:var(--accent);stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.analysis-spark.up polyline{stroke:var(--good)}
.analysis-spark.down polyline{stroke:var(--bad)}
.analysis-spark.flat line{stroke:var(--line);stroke-dasharray:2 3}
.analysis-note{display:flex;align-items:flex-start;gap:6px;margin:0;padding:12px;color:var(--muted);font-size:11px;line-height:1.6}
.analysis-note svg{flex:none;margin-top:2px;color:var(--warn)}
.analysis-note a{color:#8ebaff}

/* ── resize handles ── */
.analysis-resizer{position:absolute;z-index:6;background:transparent}
.analysis-resizer.x{top:0;bottom:0;left:-3px;width:6px;cursor:col-resize}
.analysis-resizer.y{top:-3px;left:0;right:0;height:6px;cursor:row-resize}
.analysis-resizer:hover,.analysis-resizer.active,.analysis-resizer:focus-visible{background:rgba(104,166,255,.55)}

/* ── dock ── */
.analysis-dock{position:relative;display:flex;flex-direction:column;min-height:0;max-height:72vh;border-top:1px solid var(--line);background:var(--panel)}
.analysis-dock.collapsed{height:auto}
.analysis-dock.maximized{position:absolute;z-index:20;inset:42px 0 0 0;max-height:none}
.analysis-dock-body{flex:1;min-height:0;overflow:auto;padding-bottom:12px;scroll-padding-bottom:20px}

/* tables: sticky header, dense rows */
.analysis-table{width:100%;border-collapse:collapse;font-size:11px}
.analysis-table th{position:sticky;top:0;z-index:1;padding:5px 10px;border-bottom:1px solid var(--line);background:var(--panel-2);color:var(--muted);font-weight:500;text-align:left}
.analysis-table td{padding:4px 10px;border-bottom:1px solid var(--row-line);vertical-align:top;overflow-wrap:anywhere}
.analysis-table .num{text-align:right;font-variant-numeric:tabular-nums}
.analysis-table time{color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.analysis-table td.strong{font-weight:600;white-space:nowrap}
.analysis-table.compact td{padding:4px 6px 4px 12px;font-size:10px}
.analysis-table.compact td:last-child{color:var(--muted)}

/* reports */
.analysis-reports{display:grid;grid-template-columns:minmax(200px,260px) minmax(0,1fr);grid-template-rows:minmax(0,1fr);height:100%;min-height:0}
.analysis-report-list{min-height:0;overflow:auto;padding-bottom:18px;scroll-padding-bottom:18px;border-right:1px solid var(--line)}
.analysis-report-row{display:grid;gap:2px;width:100%;padding:7px 12px 7px 10px;border:0;border-left:2px solid transparent;border-bottom:1px solid var(--row-line);background:transparent;color:var(--text);text-align:left}
.analysis-report-row:hover{background:rgba(255,255,255,.03)}
.analysis-report-row.active{border-left-color:var(--accent);background:var(--accent-soft)}
.analysis-report-row strong{font-size:11px}
.analysis-report-row span,.analysis-report-row small{color:var(--muted);font-size:10px}
.analysis-report-detail{min-width:0;min-height:0;overflow:auto;padding:10px 12px 28px;scroll-padding-bottom:28px}
.analysis-report-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.analysis-report-head strong{font-size:12px}
.analysis-report-head span:not(.status-tag){color:var(--muted)}
.analysis-report-head .status-tag{margin-left:auto}
.analysis-stat-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:1px;margin:0 0 12px;border:1px solid var(--line);background:var(--line)}
.analysis-stat-grid>div{padding:7px 9px;background:var(--panel)}
.analysis-stat-grid dt{color:var(--muted);font-size:10px;text-transform:capitalize}
.analysis-stat-grid dd{margin:3px 0 0;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.analysis-report-visuals{display:grid;grid-template-columns:minmax(0,1fr);gap:18px}
.analysis-report-visuals h4,.analysis-trades-section h4{display:flex;align-items:baseline;gap:8px;margin:0 0 8px;color:var(--muted);font-size:11px;font-weight:600}
.analysis-report-visuals h4 small,.analysis-trades-section h4 small{font-weight:400;opacity:.8}
.analysis-area{position:relative;height:280px;border:1px solid var(--line);background:var(--stage)}
.analysis-outcomes{display:grid;gap:10px;width:min(640px,100%);padding:12px 14px;border:1px solid var(--line);background:var(--stage)}
.analysis-outcome-row{display:grid;grid-template-columns:86px minmax(0,1fr) 32px;align-items:center;gap:10px;color:var(--muted);font-size:11px}
.analysis-outcome-row strong{text-align:right;color:var(--text);font-variant-numeric:tabular-nums}
.analysis-outcome-track{height:10px;overflow:hidden;border-radius:6px;background:var(--panel-2)}
.analysis-outcome-track i{display:block;height:100%;min-width:0;border-radius:6px}
.analysis-outcome-track i.win{background:var(--good)}
.analysis-outcome-track i.loss{background:var(--bad)}
.analysis-outcome-track i.flat{background:var(--muted)}
.analysis-outcome-track i.unknown{background:#7b8797}
.analysis-trades-section{min-width:0;margin-top:22px}
.analysis-area svg{position:absolute;inset:0;width:100%;height:100%}
.analysis-area polyline{fill:none;stroke:var(--accent);stroke-width:1.8;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.analysis-area .fill{fill:rgba(104,166,255,.1)}
.analysis-area.up polyline{stroke:var(--good)}
.analysis-area.up .fill{fill:rgba(67,198,154,.1)}
.analysis-area.down polyline{stroke:var(--bad)}
.analysis-area.down .fill{fill:rgba(238,119,119,.1)}
.analysis-area span{position:absolute;left:8px;color:var(--muted);font-size:10px;font-variant-numeric:tabular-nums}
.analysis-area .hi{top:6px}
.analysis-area .lo{bottom:6px}
.analysis-area .end{top:6px;right:8px;left:auto;color:var(--text);font-weight:600}
.analysis-report-raw{margin-top:12px;color:var(--muted);font-size:10px}
.analysis-report-raw summary{cursor:pointer}
.analysis-report-raw pre{max-height:140px;overflow:auto;margin:6px 0 0;padding:8px;border-radius:5px;background:#0c131c;color:#9db4cc;font-size:10px}
.analysis-trades-section{min-width:0}
.analysis-trades-scroll{max-width:100%;overflow:auto;border:1px solid var(--line)}
.analysis-trades-table{min-width:1240px}
.analysis-trades-pagination{position:sticky;bottom:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:4px;padding:10px 8px;border-top:1px solid var(--line);background:var(--panel);color:var(--muted);font-size:10px}
.analysis-trades-pagination>div{display:flex;gap:6px}
.analysis-trades-pagination button{min-height:25px;padding:0 9px;font-size:10px}
.analysis-trades-pagination button:disabled{opacity:.4;cursor:not-allowed}

/* ── responsive: stack chart → inspector → dock and let the page scroll ── */
@media(max-width:900px) and (hover:none) and (pointer:coarse){
  .analysis-shell{display:flex;flex-direction:column;height:auto;min-height:0}
  .analysis-toolbar{flex-wrap:wrap;padding:6px 10px}
  .analysis-toolbar-id{flex-wrap:wrap;white-space:normal;row-gap:6px}
  .analysis-strategy-name,.analysis-stat{display:none}
  .analysis-body{flex-direction:column}
  .analysis-stage{flex:none;height:360px}
  .analysis-side{width:auto;border-left:0;border-top:1px solid var(--line)}
  .analysis-resizer{display:none}
  .analysis-dock{height:auto!important;max-height:none}
  .analysis-dock.maximized{position:static}
  .analysis-dock-max{display:none}
  .analysis-dock-body{max-height:340px}
  .analysis-reports{grid-template-columns:1fr;height:auto}
  .analysis-report-list{max-height:140px;border-right:0;border-bottom:1px solid var(--line)}
  .analysis-report-split{grid-template-columns:1fr}
  .pc-legend{max-width:calc(100% - 24px)}
  .pc-tools{display:none}
}

/* ════════════ Classes still used by BacktestLauncher.tsx (unchanged) ════════════ */
.analysis-section-heading{display:flex;align-items:center;justify-content:space-between;gap:10px;color:var(--muted);font-size:9px}
.analysis-section-heading strong{display:flex;align-items:center;gap:7px;color:var(--text);font-size:10px}
.analysis-section-heading span{font-size:8px}
.analysis-muted{margin:0;color:var(--muted);font-size:9px;line-height:1.6}
.analysis-error{margin:0;color:#e59c9c;font-size:9px;line-height:1.6}
.analysis-note.analysis-error{font-size:11px}
.pc-tools button:disabled{opacity:.35;cursor:default}
.pc-tools button[aria-label="Hide volume"],.pc-tools button[aria-label="Show volume"]{min-width:26px}
.pc-tools button:focus-visible{outline:1px solid var(--accent);outline-offset:1px}
.analysis-backtest-progress-backdrop{position:fixed;z-index:120;inset:0;display:grid;place-items:center;padding:16px;background:rgba(3,8,14,.68);backdrop-filter:blur(5px)}
.analysis-backtest-progress-dialog{display:grid;justify-items:center;gap:12px;width:min(360px,100%);padding:28px 24px;border:1px solid var(--line);border-radius:14px;background:var(--panel);box-shadow:0 24px 80px rgba(0,0,0,.48);text-align:center}
.analysis-backtest-progress-dialog>strong{font-size:15px}
.analysis-backtest-progress-dialog>span{color:var(--muted);font-size:11px;line-height:1.5}
.analysis-backtest-spinner{display:grid;place-items:center;width:44px;height:44px;border:3px solid rgba(130,160,190,.18);border-top-color:var(--accent);border-radius:50%;color:var(--good);font-size:24px;font-weight:700;animation:analysis-spin .85s linear infinite}
.analysis-backtest-spinner.finished{border-color:var(--good);animation:none}
.analysis-backtest-progress-track{width:100%;height:5px;overflow:hidden;border-radius:9px;background:var(--panel-2)}
.analysis-backtest-progress-track i{display:block;height:100%;border-radius:9px;background:var(--accent);transition:width .25s ease}
.analysis-backtest-progress-meta{display:flex;justify-content:space-between;width:100%;color:var(--muted);font-size:9px}
.analysis-backtest-progress-dialog .quiet-button{display:flex;align-items:center;gap:6px}
@keyframes analysis-spin{to{transform:rotate(360deg)}}
.analysis-backtest-backdrop{position:fixed;z-index:100;inset:0;display:grid;place-items:center;padding:20px;background:rgba(3,8,14,.78);backdrop-filter:blur(5px)}
.analysis-backtest-dialog{display:grid;gap:13px;width:min(820px,100%);max-height:min(90vh,900px);overflow:auto;padding:18px;border:1px solid var(--line);border-radius:12px;background:#131b25;box-shadow:0 24px 80px rgba(0,0,0,.5)}
.analysis-backtest-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}
.analysis-backtest-heading .eyebrow{margin-bottom:4px}
.analysis-backtest-heading h2{margin:0;font-size:17px}
.analysis-backtest-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.analysis-backtest-grid .account-field small{color:var(--muted);font-size:8px;font-weight:400;line-height:1.5}
.analysis-backtest-grid input[type=file]{height:auto;padding:8px}
.analysis-backtest-params{display:grid;gap:8px;padding:10px;border:1px solid var(--line);border-radius:7px;background:#101823}
.analysis-backtest-params>strong{font-size:10px}
.analysis-backtest-checkbox{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:9px}
.analysis-backtest-checkbox input{accent-color:var(--accent)}
.analysis-backtest-note{display:flex;align-items:flex-start;gap:7px;margin:0;color:var(--warn);font-size:9px;line-height:1.5}
.analysis-backtest-note svg{flex:none}
.analysis-backtest-actions{display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--line)}
.analysis-backtest-actions .primary-button{display:flex;align-items:center;gap:7px;height:34px;margin:0;padding:0 12px}
@media(max-width:640px){.analysis-backtest-grid{grid-template-columns:1fr}.analysis-backtest-backdrop{padding:8px}.analysis-backtest-dialog{padding:12px}.analysis-job-row{align-items:flex-start;flex-wrap:wrap}.analysis-job-row .quiet-button{margin-left:auto}}

@media(prefers-reduced-motion:reduce){.analysis-section-head .chev{transition:none}}
````

## File: src/features/analysis/pages/analysisCharts.tsx
````typescript
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { BarChart3, ChevronsRight, Eye, EyeOff, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartMark {
  time: number;
  name: string;
  message: string;
}

const AXIS_W = 68;
const TIME_H = 24;
const PAD_T = 10;
const DEFAULT_BARS = 120;
const MIN_BARS = 20;

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

function niceStep(rough: number) {
  if (!Number.isFinite(rough) || rough <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / pow;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * pow;
}

function decimalsFor(step: number) {
  return clamp(Math.ceil(-Math.log10(step) - 1e-9), 0, 8);
}

function formatTick(time: number, spanMs: number) {
  const date = new Date(time);
  return spanMs > 36 * 3_600_000
    ? date.toLocaleDateString([], { month: "short", day: "numeric" })
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatCompact(value: number) {
  return value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 });
}

/**
 * Candlestick chart with a right-hand price axis, bottom time axis, volume pane,
 * crosshair, OHLC legend, last-price tag and strategy marks.
 * Wheel = zoom, drag = pan, arrow keys / +/- / End also work once focused.
 */
export function PriceChart({ candles, marks, title, loading, notice }: {
  candles: Candle[];
  marks: ChartMark[];
  title: string;
  loading?: boolean;
  notice?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; shift: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [barsWanted, setBarsWanted] = useState(DEFAULT_BARS);
  const [offset, setOffset] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number; index: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showVolume, setShowVolume] = useState(true);

  const total = candles.length;
  const count = Math.max(1, Math.min(barsWanted, total));
  const maxShift = Math.max(0, total - count);
  const shift = Math.min(offset, maxShift);
  const end = total - shift;
  const start = Math.max(0, end - count);
  const view = useMemo(() => candles.slice(start, end), [candles, start, end]);

  const live = useRef({ count: 1, total: 0 });
  live.current = { count, total };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { count: current, total: length } = live.current;
      if (length < 2) return;
      const next = event.deltaY > 0 ? Math.ceil(current * 1.12) : Math.floor(current / 1.12);
      setBarsWanted(clamp(next, Math.min(MIN_BARS, length), length));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const plotW = Math.max(0, size.w - AXIS_W);
  const plotH = Math.max(0, size.h - TIME_H);
  const hasVolume = showVolume && view.some((candle) => candle.volume > 0);
  const volH = hasVolume ? Math.round(plotH * 0.16) : 0;
  const priceH = plotH - PAD_T - volH;
  const barStep = plotW / (count + 3);

  const scale = useMemo(() => {
    if (!view.length || priceH < 40 || plotW < 40) return null;
    let lo = Infinity;
    let hi = -Infinity;
    let maxVol = 0;
    for (const candle of view) {
      lo = Math.min(lo, candle.low);
      hi = Math.max(hi, candle.high);
      maxVol = Math.max(maxVol, candle.volume);
    }
    const pad = ((hi - lo) || Math.abs(hi) * 0.002 || 1) * 0.08;
    lo -= pad;
    hi += pad;
    const step = niceStep((hi - lo) / Math.max(3, Math.floor(priceH / 56)));
    const ticks: number[] = [];
    for (let value = Math.ceil(lo / step) * step; value <= hi; value += step) ticks.push(value);
    const decimals = decimalsFor(step);
    return { lo, hi, ticks, decimals, label: clamp(decimals + 1, 2, 6), maxVol };
  }, [view, priceH, plotW]);

  const timeTicks = useMemo(() => {
    if (!view.length || plotW < 80) return [];
    const wanted = clamp(Math.floor(plotW / 120), 2, 8);
    const span = view[view.length - 1].time - view[0].time;
    const picks = new Set<number>();
    for (let k = 0; k < wanted; k += 1) picks.add(Math.round((k * (view.length - 1)) / Math.max(1, wanted - 1)));
    return [...picks].map((index) => ({ index, label: formatTick(view[index].time, span) }));
  }, [view, plotW]);

  const placedMarks = useMemo(() => {
    if (!view.length || !marks.length) return [];
    const interval = view.length > 1 ? (view[view.length - 1].time - view[0].time) / (view.length - 1) : 60_000;
    const stacks = new Map<number, number>();
    const out: Array<{ index: number; level: number; mark: ChartMark }> = [];
    for (const mark of marks) {
      let found = -1;
      for (let i = view.length - 1; i >= 0; i -= 1) {
        if (view[i].time <= mark.time) { found = i; break; }
      }
      if (found < 0 || mark.time > view[found].time + interval) continue;
      const level = stacks.get(found) ?? 0;
      stacks.set(found, level + 1);
      out.push({ index: found, level, mark });
    }
    return out.slice(0, 40);
  }, [marks, view]);

  const y = (price: number) => (scale ? PAD_T + ((scale.hi - price) / (scale.hi - scale.lo)) * priceH : 0);
  const x = (index: number) => (index + 0.5) * barStep;

  const hoverCandle = hover ? view[hover.index] : undefined;
  const activeIndex = hover && hoverCandle ? hover.index : view.length - 1;
  const active = view[activeIndex];
  const previousClose = candles[start + activeIndex - 1]?.close;
  const base = active ? (previousClose ?? active.open) : 0;
  const change = active ? active.close - base : 0;
  const changePct = base ? (change / base) * 100 : 0;
  const last = candles[total - 1];

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, shift };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const p = point(event);
    if (dragRef.current && barStep > 0) {
      const moved = Math.round((event.clientX - dragRef.current.x) / barStep);
      setOffset(clamp(dragRef.current.shift + moved, 0, maxShift));
    }
    if (view.length && p.x >= 0 && p.x <= plotW && p.y >= 0 && p.y <= plotH) {
      setHover({ x: p.x, y: p.y, index: clamp(Math.floor(p.x / barStep), 0, view.length - 1) });
    } else {
      setHover(null);
    }
  };

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const zoomLimits: [number, number] = [Math.min(MIN_BARS, total), Math.max(total, 1)];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pan = Math.max(1, Math.round(count / 10));
    if (event.key === "ArrowLeft") setOffset(clamp(shift + pan, 0, maxShift));
    else if (event.key === "ArrowRight") setOffset(clamp(shift - pan, 0, maxShift));
    else if (event.key === "+" || event.key === "=") setBarsWanted(clamp(Math.floor(count / 1.25), ...zoomLimits));
    else if (event.key === "-") setBarsWanted(clamp(Math.ceil(count * 1.25), ...zoomLimits));
    else if (event.key === "End" || event.key === "0") setOffset(0);
    else return;
    event.preventDefault();
  };

  const resetView = () => {
    setBarsWanted(DEFAULT_BARS);
    setOffset(0);
  };

  const crossInPrice = hover && scale && hover.y >= PAD_T && hover.y <= PAD_T + priceH;
  const crossPrice = crossInPrice && scale ? scale.hi - ((hover.y - PAD_T) / priceH) * (scale.hi - scale.lo) : null;
  const lastY = last && scale ? y(last.close) : null;
  const lastVisible = lastY !== null && lastY >= PAD_T && lastY <= PAD_T + priceH;
  const lastUp = last ? last.close >= last.open : true;

  return (
    <div className="pc" ref={hostRef} tabIndex={0} onKeyDown={onKeyDown} aria-label={`${title} candlestick chart. Scroll to zoom, drag to pan.`}>
      {total === 0 && (
        <div className="analysis-empty">
          <BarChart3 size={22} />
          <strong>{loading ? "Loading candles…" : "Waiting for market candles"}</strong>
          <p>Verified OHLC candles appear here when the runtime telemetry endpoint or market WebSocket supplies them. Nothing is simulated.</p>
        </div>
      )}

      {scale && (
        <svg
          className={`pc-svg ${dragging ? "dragging" : ""}`}
          width={size.w}
          height={size.h}
          role="img"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => setHover(null)}
        >
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line className="pc-grid" x1={0} x2={plotW} y1={y(tick)} y2={y(tick)} />
              <text className="pc-axis-text" x={plotW + 8} y={y(tick) + 3.5}>{tick.toFixed(scale.decimals)}</text>
            </g>
          ))}
          {timeTicks.map(({ index, label }) => {
            const cx = x(index);
            return (
              <g key={index}>
                <line className="pc-grid" x1={cx} x2={cx} y1={0} y2={plotH} />
                <text className="pc-axis-text" textAnchor="middle" x={clamp(cx, 24, plotW - 24)} y={plotH + 16}>{label}</text>
              </g>
            );
          })}
          <line className="pc-axis-line" x1={plotW} x2={plotW} y1={0} y2={plotH} />
          <line className="pc-axis-line" x1={0} x2={plotW + AXIS_W} y1={plotH} y2={plotH} />

          {hasVolume && scale.maxVol > 0 && view.map((candle, index) => {
            const h = Math.max(1, (candle.volume / scale.maxVol) * (volH - 4));
            return (
              <rect
                key={`v${candle.time}`}
                className={`pc-vol ${candle.close >= candle.open ? "up" : "down"}`}
                x={x(index) - Math.max(1, barStep * 0.34)}
                y={plotH - h}
                width={Math.max(1.5, barStep * 0.68)}
                height={h}
              />
            );
          })}

          {view.map((candle, index) => {
            const cx = x(index);
            const top = y(Math.max(candle.open, candle.close));
            const bottom = y(Math.min(candle.open, candle.close));
            return (
              <g key={candle.time} className={`pc-candle ${candle.close >= candle.open ? "up" : "down"}`}>
                <line x1={cx} x2={cx} y1={y(candle.high)} y2={y(candle.low)} />
                <rect x={cx - Math.max(1, barStep * 0.34)} y={top} width={Math.max(1.5, barStep * 0.68)} height={Math.max(1, bottom - top)} />
              </g>
            );
          })}

          {placedMarks.map(({ index, level, mark }, i) => {
            const cx = x(index);
            const cy = y(view[index].high) - 9 - level * 10;
            return (
              <g key={`${mark.time}-${i}`} className="pc-mark">
                <title>{`${mark.name}${mark.message ? `: ${mark.message}` : ""}`}</title>
                <polygon points={`${cx - 4},${cy - 4} ${cx + 4},${cy - 4} ${cx},${cy + 3}`} />
              </g>
            );
          })}

          {last && lastVisible && lastY !== null && (
            <g className={`pc-last ${lastUp ? "up" : "down"}`}>
              <line x1={0} x2={plotW} y1={lastY} y2={lastY} />
              <rect x={plotW} y={lastY - 9} width={AXIS_W} height={18} />
              <text x={plotW + 8} y={lastY + 3.5}>{last.close.toFixed(scale.label)}</text>
            </g>
          )}

          {hover && hoverCandle && (
            <g className="pc-cross">
              <line x1={x(hover.index)} x2={x(hover.index)} y1={0} y2={plotH} />
              {crossPrice !== null && (
                <>
                  <line x1={0} x2={plotW} y1={hover.y} y2={hover.y} />
                  <rect x={plotW} y={hover.y - 9} width={AXIS_W} height={18} />
                  <text x={plotW + 8} y={hover.y + 3.5}>{crossPrice.toFixed(scale.label)}</text>
                </>
              )}
              <rect x={clamp(x(hover.index) - 52, 0, plotW - 104)} y={plotH + 3} width={104} height={18} />
              <text textAnchor="middle" x={clamp(x(hover.index), 52, plotW - 52)} y={plotH + 16}>
                {new Date(hoverCandle.time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </text>
            </g>
          )}
        </svg>
      )}

      <div className="pc-legend">
        <div className="pc-legend-title"><strong>{title}</strong><span>{total ? `${total} candles` : ""}</span></div>
        {active && scale && (
          <div className={`pc-legend-values ${active.close >= active.open ? "pc-pos" : "pc-neg"}`}>
            <span><i>O</i> {active.open.toFixed(scale.label)}</span>
            <span><i>H</i> {active.high.toFixed(scale.label)}</span>
            <span><i>L</i> {active.low.toFixed(scale.label)}</span>
            <span><i>C</i> {active.close.toFixed(scale.label)}</span>
            <span>{change >= 0 ? "+" : ""}{change.toFixed(scale.label)} ({changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%)</span>
            {active.volume > 0 && <span className="pc-vol-label"><i>Vol</i> {formatCompact(active.volume)}</span>}
          </div>
        )}
        {notice && <div className="pc-notice">{notice}</div>}
      </div>

      {total > 0 && (
        <div className="pc-tools" style={{ right: AXIS_W + 8 }}>
          <button type="button" onClick={() => setBarsWanted(clamp(Math.ceil(count * 1.25), ...zoomLimits))} disabled={count >= total} title="Zoom out" aria-label="Zoom out"><ZoomOut size={14} /></button>
          <button type="button" onClick={() => setBarsWanted(clamp(Math.floor(count / 1.25), ...zoomLimits))} disabled={count <= Math.min(MIN_BARS, total)} title="Zoom in" aria-label="Zoom in"><ZoomIn size={14} /></button>
          {view.some((candle) => candle.volume > 0) && <button type="button" onClick={() => setShowVolume((visible) => !visible)} title={showVolume ? "Hide volume" : "Show volume"} aria-label={showVolume ? "Hide volume" : "Show volume"}>{showVolume ? <Eye size={13} /> : <EyeOff size={13} />}</button>}
          {shift > 0 && <button type="button" onClick={() => setOffset(0)} title="Go to latest candle" aria-label="Go to latest candle"><ChevronsRight size={14} /></button>
          }
          <button type="button" onClick={resetView} title="Reset chart view" aria-label="Reset chart view"><RotateCcw size={13} /></button>
        </div>
      )}
    </div>
  );
}

/** Tiny inline trend line for table rows. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <svg className="analysis-spark flat" viewBox="0 0 84 24" aria-hidden="true"><line x1="0" y1="12" x2="84" y2="12" /></svg>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 84},${22 - ((value - min) / range) * 20}`).join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg className={`analysis-spark ${up ? "up" : "down"}`} viewBox="0 0 84 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

/** Filled line chart that stretches to its container (equity curves). */
export function AreaLine({ values, digits = 2 }: { values: number[]; digits?: number }) {
  if (values.length < 2) return <p className="analysis-note">Not enough points to draw a curve.</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const coords = values.map((value, index) => `${(index / (values.length - 1)) * 100},${36 - ((value - min) / range) * 32}`);
  const up = values[values.length - 1] >= values[0];
  const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: digits });
  return (
    <div className={`analysis-area ${up ? "up" : "down"}`}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Equity curve">
        <path className="fill" d={`M0,40 L${coords.join(" L")} L100,40 Z`} />
        <polyline points={coords.join(" ")} />
      </svg>
      <span className="hi">{format(max)}</span>
      <span className="lo">{format(min)}</span>
      <span className="end">{format(values[values.length - 1])}</span>
    </div>
  );
}
````

## File: src/features/analysis/pages/AnalysisPage.tsx
````typescript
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
````

## File: src/features/analysis/pages/BacktestLauncher.tsx
````typescript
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
````

## File: src/features/backtests/pages/BacktestsPage.tsx
````typescript
import { FeaturePlaceholder } from "../../../core/ui/FeaturePlaceholder";

export default function BacktestsPage() {
  return <FeaturePlaceholder title="Backtests" description="Manage datasets, jobs and reports." />;
}
````

## File: src/features/docs/pages/strategy-docs.css
````css
.strategy-docs-page { max-width: 1500px; }
.docs-page-heading { align-items: flex-start; }
.docs-version { display:flex; align-items:center; gap:8px; flex:none; padding:9px 11px; border:1px solid var(--line); border-radius:7px; color:#9bbde8; background:var(--panel); font-size:10px; }
.docs-layout { display:grid; grid-template-columns:250px minmax(0,1fr); gap:18px; align-items:start; }
.docs-sidebar { position:sticky; top:16px; min-width:0; border:1px solid var(--line); border-radius:9px; background:var(--panel); overflow:hidden; }
.docs-search { display:flex; align-items:center; gap:8px; margin:12px; padding:0 10px; height:36px; border:1px solid var(--line); border-radius:6px; color:var(--muted); background:#0e151e; }
.docs-search input { width:100%; min-width:0; border:0; outline:0; background:transparent; color:var(--text); font-size:10px; }
.docs-search input::placeholder { color:#68798e; }
.docs-sidebar nav { display:grid; gap:14px; padding:5px 10px 15px; max-height:calc(100vh - 250px); overflow:auto; }
.docs-nav-group { display:grid; gap:3px; }
.docs-nav-group>span { padding:0 9px 5px; color:#71839a; font-size:9px; font-weight:750; letter-spacing:.1em; text-transform:uppercase; }
.docs-nav-group button { display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%; min-height:32px; padding:6px 9px; border:0; border-radius:5px; background:transparent; color:#9baabd; text-align:left; font-size:10px; cursor:pointer; }
.docs-nav-group button svg { opacity:0; flex:none; }
.docs-nav-group button:hover { background:#192433; color:var(--text); }
.docs-nav-group button.active { background:var(--accent-soft); color:#9bc5ff; }
.docs-nav-group button.active svg,.docs-nav-group button:hover svg { opacity:1; }
.docs-no-results { padding:8px 9px; color:var(--muted); font-size:10px; }
.docs-sidebar-foot { display:flex; align-items:center; gap:9px; padding:13px 16px; border-top:1px solid var(--line); color:#8caed8; font-size:9px; line-height:1.6; }
.docs-sidebar-foot svg { flex:none; }
.docs-article { min-width:0; padding:27px 32px 22px; border:1px solid var(--line); border-radius:9px; background:var(--panel); }
.docs-article-kicker { display:flex; justify-content:space-between; gap:12px; color:#7890ad; font-size:9px; font-weight:750; letter-spacing:.11em; }
.docs-article h2 { margin:15px 0 0; font-size:23px; font-weight:650; letter-spacing:-.03em; }
.docs-summary { margin:8px 0 23px; color:#9baabd; font-size:11px; line-height:1.7; }
.docs-markdown { color:#c1ccda; font-size:11px; line-height:1.8; }
.docs-markdown p { margin:0 0 16px; }
.docs-markdown h3 { margin:25px 0 10px; color:var(--text); font-size:13px; }
.docs-markdown ul,.docs-markdown ol { display:grid; gap:8px; margin:12px 0 20px; padding-left:21px; }
.docs-markdown li { padding-left:3px; }
.docs-markdown strong { color:#e3ebf5; font-weight:650; }
.docs-markdown code { padding:2px 5px; border:1px solid #2a394c; border-radius:4px; background:#101923; color:#a9cbf7; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:.94em; }
.docs-code { margin:13px 0 20px; border:1px solid #29384a; border-radius:8px; background:#0c131c; overflow:hidden; }
.docs-code-toolbar { display:flex; align-items:center; justify-content:space-between; padding:8px 12px; border-bottom:1px solid #253243; color:#8193aa; font-size:9px; }
.docs-code-toolbar>span,.docs-code-toolbar button { display:flex; align-items:center; gap:7px; }
.docs-code-toolbar button { border:1px solid #2b3a4d; border-radius:5px; padding:5px 8px; background:#172231; color:#aebdd0; font-size:9px; }
.docs-code-toolbar button:hover { border-color:#527fb4; color:#dceaff; }
.docs-code pre { max-width:100%; margin:0; padding:16px; overflow:auto; color:#d1dbea; font:10px/1.8 ui-monospace,SFMono-Regular,Consolas,monospace; tab-size:2; }
.docs-code pre code { padding:0; border:0; background:transparent; color:inherit; font:inherit; white-space:pre; }
.docs-callout { display:grid; gap:5px; margin:18px 0 20px; padding:13px 15px; border:1px solid rgba(104,166,255,.25); border-left:3px solid #68a6ff; border-radius:6px; background:rgba(104,166,255,.055); color:#aebed2; font-size:10px; line-height:1.7; }
.docs-callout strong { color:#a9ccfa; font-size:10px; }
.docs-callout.warning { border-color:rgba(231,180,93,.25); border-left-color:var(--warn); background:rgba(231,180,93,.045); }
.docs-callout.warning strong { color:#e7c17e; }
.docs-steps { counter-reset:steps; list-style:none; padding:0!important; }
.docs-steps li { position:relative; min-height:27px; padding:3px 0 3px 34px!important; counter-increment:steps; }
.docs-steps li::before { content:counter(steps); position:absolute; left:0; top:0; width:22px; height:22px; display:grid; place-items:center; border:1px solid var(--line); border-radius:6px; color:#9fc4f2; font-size:9px; }
.docs-table-wrap { width:100%; margin:12px 0 20px; overflow-x:auto; border:1px solid var(--line); border-radius:7px; }
.docs-table-wrap table { width:100%; border-collapse:collapse; min-width:520px; }
.docs-table-wrap th,.docs-table-wrap td { padding:10px 12px; border-bottom:1px solid rgba(37,50,67,.8); text-align:left; vertical-align:top; font-size:10px; }
.docs-table-wrap th { color:#8fa5bf; background:#172230; font-size:9px; letter-spacing:.06em; text-transform:uppercase; }
.docs-table-wrap td { color:#aebbd0; }
.docs-table-wrap tr:last-child td { border-bottom:0; }
.docs-table-wrap td:first-child { white-space:nowrap; }
.docs-article-footer { display:flex; justify-content:space-between; gap:12px; margin-top:28px; padding-top:13px; border-top:1px solid var(--line); color:#71839a; font-size:9px; }
@media(max-width:900px) {
  .docs-layout { grid-template-columns:210px minmax(0,1fr); gap:12px; }
  .docs-article { padding:22px 20px; }
}
@media(max-width:680px) {
  .docs-page-heading { flex-direction:column; gap:14px; }
  .docs-layout { grid-template-columns:1fr; }
  .docs-sidebar { position:static; }
  .docs-sidebar nav { grid-template-columns:repeat(2,minmax(0,1fr)); max-height:230px; }
  .docs-sidebar-foot { display:none; }
  .docs-article { padding:20px 15px; }
  .docs-article h2 { font-size:20px; }
  .docs-article-footer { flex-direction:column; }
}
@media(max-width:420px) { .docs-sidebar nav { grid-template-columns:1fr; } }

.docs-markdown { color:#c1ccda; font-size:11px; line-height:1.85; overflow-wrap:anywhere; }
.docs-markdown p { margin:0 0 15px; }
.docs-markdown h1,.docs-markdown h2,.docs-markdown h3,.docs-markdown h4 { color:var(--text); line-height:1.35; letter-spacing:-.02em; }
.docs-markdown h1 { margin:28px 0 13px; font-size:20px; }
.docs-markdown h2 { margin:27px 0 12px; font-size:17px; }
.docs-markdown h3 { margin:23px 0 10px; font-size:14px; }
.docs-markdown h4 { margin:18px 0 8px; font-size:12px; }
.docs-markdown ul,.docs-markdown ol { display:grid; gap:7px; margin:10px 0 19px; padding-left:22px; }
.docs-markdown li { padding-left:3px; }
.docs-markdown strong { color:#e3ebf5; font-weight:650; }
.docs-markdown a { color:#91bdf2; text-decoration:underline; text-decoration-color:rgba(145,189,242,.4); text-underline-offset:3px; }
.docs-markdown a:hover { color:#c4dcff; }
.docs-markdown blockquote { margin:16px 0 20px; padding:11px 15px; border-left:3px solid #68a6ff; border-radius:0 6px 6px 0; background:rgba(104,166,255,.055); color:#b8c9dd; }
.docs-markdown code { padding:2px 5px; border:1px solid #2a394c; border-radius:4px; background:#101923; color:#a9cbf7; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:.94em; }
.docs-markdown .docs-code pre code { padding:0; border:0; background:transparent; color:inherit; font:inherit; }
.docs-markdown .docs-code pre { white-space:pre; }
.docs-markdown .docs-table-wrap { margin:14px 0 22px; }
.docs-markdown .docs-table-wrap th,.docs-markdown .docs-table-wrap td { font-size:10px; line-height:1.6; }
.docs-callout button { justify-self:start; margin-top:5px; padding:6px 10px; border:1px solid var(--line); border-radius:5px; background:var(--panel); color:var(--text); cursor:pointer; font-size:10px; }
````

## File: src/features/docs/pages/StrategyDocsPage.tsx
````typescript
import { Fragment, useMemo, useState } from "react";
import type { JSX, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, FileText, Search, Terminal } from "lucide-react";
import { http } from "../../../core/api/http";
import "./strategy-docs.css";

type DocEntry = { slug: string; title: string; summary: string };
type DocContent = DocEntry & { content: string; revision: string };
const docLinks: Record<string, string> = {
  "AUTHORING_GUIDE.md": "authoring-guide", "API.md": "api", "ARCHITECTURE.md": "architecture",
  "INDICATORS.md": "indicators", "KNOWN_ISSUES.md": "known-issues",
  "../README.md": "package-overview", "../src/strategyTemplate.txt": "template",
};

function inlineMarkdown(source: string, key: string, navigate: (slug: string) => void) {
  const token = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of source.matchAll(token)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(source.slice(cursor, start));
    if (match[1]) nodes.push(<code key={`${key}-${index++}`}>{match[1]}</code>);
    else if (match[2]) nodes.push(<strong key={`${key}-${index++}`}>{match[2]}</strong>);
    else if (match[3]) nodes.push(<em key={`${key}-${index++}`}>{match[3]}</em>);
    else {
      const href = match[5];
      const slug = docLinks[href.split("#")[0]];
      if (slug) nodes.push(<a key={`${key}-${index++}`} href={`#doc/${slug}`} onClick={(event) => { event.preventDefault(); navigate(slug); }}>{match[4]}</a>);
      else if (/^https:\/\//i.test(href)) nodes.push(<a key={`${key}-${index++}`} href={href} target="_blank" rel="noreferrer noopener">{match[4]}</a>);
      else nodes.push(match[4]);
    }
    cursor = start + match[0].length;
  }
  if (cursor < source.length) nodes.push(source.slice(cursor));
  return nodes.map((node, i) => <Fragment key={`${key}-tail-${i}`}>{node}</Fragment>);
}

function MarkdownContent({ markdown, navigate }: { markdown: string; navigate: (slug: string) => void }) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    const out: Array<{ type: string; value: string; lang?: string }> = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (line.startsWith("```")) {
        const lang = line.slice(3).trim(); const code: string[] = []; i++;
        while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
        if (i < lines.length) i++;
        out.push({ type: "code", value: code.join("\n"), lang }); continue;
      }
      if (/^#{1,4}\s/.test(line)) { out.push({ type: `h${line.match(/^#+/)?.[0].length || 2}`, value: line.replace(/^#{1,4}\s+/, "") }); i++; continue; }
      if (/^\|.*\|$/.test(line.trim())) { const rows: string[] = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); out.push({ type: "table", value: rows.join("\n") }); continue; }
      if (/^>\s?/.test(line)) { const q: string[] = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, "")); out.push({ type: "quote", value: q.join(" ") }); continue; }
      if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        const ordered = /^\d+\.\s+/.test(line); const pattern = ordered ? /^\d+\.\s+/ : /^[-*]\s+/; const items: string[] = [];
        while (i < lines.length && pattern.test(lines[i])) items.push(lines[i++].replace(pattern, ""));
        out.push({ type: ordered ? "ol" : "ul", value: items.join("\n") }); continue;
      }
      const paragraph = [line.trim()]; i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>\s?|[-*]\s+|\d+\.\s+|\|.*\|$)/.test(lines[i])) paragraph.push(lines[i++].trim());
      out.push({ type: "p", value: paragraph.join(" ") });
    }
    return out;
  }, [markdown]);
  const renderInline = (value: string, key: string) => inlineMarkdown(value, key, navigate);
  return <div className="docs-markdown">{blocks.map((block, index) => {
    const key = `md-${index}`;
    if (block.type === "code") return <div className="docs-code" key={key}><div className="docs-code-toolbar"><span><Terminal size={13} /> {block.lang || "Code"}</span><button type="button" onClick={() => void navigator.clipboard.writeText(block.value)}>Copy</button></div><pre><code>{block.value}</code></pre></div>;
    if (block.type === "p") return <p key={key}>{renderInline(block.value, key)}</p>;
    if (block.type === "quote") return <blockquote key={key}>{renderInline(block.value, key)}</blockquote>;
    if (block.type === "ul" || block.type === "ol") { const Tag = block.type; return <Tag key={key}>{block.value.split("\n").map((item, n) => <li key={n}>{renderInline(item, `${key}-${n}`)}</li>)}</Tag>; }
    if (block.type === "table") {
      const rows = block.value.split("\n").filter((row) => !/^\|?\s*:?-{3,}/.test(row.trim())).map((row) => row.split("|").slice(1, -1).map((cell) => cell.trim()));
      return <div className="docs-table-wrap" key={key}><table><thead><tr>{(rows[0] || []).map((cell, n) => <th key={n}>{renderInline(cell, `${key}-h-${n}`)}</th>)}</tr></thead><tbody>{rows.slice(1).map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{renderInline(cell, `${key}-${r}-${c}`)}</td>)}</tr>)}</tbody></table></div>;
    }
    const Heading = (`h${Number(block.type.slice(1))}`) as keyof JSX.IntrinsicElements;
    return <Heading key={key}>{renderInline(block.value, key)}</Heading>;
  })}</div>;
}

export default function StrategyDocsPage() {
  const [activeSlug, setActiveSlug] = useState("authoring-guide");
  const [search, setSearch] = useState("");
  const docsQuery = useQuery({
    queryKey: ["strategy-docs", "index"],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocEntry[] }>("/api/strategies/docs")).data.payload,
    staleTime: 300_000,
  });
  const docs = docsQuery.data || [];
  const activeDoc = docs.find((doc) => doc.slug === activeSlug) || docs[0];
  const contentQuery = useQuery({
    queryKey: ["strategy-docs", "content", activeDoc?.slug],
    queryFn: async () => (await http.get<{ success: boolean; payload: DocContent }>(`/api/strategies/docs/${activeDoc!.slug}`)).data.payload,
    enabled: Boolean(activeDoc),
    staleTime: 300_000,
  });
  const filtered = docs.filter((doc) => `${doc.title} ${doc.summary}`.toLowerCase().includes(search.trim().toLowerCase()));
  const navigate = (slug: string) => { if (docs.some((doc) => doc.slug === slug)) setActiveSlug(slug); };

  return <div className="page strategy-docs-page">
    <header className="page-heading docs-page-heading">
      <div><p className="eyebrow">COREX DEVELOPER GUIDE</p><h1>Strategy documentation</h1><p className="muted">Server-managed Markdown references for writing, validating and operating CoreX strategies.</p></div>
      <div className="docs-version"><BookOpen size={15} /><span>Backend documentation</span></div>
    </header>
    <div className="docs-layout">
      <aside className="docs-sidebar">
        <label className="docs-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search documentation" aria-label="Search documentation" /></label>
        <nav aria-label="Strategy documentation"><div className="docs-nav-group"><span>STRATEGY ENGINE</span>
          {filtered.map((doc) => <button type="button" key={doc.slug} className={activeDoc?.slug === doc.slug ? "active" : ""} onClick={() => setActiveSlug(doc.slug)}><FileText size={13} />{doc.title}<ChevronRight size={13} /></button>)}
        </div>{!docsQuery.isLoading && !docsQuery.isError && filtered.length === 0 && <p className="docs-no-results">No matching documents.</p>}</nav>
        <div className="docs-sidebar-foot"><Terminal size={14} /><span>Markdown is served by the CoreX API.<br />The frontend does not own doc content.</span></div>
      </aside>
      <article className="docs-article">
        {docsQuery.isLoading && <p className="muted">Loading documentation index…</p>}
        {docsQuery.isError && <div className="docs-callout warning"><strong>Documentation unavailable</strong><span>The CoreX API could not load the index. Check that the engine is running.</span><button type="button" onClick={() => void docsQuery.refetch()}>Retry</button></div>}
        {activeDoc && <>
          <div className="docs-article-kicker"><span>COREX STRATEGY ENGINE</span><span>SERVER-SERVED MARKDOWN</span></div>
          <h2>{activeDoc.title}</h2><p className="docs-summary">{activeDoc.summary}</p>
          {contentQuery.isLoading && <p className="muted">Loading document…</p>}
          {contentQuery.isError && <div className="docs-callout warning"><strong>Could not load this document</strong><span>Retry the request or select another document.</span><button type="button" onClick={() => void contentQuery.refetch()}>Retry</button></div>}
          {contentQuery.data && <MarkdownContent markdown={contentQuery.data.content} navigate={navigate} />}
          <div className="docs-article-footer"><span>corex-strategy-engine/docs</span><span>{contentQuery.data?.revision ? `Revision ${contentQuery.data.revision.slice(0, 12)}` : "API-managed content"}</span></div>
        </>}
      </article>
    </div>
  </div>;
}
````

## File: src/features/overview/pages/OverviewPage.tsx
````typescript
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
````

## File: src/features/runtimes/pages/RuntimesPage.tsx
````typescript
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Clock3, Play, Radio, Square, Waves, X } from "lucide-react";
import { runtimesApi } from "../../../core/api/runtimes";
import { accountsApi } from "../../../core/api/accounts";
import { strategiesApi } from "../../../core/api/strategies";
import type { RuntimeSummary } from "../../../core/contracts/runtimes";
import { useAccountSelection } from "../../../core/account/selection";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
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

function tone(status: string) {
  const value = status.toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(value)) return "good";
  if (["ERROR", "FAILED", "DISABLED"].includes(value)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(value)) return "warn";
  return "neutral";
}

function RuntimeRow({
  runtime,
  onStop,
  stopping,
  displayClock,
}: {
  runtime: RuntimeSummary;
  onStop: (runtime: RuntimeSummary) => void;
  stopping: boolean;
  displayClock: number;
}) {
  const [confirming, setConfirming] = useState(false);
  const state = String(runtime.status || runtime.state || "UNKNOWN").toUpperCase();
  const delivery = runtime.dataDelivery;
  return (
    <article className="strategy-row">
      <div className="strategy-main">
        <div className="strategy-icon"><Activity size={17} /></div>
        <div className="strategy-identity">
          <strong>{runtime.strategyName}</strong>
          <span>{runtime.symbol} · {runtime.mode} · {runtime.accountId ? `Account ${runtime.accountId.slice(0, 8)}` : "No account"}</span>
        </div>
      </div>
      <div className="strategy-meta">
        <span className={`status-tag ${tone(state)}`}>{state}</span>
        <small><Clock3 size={12} /> {formatUptime(Math.max(0, Math.floor((displayClock - runtime.startedAt) / 1000)))}</small>
        <small><Waves size={12} /> {delivery.receivedTicks} received · {delivery.processedTicks} processed · {delivery.failedTicks} failed</small>
        <small><Radio size={12} /> {formatTime(delivery.lastTickAt)}</small>
      </div>
      <div className="strategy-actions">
        {confirming ? (
          <>
            <span className="confirm-label">Stop this runtime?</span>
            <button className="danger-button" onClick={() => { setConfirming(false); onStop(runtime); }} disabled={stopping}>Confirm</button>
            <button className="quiet-button" onClick={() => setConfirming(false)} disabled={stopping}>Cancel</button>
          </>
        ) : (
          <button
            className="icon-button danger-icon"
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
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const [displayClock, setDisplayClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setDisplayClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const selectedAccountId = useAccountSelection((state) => state.selectedAccountId);
  const selectAccount = useAccountSelection((state) => state.selectAccount);
  const accounts = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list });
  const activeAccounts = (accounts.data || []).filter((account) => account.status !== "archived");
  const paperAccounts = activeAccounts.filter((account) => account.type === "paper");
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
      if (!selectedStrategy || !startAccountId || !startSymbol.trim()) throw new Error("Choose a strategy, PAPER account and symbol.");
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
    !selectedAccountId || runtime.accountId === selectedAccountId
  );

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <h1>Runtimes</h1>
        </div>

      </div>

      {runtimes.isError && (
        <div className="notice-card error-notice" role="alert">
          <AlertTriangle size={18} />
          <div><strong>Could not load runtimes</strong><p>{toApiError(runtimes.error).message}</p></div>
        </div>
      )}
      {stop.isError && (
        <div className="notice-card error-notice" role="alert">
          <AlertTriangle size={18} />
          <div><strong>Runtime was not stopped</strong><p>{toApiError(stop.error).message}</p></div>
        </div>
      )}

      {startOpen && (
        <div className="modal-backdrop runtime-start-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !start.isPending) setStartOpen(false);
        }}>
          <form
            className="runtime-start-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="runtime-start-title"
            onSubmit={(event) => { event.preventDefault(); if (canStart) start.mutate(); }}
          >
            <div className="runtime-start-dialog-heading">
              <div>
                <p className="eyebrow">NEW INSTANCE</p>
                <h2 id="runtime-start-title">Start runtime</h2>
                <p className="muted">Configure this run. Overrides apply only to the new runtime and do not change saved strategy defaults.</p>
              </div>
              <button className="icon-button" type="button" aria-label="Close runtime dialog" onClick={() => setStartOpen(false)} disabled={start.isPending}><X size={15} /></button>
            </div>

            <div className="runtime-start-grid">
              <label className="account-field">
                <span>Trading account</span>
                <select value={startAccountId} onChange={(event) => { setStartAccountId(event.target.value); selectAccount(event.target.value || null); }} disabled={!paperAccounts.length || start.isPending} required>
                  {!paperAccounts.length && <option value="">No PAPER accounts</option>}
                  {paperAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || "PAPER account"} · {account.accountId.slice(0, 8)}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Strategy</span>
                <select value={startStrategyId} onChange={(event) => { setStartStrategyId(event.target.value); setStartSymbol(""); }} disabled={!strategies.data?.length || start.isPending} required>
                  <option value="">Select strategy</option>
                  {strategies.data?.map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.name}</option>)}
                </select>
              </label>
              <label className="account-field">
                <span>Mode</span>
                <select value="PAPER" disabled aria-label="Execution mode"><option value="PAPER">PAPER</option></select>
                <small>LIVE is currently rejected by the engine. Backtests run in Analysis.</small>
              </label>
              <label className="account-field">
                <span>Symbol</span>
                {selectedStrategy?.symbols.length ? (
                  <select value={startSymbol} onChange={(event) => setStartSymbol(event.target.value)} disabled={start.isPending} required>
                    {selectedStrategy.symbols.map((symbol) => <option key={symbol} value={symbol}>{symbol}</option>)}
                  </select>
                ) : (
                  <input value={startSymbol} onChange={(event) => setStartSymbol(event.target.value.toUpperCase())} placeholder="e.g. EURUSD" disabled={start.isPending} required />
                )}
              </label>
              <label className="account-field">
                <span>Timeframe</span>
                <select value={startTimeframe} onChange={(event) => setStartTimeframe(event.target.value)} disabled={start.isPending}>
                  {["1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
            </div>

            <section className="runtime-override-section">
              <div className="runtime-override-heading">
                <strong>Runtime parameter overrides</strong>
                <span>{Object.keys(selectedStrategy?.schema || {}).length} schema fields</span>
              </div>
              {Object.entries(selectedStrategy?.schema || {}).length ? (
                <div className="runtime-parameter-grid">
                  {Object.entries(selectedStrategy?.schema || {}).map(([name, spec]) => (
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
                <p className="panel-hint">This strategy has no published parameter schema. Its saved defaults will be used.</p>
              )}
            </section>

            <div className="runtime-risk-note">
              <AlertTriangle size={14} />
              <span>Risk-profile overrides are unavailable because the authoritative account API does not currently expose an editable runtime risk contract. The server remains the final validation authority.</span>
            </div>
            {start.isError && <p className="form-error" role="alert">{toApiError(start.error).message}</p>}
            <div className="runtime-start-dialog-actions">
              <button className="quiet-button" type="button" onClick={() => setStartOpen(false)} disabled={start.isPending}>Cancel</button>
              <button className="primary-button" type="submit" disabled={!canStart}>
                <Play size={13} /> {start.isPending ? "Starting…" : "Start PAPER runtime"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="section-heading strategy-list-heading runtime-toolbar">
        <div>
          <h2>Runtime registry</h2>
          <p className="muted">
            {runtimes.data
              ? `${visibleRuntimes.length} runtime(s) for ${selectedAccountId ? "the selected account" : "all your accounts"}`
              : "Live instances owned by your trading accounts"}
          </p>
        </div>
        <div className="runtime-toolbar-actions">
          <label className="account-field runtime-account-picker">
            <span>Trading account</span>
            <select value={selectedAccount?.accountId || ""} onChange={(event) => selectAccount(event.target.value || null)} disabled={!activeAccounts.length}>
              {!activeAccounts.length && <option value="">No active accounts</option>}
              {activeAccounts.map((account) => <option key={account.accountId} value={account.accountId}>{account.label || account.type.toUpperCase()} · {account.type.toUpperCase()}</option>)}
            </select>
          </label>
          <button className="primary-button" type="button" onClick={() => {
            setParameterDraft(paramDraftFromSchema(selectedStrategy?.schema || {}, selectedStrategy?.params || {}));
            setStartOpen(true);
          }} disabled={!strategies.data?.length || !paperAccounts.length}>
            <Play size={14} /> Start runtime
          </button>
        </div>
      </div>

      {runtimes.isLoading && <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /><div className="loading-line medium" /></div>}
      {visibleRuntimes.length > 0 ? (
        <div className="strategy-list">
          {visibleRuntimes.map((runtime) => (
            <RuntimeRow
              key={runtime.runtimeId}
              runtime={runtime}
              onStop={(value) => stop.mutate({ runtime: value })}
              stopping={stop.isPending && stop.variables?.runtime.runtimeId === runtime.runtimeId}
              displayClock={displayClock}
            />
          ))}
        </div>
      ) : runtimes.isSuccess ? (
        <div className="empty-panel">
          <div className="empty-icon"><Activity size={20} /></div>
          <h2>No active runtimes</h2>
          <p>{selectedAccountId ? "No runtime is currently registered for this account." : "Start a strategy in PAPER mode to see its runtime and delivery telemetry here."}</p>
        </div>
      ) : null}
    </section>
  );
}
````

## File: src/features/settings/pages/SettingsPage.tsx
````typescript
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, Save, Settings2, ShieldCheck } from "lucide-react";
import { settingsApi } from "../../../core/api/settings";
import type { EngineSettings } from "../../../core/contracts/settings";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";

const DEFAULT_SETTINGS: EngineSettings = {
  userId: null,
  maxConcurrentStrategies: 3,
  defaultPaperBalance: 100000,
  defaultTimeframe: "1m",
  defaultMode: "PAPER",
  riskMaxDailyLossPct: null,
  riskMaxPositionPct: null,
  notifications: {},
};

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const settings = useQuery({ queryKey: ["engine-settings", userId], queryFn: settingsApi.getEngine });
  const [draft, setDraft] = useState<EngineSettings>(DEFAULT_SETTINGS);
  const [notificationsText, setNotificationsText] = useState("{}");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!settings.data) return;
    setDraft(settings.data);
    setNotificationsText(JSON.stringify(settings.data.notifications || {}, null, 2));
  }, [settings.data]);

  const save = useMutation({
    mutationFn: (value: EngineSettings) => settingsApi.updateEngine(value),
    onSuccess: async (value) => {
      setDraft(value);
      setNotificationsText(JSON.stringify(value.notifications || {}, null, 2));
      setFormError("");
      await queryClient.invalidateQueries({ queryKey: ["engine-settings"] });
    },
  });

  const update = <K extends keyof EngineSettings>(key: K, value: EngineSettings[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError("");
    let notifications: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(notificationsText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Notifications must be a JSON object.");
      }
      notifications = parsed as Record<string, unknown>;
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Notification settings contain invalid JSON.");
      return;
    }
    if (!Number.isInteger(draft.maxConcurrentStrategies) || draft.maxConcurrentStrategies < 1 || draft.maxConcurrentStrategies > 100) {
      setFormError("Maximum concurrent strategies must be between 1 and 100.");
      return;
    }
    save.mutate({ ...draft, notifications });
  };

  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CONFIGURATION / SETTINGS</p>
          <h1>Engine settings</h1>
          <p className="muted">Set global engine defaults and console notification preferences.</p>
        </div>
        <span className="live-update-hint"><ShieldCheck size={14} /> Server-persisted preferences</span>
      </div>

      {settings.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Could not load settings</strong><p>{toApiError(settings.error).message}</p></div></div>}
      {save.isError && <div className="notice-card error-notice"><AlertTriangle size={18} /><div><strong>Settings were not saved</strong><p>{toApiError(save.error).message}</p></div></div>}

      {settings.isLoading ? (
        <div className="loading-panel"><div className="loading-line short" /><div className="loading-line long" /><div className="loading-line medium" /></div>
      ) : settings.isSuccess && (
        <form className="settings-form" onSubmit={submit}>
          <section className="settings-panel">
            <div className="settings-panel-heading"><span className="settings-icon"><Settings2 size={17} /></span><div><h2>Execution defaults</h2><p>Starting values for new strategy and simulation work.</p></div></div>
            <div className="settings-fields">
              <label className="account-field"><span>Default operating mode</span><select value={draft.defaultMode} onChange={(event) => update("defaultMode", event.target.value)}><option value="PAPER">PAPER</option><option value="BACKTEST">BACKTEST</option><option value="LIVE" disabled>LIVE · currently unavailable</option></select><small>LIVE execution remains disabled by the current engine API.</small></label>
              <label className="account-field"><span>Default timeframe</span><input value={draft.defaultTimeframe} onChange={(event) => update("defaultTimeframe", event.target.value.trim())} placeholder="1m" required /><small>Examples: 1m, 5m, 15m, 1h, 4h, 1d.</small></label>
              <label className="account-field"><span>Maximum concurrent strategies</span><input type="number" min={1} max={100} step={1} value={draft.maxConcurrentStrategies} onChange={(event) => update("maxConcurrentStrategies", Number(event.target.value))} required /></label>
            </div>
          </section>

          <section className="settings-panel">
            <div className="settings-panel-heading"><span className="settings-icon"><Bell size={17} /></span><div><h2>Notification preferences</h2><p>Flexible JSON object retained by the server. Existing keys are preserved when edited.</p></div></div>
            <label className="account-field"><span>Notification configuration (JSON)</span><textarea className="settings-json" rows={7} spellCheck={false} value={notificationsText} onChange={(event) => setNotificationsText(event.target.value)} /></label>
          </section>

          {formError && <div className="notice-card error-notice" role="alert"><AlertTriangle size={17} /><div><strong>Check these settings</strong><p>{formError}</p></div></div>}
          <div className="settings-save-row"><span className="muted">Account funding, balances and risk limits belong to Accounts and will be backed by the accounting journal; these legacy user-level values are preserved but are no longer edited here.</span><button className="primary-button" type="submit" disabled={save.isPending}><Save size={14} /> {save.isPending ? "Saving settings…" : "Save settings"}</button></div>
        </form>
      )}
    </section>
  );
}
````

## File: src/features/strategies/components/ActivityPanel.tsx
````typescript
import { useState } from "react";
import { History } from "lucide-react";
import { useRealtimeState } from "../../../core/realtime/state";
import type { OpenStrategyDoc } from "../state/workspace";
import { eventDetail, eventMatchesStrategy, eventTime, eventTitle } from "../lib/activity";

type Scope = "strategy" | "all";

interface ActivityPanelProps {
  doc: OpenStrategyDoc;
  runtimeIds: string[];
}

/**
 * Activity is the app-root WebSocket event stream, including the bounded
 * server-side replay window for events emitted before this panel was opened.
 */
export function ActivityPanel({ doc, runtimeIds }: ActivityPanelProps) {
  const activity = useRealtimeState((state) => state.activity);
  const status = useRealtimeState((state) => state.status);
  const [scope, setScope] = useState<Scope>("strategy");
  const visible = (scope === "strategy"
    ? activity.filter((event) => eventMatchesStrategy(event, doc.id, runtimeIds))
    : activity
  ).slice(0, 60);

  return (
    <div className="activity-workspace">
      <div className="dock-heading">
        <div className="dock-heading-copy">
          <History size={14} />
          <strong>Activity</strong>
          <span className="status-tag neutral">{visible.length} event{visible.length === 1 ? "" : "s"}</span>
          <span className={`activity-connection-dot ${status}`} role="img" aria-label={status === "connected" ? "Connected" : "Disconnected"} title={status === "connected" ? "Connected" : status === "reconnecting" ? "Reconnecting" : "Disconnected"} />
        </div>
        <div className="dock-heading-actions">
          <select aria-label="Activity scope" value={scope} onChange={(event) => setScope(event.target.value as Scope)}>
            <option value="strategy">This strategy</option>
            <option value="all">All console activity</option>
          </select>
        </div>
      </div>

      {visible.length ? (
        <ul className="activity-workspace-list">
          {visible.map((event, index) => (
            <li key={event.meta?.eventId || `${event.type}-${index}`}>
              <time>{eventTime(event)}</time>
              <span className="activity-type">{eventTitle(event.type)}</span>
              <p>{eventDetail(event)}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="dock-empty">
          <History size={18} />
          <p>
            {scope === "strategy"
              ? `Listening for ${doc.name} runtime events…`
              : "Listening for console events…"}
          </p>
        </div>
      )}

     </div>
  );
}
````

## File: src/features/strategies/components/CodeEditor.tsx
````typescript
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import type { StrategyDiagnostic } from "../../../core/contracts/strategies";
import type { EditorPreferences, EditorViewState } from "../state/workspace";

export interface CodeEditorHandle {
  focus: () => void;
  goTo: (line?: number, column?: number) => void;
}

interface CodeEditorProps {
  documentId: string;
  value: string;
  onChange: (value: string) => void;
  diagnostics?: StrategyDiagnostic[];
  readOnly?: boolean;
  viewState?: EditorViewState;
  preferences?: EditorPreferences;
  onViewStateChange?: (state: EditorViewState) => void;
}

type MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) => Worker;
};

(globalThis as typeof globalThis & { MonacoEnvironment?: MonacoEnvironment }).MonacoEnvironment = {
  getWorker(_workerId, label) {
    if (label === "typescript" || label === "javascript") return new TypeScriptWorker();
    return new EditorWorker();
  },
};

loader.config({ monaco });

const corexTheme: monaco.editor.IStandaloneThemeData = {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "718096", fontStyle: "italic" },
    { token: "keyword", foreground: "c792ea" },
    { token: "string", foreground: "c3e88d" },
    { token: "number", foreground: "f78c6c" },
    { token: "function", foreground: "82aaff" },
  ],
  colors: {
    "editor.background": "#0a0f16",
    "editor.foreground": "#dbe6f2",
    "editorLineNumber.foreground": "#485b70",
    "editorLineNumber.activeForeground": "#9db4cc",
    "editorCursor.foreground": "#7fb4ff",
    "editor.selectionBackground": "#29415f",
    "editor.inactiveSelectionBackground": "#1d3047",
    "editor.lineHighlightBackground": "#101a27",
    "editorIndentGuide.background1": "#1b2938",
    "editorIndentGuide.activeBackground1": "#334c68",
    "editorWidget.background": "#141d29",
    "editorWidget.border": "#253243",
    "editorSuggestWidget.background": "#141d29",
    "editorSuggestWidget.border": "#253243",
    "editorSuggestWidget.selectedBackground": "#203047",
    "editorGutter.background": "#0a0f16",
    "editorError.foreground": "#ee7777",
    "editorWarning.foreground": "#e7b45d",
  },
};

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { documentId, value, onChange, diagnostics = [], readOnly = false, viewState, preferences = { fontSize: 13, minimap: true, wordWrap: "off" }, onViewStateChange },
  ref,
) {
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monaco | null>(null);
  const viewStateCallbackRef = useRef(onViewStateChange);
  const pendingViewStateRef = useRef<EditorViewState | null>(null);
  const viewStateTimerRef = useRef<number | null>(null);
  const viewStateDisposablesRef = useRef<monaco.IDisposable[]>([]);
  viewStateCallbackRef.current = onViewStateChange;

  useImperativeHandle(ref, () => ({
    focus() {
      editorRef.current?.focus();
    },
    goTo(line, column) {
      const instance = editorRef.current;
      const model = instance?.getModel();
      if (!instance || !model || !line || line < 1) return;
      const lineNumber = Math.min(line, model.getLineCount());
      const position = {
        lineNumber,
        column: Math.min(Math.max(1, column || 1), model.getLineMaxColumn(lineNumber)),
      };
      instance.setPosition(position);
      instance.revealPositionInCenter(position);
      instance.focus();
    },
  }), []);

  useEffect(() => () => {
    if (viewStateTimerRef.current !== null) window.clearTimeout(viewStateTimerRef.current);
    if (pendingViewStateRef.current) viewStateCallbackRef.current?.(pendingViewStateRef.current);
    pendingViewStateRef.current = null;
    viewStateDisposablesRef.current.forEach((disposable) => disposable.dispose());
    viewStateDisposablesRef.current = [];
    editorRef.current = null;
    monacoRef.current = null;
  }, []);

  useEffect(() => {
    const instance = editorRef.current;
    const model = instance?.getModel();
    if (!instance || !model) return;
    if (!viewState) {
      instance.setPosition({ lineNumber: 1, column: 1 });
      instance.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
      return;
    }
    const lineNumber = Math.min(Math.max(1, viewState.lineNumber), model.getLineCount());
    instance.setPosition({
      lineNumber,
      column: Math.min(Math.max(1, viewState.column), model.getLineMaxColumn(lineNumber)),
    });
    instance.setScrollPosition({ scrollTop: viewState.scrollTop, scrollLeft: viewState.scrollLeft });
  }, [documentId]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      fontSize: preferences.fontSize,
      minimap: { enabled: preferences.minimap, scale: 0.8 },
      wordWrap: preferences.wordWrap,
    });
  }, [preferences]);

  useEffect(() => {
    const instance = editorRef.current;
    const monacoInstance = monacoRef.current;
    const model = instance?.getModel();
    if (!instance || !monacoInstance || !model) return;

    const markers: monaco.editor.IMarkerData[] = diagnostics.map((item) => {
      const lineNumber = Math.min(Math.max(1, item.line || 1), model.getLineCount());
      const maxColumn = model.getLineMaxColumn(lineNumber);
      const startColumn = Math.min(Math.max(1, item.column || 1), maxColumn);
      const severity = String(item.severity || "error").toLowerCase();
      return {
        severity: severity === "warning"
          ? monacoInstance.MarkerSeverity.Warning
          : severity === "info" || severity === "hint"
            ? monacoInstance.MarkerSeverity.Info
            : monacoInstance.MarkerSeverity.Error,
        message: item.message,
        code: item.code,
        startLineNumber: lineNumber,
        endLineNumber: lineNumber,
        startColumn,
        endColumn: Math.min(maxColumn, startColumn + 1),
        source: "CoreX compiler",
      };
    });
    monacoInstance.editor.setModelMarkers(model, "corex-compiler", markers);
  }, [diagnostics, value]);

  return (
    <div className="strategy-code-editor">
      <Editor
        height="100%"
        width="100%"
        language="javascript"
        theme="corex-dark"
        value={value}
        onChange={(nextValue) => onChange(nextValue ?? "")}
        onMount={(instance, monacoInstance) => {
          editorRef.current = instance;
          monacoRef.current = monacoInstance;
          const model = instance.getModel();
          if (viewState && model) {
            const lineNumber = Math.min(Math.max(1, viewState.lineNumber), model.getLineCount());
            instance.setPosition({
              lineNumber,
              column: Math.min(Math.max(1, viewState.column), model.getLineMaxColumn(lineNumber)),
            });
            instance.setScrollPosition({
              scrollTop: viewState.scrollTop,
              scrollLeft: viewState.scrollLeft,
            });
          }
          const captureViewState = () => {
            const position = instance.getPosition();
            pendingViewStateRef.current = {
              lineNumber: position?.lineNumber || 1,
              column: position?.column || 1,
              scrollTop: instance.getScrollTop(),
              scrollLeft: instance.getScrollLeft(),
            };
            if (viewStateTimerRef.current !== null) window.clearTimeout(viewStateTimerRef.current);
            viewStateTimerRef.current = window.setTimeout(() => {
              viewStateTimerRef.current = null;
              const next = pendingViewStateRef.current;
              pendingViewStateRef.current = null;
              if (next) viewStateCallbackRef.current?.(next);
            }, 300);
          };
          viewStateDisposablesRef.current = [
            instance.onDidChangeCursorPosition(captureViewState),
            instance.onDidScrollChange(captureViewState),
          ];
          monacoInstance.editor.defineTheme("corex-dark", corexTheme);
          monacoInstance.editor.setTheme("corex-dark");
          instance.updateOptions({
            automaticLayout: true,
            readOnly,
            fontSize: preferences.fontSize,
            lineHeight: 21,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            minimap: { enabled: preferences.minimap, scale: 0.8 },
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            cursorSmoothCaretAnimation: "on",
            renderLineHighlight: "all",
            renderWhitespace: "selection",
            tabSize: 2,
            insertSpaces: true,
            wordWrap: preferences.wordWrap,
            folding: true,
            glyphMargin: true,
            bracketPairColorization: { enabled: true },
            guides: { indentation: true, bracketPairs: true },
            suggest: { preview: true, showWords: true },
            quickSuggestions: true,
            parameterHints: { enabled: true },
          });
        }}
        options={{
          automaticLayout: true,
          readOnly,
          minimap: { enabled: preferences.minimap, scale: 0.8 },
          scrollBeyondLastLine: false,
          tabSize: 2,
          insertSpaces: true,
          wordWrap: preferences.wordWrap,
          folding: true,
          glyphMargin: true,
          bracketPairColorization: { enabled: true },
          guides: { indentation: true, bracketPairs: true },
          quickSuggestions: true,
          parameterHints: { enabled: true },
        }}
        loading={<div className="editor-loading">Loading Monaco editor…</div>}
      />
    </div>
  );
});
````

## File: src/features/strategies/components/DiagnosticsPanel.tsx
````typescript
import { CircleAlert, CircleCheck, MapPin, Terminal } from "lucide-react";
import type { OpenStrategyDoc } from "../state/workspace";
import { countDiagnostics } from "../lib/params";

interface DiagnosticsPanelProps {
  doc: OpenStrategyDoc;
  onNavigate: (line?: number, column?: number) => void;
}

function formatTime(value: number | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString();
}

function severityClass(severity: string) {
  const value = severity.toLowerCase();
  if (value === "warning") return "warn";
  if (value === "info" || value === "hint") return "info";
  return "bad";
}

export function DiagnosticsPanel({ doc, onNavigate }: DiagnosticsPanelProps) {
  const counts = countDiagnostics(doc.diagnostics);
  const hasRun = doc.diagnosticsAt !== null || doc.validationStatus !== "unknown";
  const sourceLabel = doc.diagnosticsSource === "unsaved" ? "unsaved buffer" : "last saved source";

  return (
    <div className="diagnostics-panel" aria-live="polite">
      <div className="dock-heading">
        <div className="dock-heading-copy">
          <Terminal size={14} />
          <strong>Diagnostics</strong>
          <span className={`status-tag ${counts.errors ? "bad" : counts.warnings ? "warn" : doc.validationStatus === "valid" ? "good" : "neutral"}`}>
            {counts.errors ? `${counts.errors} error${counts.errors === 1 ? "" : "s"}` : counts.warnings ? `${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}` : doc.validationStatus === "valid" ? "Clean" : "Not run"}
          </span>
          {hasRun && (
            <small className="dock-source">
              Results for the <b>{sourceLabel}</b>
              {doc.diagnosticsAt ? ` · ${formatTime(doc.diagnosticsAt)}` : ""}
            </small>
          )}
        </div>
 
      </div>

      {doc.diagnostics.length > 0 ? (
        <ul className="diagnostic-list">
          {doc.diagnostics.map((item, index) => {
            const tone = severityClass(item.severity);
            const location = item.line
              ? `Ln ${item.line}${item.column ? `, Col ${item.column}` : ""}`
              : null;
            return (
              <li key={`${item.code || "diag"}-${index}`} className={`diagnostic-item ${tone}`}>
                <button
                  type="button"
                  className="diagnostic-main"
                  disabled={!item.line}
                  onClick={() => onNavigate(item.line, item.column)}
                  title={item.line ? "Jump to this location in the editor" : undefined}
                >
                  <CircleAlert size={13} />
                  <span className="diagnostic-copy">
                    <strong>{item.message}</strong>
                    <small>
                      {item.severity.toUpperCase()}
                      {item.code ? ` · ${item.code}` : ""}
                      {location ? ` · ${location}` : ""}
                    </small>
                  </span>
                  {item.line && <span className="diagnostic-jump"><MapPin size={11} /> Go to</span>}
                </button>
              </li>
            );
          })}
        </ul>
      ) : !hasRun ? (
        <div className="dock-empty">
          <Terminal size={18} />
          <p>Save the strategy to compile and validate it.</p>
        </div>
      ) : doc.validationStatus === "valid" ? (
        <div className="dock-success">
          <CircleCheck size={18} />
          <div>
            <strong>Source compiled successfully.</strong>
          </div>
        </div>
      ) : (
        <div className="dock-empty">
          <Terminal size={18} />
          <p>Review the errors above and update the source.</p>
        </div>
      )}

     </div>
  );
}
````

## File: src/features/strategies/components/ParametersPanel.tsx
````typescript
import { useState } from "react";
import { Braces, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { ParamSpec } from "../../../core/contracts/strategies";
import type { OpenStrategyDoc } from "../state/workspace";
import { isDirty } from "../state/workspace";
import {
  paramDraftFromSchema,
  paramLabel,
  paramType,
  validateParamDraft,
} from "../lib/params";

interface ParametersPanelProps {
  doc: OpenStrategyDoc;
  runtimeCount: number;
  applying: boolean;
  resetting: boolean;
  onApply: (params: Record<string, unknown>) => void;
  onReset: () => void;
}

function previewValue(value: unknown) {
  if (value === undefined) return "—";
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.length > 48 ? `${text.slice(0, 45)}…` : text;
  } catch {
    return String(value);
  }
}

function constraints(spec: ParamSpec) {
  const parts: string[] = [];
  if (spec.min !== undefined || spec.max !== undefined) {
    parts.push(`Range ${spec.min ?? "−∞"}…${spec.max ?? "∞"}`);
  }
  if (spec.step !== undefined) parts.push(`Step ${spec.step}`);
  if (spec.enum?.length) parts.push(`Options: ${spec.enum.join(", ")}`);
  if (spec.minLength !== undefined || spec.maxLength !== undefined) {
    parts.push(`Length ${spec.minLength ?? 0}…${spec.maxLength ?? "∞"}`);
  }
  if (spec.pattern) parts.push(`Pattern ${spec.pattern}`);
  return parts;
}

function ParamField({
  name,
  spec,
  value,
  error,
  onChange,
}: {
  name: string;
  spec: ParamSpec;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const type = paramType(spec);
  const id = `param-${name.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const notes = constraints(spec);

  return (
    <div className={`param-field ${error ? "invalid" : ""}`}>
      <div className="param-field-heading">
        <label htmlFor={id}>
          <span>{paramLabel(name, spec)}</span>
          <code>{name}</code>
        </label>
        <span className={`param-type ${type}`}>{type}</span>
      </div>
      {spec.description && <p className="param-description">{spec.description}</p>}

      {type === "boolean" ? (
        <label className="param-checkbox" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{value ? "Enabled" : "Disabled"}</span>
        </label>
      ) : spec.enum?.length ? (
        <select id={id} value={value === undefined || value === null ? "" : String(value)} onChange={(event) => onChange(event.target.value)}>
          <option value="" disabled>Select a value</option>
          {spec.enum.map((option) => (
            <option key={String(option)} value={String(option)}>{String(option)}</option>
          ))}
        </select>
      ) : type === "array" || type === "object" ? (
        <textarea
          id={id}
          rows={3}
          spellCheck={false}
          value={typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
          placeholder={type === "array" ? "[]" : "{}"}
        />
      ) : type === "integer" || type === "number" ? (
        <input
          id={id}
          type="number"
          min={spec.min}
          max={spec.max}
          step={spec.step ?? (type === "integer" ? 1 : "any")}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          type="text"
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}

      <div className="param-field-meta">
        <span>Default: <b>{previewValue(spec.default)}</b></span>
        {notes.map((note) => <span key={note}>{note}</span>)}
      </div>
      {error && <p className="param-error" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Renders the parameter contract the engine actually published for this
 * strategy. Values are coerced and checked locally for fast feedback, then the
 * authoritative ParamSchema on the server validates and persists the patch.
 */
export function ParametersPanel({
  doc,
  runtimeCount,
  applying,
  resetting,
  onApply,
  onReset,
}: ParametersPanelProps) {
  const [draft, setDraft] = useState<Record<string, unknown>>(
    () => paramDraftFromSchema(doc.schema, doc.params),
  );
  const entries = Object.entries(doc.schema);
  const { values, errors } = validateParamDraft(doc.schema, draft);
  const errorCount = Object.keys(errors).length;
  const dirty = isDirty(doc);

  return (
    <div className="parameters-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">DEFINITION</p>
          <h3><SlidersHorizontal size={14} /> Parameters</h3>
        </div>
        <span className={`status-tag ${doc.schemaStatus === "COMPILE_ERROR" ? "bad" : doc.schemaStatus === "OK" ? "good" : "neutral"}`}>
          {doc.schemaStatus || "UNKNOWN"}
        </span>
      </div>

      {dirty && (
        <p className="panel-hint warn">
          This schema belongs to the last validated source. Validate the editor
          to refresh parameter definitions before tuning.
        </p>
      )}

      {!entries.length ? (
        <div className="panel-empty">
          <Braces size={20} />
          <strong>
            {doc.schemaStatus === "NO_PARAMS"
              ? "No configurable parameters"
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "Schema unavailable"
                : "No parameter schema loaded"}
          </strong>
          <p>
            {doc.schemaStatus === "NO_PARAMS"
              ? "This strategy's defineSchema() published no parameters. That is the real contract reported by the engine."
              : doc.schemaStatus === "COMPILE_ERROR"
                ? "The stored source failed to compile or defineSchema() threw, so no parameter contract can be shown. Fix and validate the source."
                : "No schema has been published for this strategy yet. Validate the source to compile it."}
          </p>
        </div>
      ) : (
        <form
          className="parameters-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (errorCount || applying || resetting) return;
            onApply(values);
          }}
        >
          <div className="param-list">
            {entries.map(([name, spec]) => (
              <ParamField
                key={name}
                name={name}
                spec={spec}
                value={draft[name]}
                error={errors[name]}
                onChange={(next) => setDraft((current) => ({ ...current, [name]: next }))}
              />
            ))}
          </div>

          <div className="parameters-footer">
            <p className="panel-hint">
              {runtimeCount
                ? `Applying hot-swaps ${runtimeCount} running instance${runtimeCount === 1 ? "" : "s"} and persists for the next start.`
                : "No instance is running. Values are persisted by the engine for the next start."}
            </p>
            {errorCount > 0 && (
              <p className="form-error" role="alert">
                Fix {errorCount} invalid parameter{errorCount === 1 ? "" : "s"} before applying.
              </p>
            )}
            <div className="parameters-actions">
              <button className="quiet-button" type="button" onClick={onReset} disabled={applying || resetting}>
                <RotateCcw size={13} /> {resetting ? "Restoring…" : "Restore defaults"}
              </button>
              <button className="primary-button compact" type="submit" disabled={applying || resetting || errorCount > 0}>
                {applying ? "Applying…" : runtimeCount ? "Apply to runtime" : "Save parameters"}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
````

## File: src/features/strategies/components/PropertiesPanel.tsx
````typescript
import { useEffect, useState } from "react";
import { Fingerprint, Info, Pencil, Save } from "lucide-react";
import { isDirty, type OpenStrategyDoc } from "../state/workspace";
import { publicStrategyId } from "../lib/params";

interface PropertiesPanelProps {
  doc: OpenStrategyDoc;
  runtimeCount: number;
  savingDescription: boolean;
  onSaveDescription: (description: string) => void;
  onRename: () => void;
}

function formatDate(value: number | null | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString();
}

export function PropertiesPanel({
  doc,
  runtimeCount,
  savingDescription,
  onSaveDescription,
  onRename,
}: PropertiesPanelProps) {
  const [description, setDescription] = useState(doc.description);
  useEffect(() => setDescription(doc.description), [doc.description]);
  const descriptionChanged = description !== doc.description;

  return (
    <div className="properties-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">DEFINITION</p>
          <h3><Fingerprint size={14} /> Properties</h3>
        </div>
        <button className="quiet-button" type="button" onClick={onRename}>
          <Pencil size={12} /> Rename
        </button>
      </div>

      <dl className="property-list">
        <div>
          <dt>Name</dt>
          <dd><code>{publicStrategyId(doc.id)}</code></dd>
        </div>
        <div>
          <dt>Source of truth</dt>
          <dd>CoreX strategy database</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDate(doc.createdAt)}</dd>
        </div>
        <div>
          <dt>Last modified</dt>
          <dd>{formatDate(doc.updatedAt)}</dd>
        </div>
        <div>
          <dt>Schema status</dt>
          <dd>{doc.schemaStatus || "Unknown"}</dd>
        </div>
        <div>
          <dt>Declared symbols</dt>
          <dd>{doc.symbols.length ? doc.symbols.join(", ") : "None reported by the engine"}</dd>
        </div>
        <div>
          <dt>Runtime instances</dt>
          <dd>{runtimeCount ? `${runtimeCount} registered` : "None registered"}</dd>
        </div>
        <div>
          <dt>Editor state</dt>
          <dd>{isDirty(doc) ? "Unsaved changes in this tab" : "Tab matches the saved source"}</dd>
        </div>
      </dl>

      <div className="property-description">
        <div className="property-description-heading">
          <label htmlFor="strategy-description">Description</label>
          <span>{description.length}/2000</span>
        </div>
        <textarea
          id="strategy-description"
          rows={4}
          maxLength={2000}
          value={description}
          placeholder="Describe what this strategy does, its market and its risk assumptions."
          onChange={(event) => setDescription(event.target.value)}
        />
        <div className="property-description-actions">
          <button
            className="primary-button compact"
            type="button"
            disabled={!descriptionChanged || savingDescription || description.length > 2000}
            onClick={() => onSaveDescription(description)}
          >
            <Save size={13} /> {savingDescription ? "Saving…" : "Save description"}
          </button>
          {descriptionChanged && !savingDescription && (
            <button className="quiet-button" type="button" onClick={() => setDescription(doc.description)}>
              Revert
            </button>
          )}
        </div>
      </div>

      <p className="property-note">
        <Info size={13} />
        This panel edits the saved definition only. Running instances, their
        account bindings and live events are separate and belong to the Runtime panel.
      </p>
    </div>
  );
}
````

## File: src/features/strategies/components/RuntimePanel.tsx
````typescript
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
````

## File: src/features/strategies/components/RuntimeParameterField.tsx
````typescript
import type { ParamSpec } from "../../../core/contracts/strategies";
import { paramLabel, paramType } from "../lib/params";
import "../runtime-start.css";

export function RuntimeParameterField({
  name,
  spec,
  value,
  onChange,
}: {
  name: string;
  spec: ParamSpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const type = paramType(spec);
  const id = `runtime-param-${name.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  return (
    <label className="runtime-parameter-field" htmlFor={id}>
      <span>{paramLabel(name, spec)} <code>{name}</code></span>
      {type === "boolean" ? (
        <input id={id} type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
      ) : spec.enum?.length ? (
        <select id={id} value={value == null ? "" : String(value)} onChange={(event) => onChange(event.target.value)}>
          {spec.enum.map((option) => <option key={String(option)} value={String(option)}>{String(option)}</option>)}
        </select>
      ) : type === "array" || type === "object" ? (
        <textarea
          id={id}
          rows={3}
          spellCheck={false}
          value={typeof value === "string" ? value : value == null ? (type === "array" ? "[]" : "{}") : JSON.stringify(value, null, 2)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          type={type === "integer" || type === "number" ? "number" : "text"}
          min={spec.min}
          max={spec.max}
          step={spec.step ?? (type === "integer" ? 1 : "any")}
          minLength={spec.minLength}
          maxLength={spec.maxLength}
          value={value == null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {spec.description && <small>{spec.description}</small>}
    </label>
  );
}
````

## File: src/features/strategies/components/StrategyExplorer.tsx
````typescript
import { Copy, FilePlus2, Pencil, Search, Trash2, Workflow, X } from "lucide-react";
import type { StrategySummary } from "../../../core/contracts/strategies";

type SortKey = "name" | "updated" | "status";

interface StrategyExplorerProps {
  strategies: StrategySummary[];
  loading: boolean;
  errorMessage?: string;
  query: string;
  onQuery: (value: string) => void;
  sort: SortKey;
  onSort: (value: SortKey) => void;
  activeId: string | null;
  openIds: string[];
  openingId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (strategy: StrategySummary) => void;
  onDuplicate: (strategy: StrategySummary) => void;
  onDelete: (strategy: StrategySummary) => void;
  collapsed: boolean;
  onToggle: () => void;
}

function statusTone(value?: string) {
  const status = String(value || "UNKNOWN").toUpperCase();
  if (["ACTIVE", "RUNNING"].includes(status)) return "good";
  if (["ERROR", "COMPILE_ERROR", "FAILED"].includes(status)) return "bad";
  if (["WARMING_UP", "STOPPING", "PAUSED"].includes(status)) return "warn";
  return "neutral";
}

function relativeTime(value?: number | null) {
  if (!value) return "No saved timestamp";
  const diff = Date.now() - value;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

export function StrategyExplorer({
  strategies,
  loading,
  errorMessage,
  query,
  onQuery,
  sort,
  onSort,
  activeId,
  openIds,
  openingId,
  onOpen,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  collapsed,
  onToggle,
}: StrategyExplorerProps) {
  if (collapsed) {
    return (
      <aside className="strategy-explorer collapsed" aria-label="Strategy explorer">
        <button className="icon-button" type="button" title="Show strategy explorer" aria-label="Show strategy explorer" onClick={onToggle}>
          <Workflow size={16} />
        </button>
        <button className="icon-button" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
          <FilePlus2 size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="strategy-explorer" aria-label="Strategy explorer">
      <div className="explorer-heading">
        <div>
          <p className="eyebrow">EXPLORER</p>
          <h2>Strategies</h2>
        </div>
        <div className="explorer-heading-actions">
          <button className="icon-button" type="button" title="Create strategy" aria-label="Create strategy" onClick={onCreate}>
            <FilePlus2 size={16} />
          </button>
          <button className="icon-button" type="button" title="Hide explorer" aria-label="Hide strategy explorer" onClick={onToggle}>
            <X size={15} />
          </button>
        </div>
      </div>

      <label className="explorer-search">
        <Search size={13} />
        <input
          type="search"
          placeholder="Search strategies…"
          aria-label="Search strategies"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>

      <div className="explorer-sort">
        <span>{strategies.length} saved</span>
        <select aria-label="Sort strategies" value={sort} onChange={(event) => onSort(event.target.value as SortKey)}>
          <option value="name">Name</option>
          <option value="updated">Last modified</option>
          <option value="status">Status</option>
        </select>
      </div>

      {errorMessage && <p className="explorer-error" role="alert">{errorMessage}</p>}
      {loading && (
        <div className="explorer-loading">
          <div className="loading-line short" />
          <div className="loading-line long" />
          <div className="loading-line medium" />
        </div>
      )}

      {!loading && !strategies.length && (
        <div className="explorer-empty">
          <p>{query ? "No saved strategies match this search." : "No strategies yet."}</p>
          {!query && <button className="quiet-button" type="button" onClick={onCreate}>Create the first strategy</button>}
        </div>
      )}

      <ul className="explorer-list">
        {strategies.map((strategy) => {
          const isActive = strategy.id === activeId;
          const isOpen = openIds.includes(strategy.id);
          return (
            <li key={strategy.id} className={`explorer-item ${isActive ? "active" : ""} ${isOpen ? "is-open" : ""}`}>
              <button
                type="button"
                className="explorer-open"
                onClick={() => onOpen(strategy.id)}
                title={`Open ${strategy.name}`}
                aria-current={isActive ? "page" : undefined}
                disabled={openingId === strategy.id}
              >
                <span className="explorer-dot" aria-hidden="true" />
                <span className="explorer-item-copy">
                  <strong>{strategy.name}</strong>
                  <small>
                    {openingId === strategy.id ? "Opening…" : relativeTime(strategy.lastModified)}
                    {isOpen ? " · open" : ""}
                  </small>
                </span>
                <span className={`status-tag ${statusTone(strategy.status)}`}>{strategy.status || "UNKNOWN"}</span>
              </button>
              <div className="explorer-actions">
                <button className="icon-button" type="button" title={`Rename ${strategy.name}`} aria-label={`Rename ${strategy.name}`} onClick={() => onRename(strategy)}>
                  <Pencil size={13} />
                </button>
                <button className="icon-button" type="button" title={`Duplicate ${strategy.name}`} aria-label={`Duplicate ${strategy.name}`} onClick={() => onDuplicate(strategy)}>
                  <Copy size={13} />
                </button>
                <button className="icon-button danger-icon" type="button" title={`Delete ${strategy.name}`} aria-label={`Delete ${strategy.name}`} onClick={() => onDelete(strategy)}>
                  <Trash2 size={13} />
                </button>
              </div>
              {strategy.schemaStatus && strategy.schemaStatus !== "OK" && (
                <span className={`explorer-schema ${strategy.schemaStatus === "COMPILE_ERROR" ? "bad" : ""}`}>{strategy.schemaStatus}</span>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export type { SortKey };
````

## File: src/features/strategies/components/StrategyTabs.tsx
````typescript
import type { KeyboardEvent } from "react";
import { FileCode2, X } from "lucide-react";

export interface StrategyTabItem {
  id: string;
  name: string;
  dirty: boolean;
  invalid: boolean;
}

interface StrategyTabsProps {
  tabs: StrategyTabItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}

/**
 * Open-document strip. Tabs are session state only: a saved strategy appears
 * here after it is opened, and closing a tab never deletes the definition.
 */
export function StrategyTabs({
  tabs,
  activeId,
  onSelect,
  onClose,
}: StrategyTabsProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (!tabs.length) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === activeId);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (next) onSelect(next.id);
  };

  return (
    <div className="strategy-tabs" role="tablist" aria-label="Open strategies" onKeyDown={handleKeyDown}>
      <div className="strategy-tab-scroll">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div key={tab.id} className={`strategy-tab ${active ? "active" : ""} ${tab.dirty ? "dirty" : ""}`}>
              <button
                type="button"
                role="tab"
                aria-selected={active}
                className="strategy-tab-label"
                title={tab.dirty ? `${tab.name} — unsaved changes` : tab.name}
                onClick={() => onSelect(tab.id)}
              >
                <FileCode2 size={13} />
                <span>{tab.name}</span>
                {tab.invalid && <span className="strategy-tab-invalid" title="Last validation failed" aria-label="Last validation failed" />}
                {tab.dirty && <span className="strategy-tab-dirty" title="Unsaved changes" aria-label="Unsaved changes" />}
              </button>
              <button
                type="button"
                className="strategy-tab-close"
                aria-label={`Close ${tab.name}`}
                title={`Close ${tab.name}`}
                onClick={() => onClose(tab.id)}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        {!tabs.length && <span className="strategy-tabs-empty">No open strategy documents</span>}
      </div>
    </div>
  );
}
````

## File: src/features/strategies/lib/activity.ts
````typescript
import type { RealtimeMessage } from "../../../core/realtime/client";
import { publicStrategyId } from "./params";

/** Human label for the event types the strategies workspace actually receives. */
export function eventTitle(type: string) {
  const labels: Record<string, string> = {
    STRATEGY_LOADED: "Strategy loaded",
    STRATEGY_UNLOADED: "Strategy unloaded",
    STRATEGY_START: "Strategy started",
    STRATEGY_STOP: "Strategy stopped",
    STRATEGY_STATE: "Strategy state changed",
    STRATEGY_PARAMS_UPDATED: "Parameters updated",
    STRATEGY_SIGNAL: "Strategy signal",
    STRATEGY_SIGNAL_EXECUTED: "Signal executed",
    STRATEGY_METRICS_TICK: "Metrics tick",
    STRATEGY_PLOT_UPDATE: "Plot update",
    RUNTIME_STOPPED: "Runtime stopped",
    RUNTIME_MEMORY_WARNING: "Runtime memory warning",
    WORKER_STATE: "Worker state changed",
    ORDER_CREATED: "Order created",
    ORDER_FILLED: "Order filled",
    ORDER_CANCELLED: "Order cancelled",
    ORDER_UPDATED: "Order updated",
    POSITION_UPDATED: "Position updated",
    PORTFOLIO_UPDATED: "Portfolio updated",
    SYSTEM_LOG: "System log",
    SYSTEM_ERROR: "System error",
    MARKET_LOST: "Market connection lost",
  };
  return labels[type] || type.replaceAll("_", " ").toLowerCase();
}

export function eventDetail(message: RealtimeMessage) {
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  const value = payload.message ?? payload.reason ?? payload.error ?? payload.status
    ?? payload.symbol ?? payload.runtimeId ?? payload.jobId;
  if (value == null) return "Server event received";
  if (typeof value === "object") {
    try {
      const text = JSON.stringify(value);
      return text.length > 160 ? `${text.slice(0, 157)}…` : text;
    } catch {
      return "Server event received";
    }
  }
  return String(value).slice(0, 160);
}

export function eventTime(message: RealtimeMessage) {
  const timestamp = Number(message.meta?.ts || 0);
  return timestamp > 0 ? new Date(timestamp).toLocaleTimeString() : "Just now";
}

export function eventRuntimeId(message: RealtimeMessage) {
  if (message.meta?.runtimeId) return message.meta.runtimeId;
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  return typeof payload.runtimeId === "string" ? payload.runtimeId : "";
}

function ownValues(message: RealtimeMessage) {
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  return [
    message.meta?.strategyId,
    message.meta?.runtimeId,
    payload.strategyId,
    payload.strategyName,
    payload.name,
    payload.id,
    payload.runtimeId,
    payload.message,
  ]
    .filter((value): value is string => typeof value === "string" && value.length > 0);
}

/**
 * An event belongs to a strategy when the server stamped its identity on the
 * envelope/payload, or when an owned runtime id appears in it. No inference is
 * made from timing or ordering.
 */
export function eventMatchesStrategy(
  message: RealtimeMessage,
  strategyId: string,
  runtimeIds: string[],
) {
  const plainName = publicStrategyId(strategyId);
  if (!plainName) return false;
  if (message.meta?.runtimeId && runtimeIds.includes(message.meta.runtimeId)) return true;
  const values = ownValues(message);
  return values.some((value) =>
    value === strategyId
    || value === plainName
    || value.endsWith(`::${plainName}`)
    || runtimeIds.includes(value),
  );
}

/** Runtime events are the subset that describe this definition's instances. */
export function isRuntimeEvent(message: RealtimeMessage) {
  const type = message.type.toUpperCase();
  return type.startsWith("RUNTIME_")
    || type === "STRATEGY_START"
    || type === "STRATEGY_STOP"
    || type === "STRATEGY_STATE"
    || type === "STRATEGY_METRICS_TICK"
    || type === "STRATEGY_SIGNAL"
    || type === "STRATEGY_SIGNAL_EXECUTED"
    || type === "ORDER_CREATED"
    || type === "ORDER_FILLED"
    || type === "ORDER_CANCELLED"
    || type === "ORDER_UPDATED";
}
````

## File: src/features/strategies/lib/params.ts
````typescript
import type { ParamSpec, ParamSpecMap } from "../../../core/contracts/strategies";

/** Strip the server-internal `userId::` scope from a strategy identity. */
export function publicStrategyId(value: unknown) {
  const raw = String(value ?? "");
  const index = raw.indexOf("::");
  return index >= 0 ? raw.slice(index + 2) : raw;
}

export function defaultParamsFromSchema(schema: ParamSpecMap): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(schema)) {
    if (spec && typeof spec === "object" && "default" in spec && spec.default !== undefined) {
      result[key] = spec.default;
    }
  }
  return result;
}

export function paramDraftFromSchema(
  schema: ParamSpecMap,
  params: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  return { ...defaultParamsFromSchema(schema), ...(params || {}) };
}

export function paramType(spec: ParamSpec): string {
  const raw = String(spec.type || "string").toLowerCase();
  if (["int", "integer"].includes(raw)) return "integer";
  if (["float", "double", "number"].includes(raw)) return "number";
  if (["bool", "boolean"].includes(raw)) return "boolean";
  if (["json", "object", "array"].includes(raw)) return raw === "array" ? "array" : "object";
  return "string";
}

export function paramLabel(key: string, spec: ParamSpec) {
  return spec.label && spec.label !== key ? spec.label : key;
}

export interface ParamCoercion {
  ok: boolean;
  value?: unknown;
  error?: string;
}

function numberInRange(value: number, spec: ParamSpec): string | null {
  if (spec.min !== undefined && value < spec.min) return `Must be at least ${spec.min}.`;
  if (spec.max !== undefined && value > spec.max) return `Must be at most ${spec.max}.`;
  return null;
}

/** Coerce one form value to the schema's declared type. The server remains the authority. */
export function coerceParamValue(spec: ParamSpec, raw: unknown): ParamCoercion {
  const type = paramType(spec);

  if (type === "boolean") {
    if (typeof raw === "boolean") return { ok: true, value: raw };
    const text = String(raw).trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(text)) return { ok: true, value: true };
    if (["false", "0", "no", "off", ""].includes(text)) return { ok: true, value: false };
    return { ok: false, error: "Enter true or false." };
  }

  if (type === "integer" || type === "number") {
    if (raw === "" || raw === null || raw === undefined) {
      return { ok: false, error: "A value is required." };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) return { ok: false, error: "Enter a valid number." };
    if (type === "integer" && !Number.isInteger(value)) return { ok: false, error: "Enter a whole number." };
    const rangeError = numberInRange(value, spec);
    if (rangeError) return { ok: false, error: rangeError };
    return { ok: true, value };
  }

  if (type === "array" || type === "object") {
    if (typeof raw === "object") return { ok: true, value: raw };
    try {
      const parsed = JSON.parse(String(raw));
      const matchesArray = Array.isArray(parsed);
      if (type === "array" && !matchesArray) return { ok: false, error: "Enter a JSON array." };
      if (type === "object" && (matchesArray || parsed === null || typeof parsed !== "object")) {
        return { ok: false, error: "Enter a JSON object." };
      }
      return { ok: true, value: parsed };
    } catch {
      return { ok: false, error: "Enter valid JSON." };
    }
  }

  const value = String(raw ?? "");
  if (spec.enum?.length) {
    const match = spec.enum.find((option) => String(option) === value);
    if (match === undefined) return { ok: false, error: `Choose one of: ${spec.enum.join(", ")}.` };
    return { ok: true, value: match };
  }
  if (spec.minLength !== undefined && value.length < spec.minLength) {
    return { ok: false, error: `Use at least ${spec.minLength} characters.` };
  }
  if (spec.maxLength !== undefined && value.length > spec.maxLength) {
    return { ok: false, error: `Use at most ${spec.maxLength} characters.` };
  }
  if (spec.pattern) {
    try {
      if (!new RegExp(spec.pattern).test(value)) return { ok: false, error: "Value does not match the required pattern." };
    } catch {
      // An invalid server pattern must not block editing; the server validates again.
    }
  }
  return { ok: true, value };
}

export interface ParamValidation {
  values: Record<string, unknown>;
  errors: Record<string, string>;
}

/** Build the patch that will be sent to the server, rejecting obvious invalid input. */
export function validateParamDraft(schema: ParamSpecMap, draft: Record<string, unknown>): ParamValidation {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [key, spec] of Object.entries(schema)) {
    const raw = draft[key];
    if (raw === undefined) {
      // An absent field must not be transmitted as an unrelated value: only a
      // declared default is safe to apply.
      if (spec.default !== undefined) values[key] = spec.default;
      continue;
    }
    const result = coerceParamValue(spec, raw);
    if (result.ok) {
      values[key] = result.value;
    } else if (raw !== "") {
      errors[key] = result.error || "Invalid value.";
    } else if (spec.default !== undefined) {
      values[key] = spec.default;
    }
  }
  return { values, errors };
}

export function countDiagnostics(diagnostics: { severity: string }[]) {
  let errors = 0;
  let warnings = 0;
  for (const item of diagnostics) {
    const severity = String(item.severity || "error").toLowerCase();
    if (severity === "warning") warnings += 1;
    else if (severity === "info" || severity === "hint") continue;
    else errors += 1;
  }
  return { errors, warnings, total: diagnostics.length };
}

export function formatSourceStats(code: string) {
  const lines = code ? code.split("\n").length : 0;
  return { lines, characters: code.length };
}
````

## File: src/features/strategies/pages/StrategiesPage.tsx
````typescript
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import "../strategies-workspace.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  FileCode2,
  History,
  Loader2,
  Save,
  ShieldCheck,
  Terminal,
  Undo2,
  Activity,
  Workflow,
  X,
  Settings2,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { accountsApi } from "../../../core/api/accounts";
import { runtimesApi } from "../../../core/api/runtimes";
import { strategiesApi } from "../../../core/api/strategies";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { readWorkspaceSnapshot, writeWorkspaceSnapshot } from "../state/workspacePersistence";
import {
  DiagnosticsSchema,
  type StrategyDiagnostic,
  type StrategySummary,
} from "../../../core/contracts/strategies";
import { ConfirmDialog, TextPromptDialog, UnsavedChangesDialog } from "../../../core/ui/dialogs";
import { useStrategyWorkspace, isDirty, type OpenStrategyDoc } from "../state/workspace";
import { countDiagnostics, formatSourceStats, publicStrategyId } from "../lib/params";
import type { CodeEditorHandle } from "../components/CodeEditor";
import { StrategyExplorer, type SortKey } from "../components/StrategyExplorer";
import { StrategyTabs } from "../components/StrategyTabs";
import { ParametersPanel } from "../components/ParametersPanel";
import { PropertiesPanel } from "../components/PropertiesPanel";
import { DiagnosticsPanel } from "../components/DiagnosticsPanel";
import { RuntimePanel } from "../components/RuntimePanel";
import { ActivityPanel } from "../components/ActivityPanel";

type NoticeTone = "good" | "bad" | "warn" | "info";

interface Notice {
  tone: NoticeTone;
  title: string;
  message: string;
}

type Prompt =
  | { kind: "create"; name: string; error: string }
  | { kind: "rename"; target: StrategySummary; name: string; error: string }
  | { kind: "duplicate"; target: StrategySummary; name: string; error: string };

const CodeEditor = lazy(() => import("../components/CodeEditor").then((module) => ({ default: module.CodeEditor })));

const NAME_HINT = "1–64 characters: letters, numbers, dots, underscores or hyphens. Spaces become underscores.";

function normalizeStrategyName(value: string) {
  const plain = value.trim().replace(/\s+/g, "_").replace(/\.js$/, "");
  return /^[A-Za-z0-9_.-]{1,64}$/.test(plain) ? plain : "";
}

function fieldErrorText(value: unknown) {
  if (!value || typeof value !== "object") return "";
  return Object.entries(value as Record<string, unknown>)
    .map(([field, message]) => `${field}: ${String(message)}`)
    .join(" · ");
}

export default function StrategiesPage() {
  const queryClient = useQueryClient();
  const userId = useSession((state) => state.user?.id ?? null);
  const restoredForUserRef = useRef<string | null>(null);
  const docs = useStrategyWorkspace((state) => state.docs);
  const order = useStrategyWorkspace((state) => state.order);
  const activeId = useStrategyWorkspace((state) => state.activeId);
  const inspectorTab = useStrategyWorkspace((state) => state.inspectorTab);
  const dockTab = useStrategyWorkspace((state) => state.dockTab);
  const dockOpen = useStrategyWorkspace((state) => state.dockOpen);
  const explorerOpen = useStrategyWorkspace((state) => state.explorerOpen);
  const inspectorOpen = useStrategyWorkspace((state) => state.inspectorOpen);
  const editorStates = useStrategyWorkspace((state) => state.editorStates);
  const editorPreferences = useStrategyWorkspace((state) => state.editorPreferences);
  const navigate = useNavigate();

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const openingRef = useRef<string | null>(null);
  const savingRef = useRef<string | null>(null);
  const validatingRef = useRef<string | null>(null);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [applyingParams, setApplyingParams] = useState(false);
  const [resettingParams, setResettingParams] = useState(false);
  const [savingDescription, setSavingDescription] = useState(false);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [promptBusy, setPromptBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StrategySummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState("");
  const [revertTarget, setRevertTarget] = useState<string | null>(null);
  const [resetParamsOpen, setResetParamsOpen] = useState(false);

  const strategiesQuery = useQuery({ queryKey: ["strategies", userId], queryFn: strategiesApi.list });
  const runtimesQuery = useQuery({ queryKey: ["runtimes", userId], queryFn: runtimesApi.list, enabled: Boolean(activeId) });
  const accountsQuery = useQuery({ queryKey: ["accounts", userId], queryFn: accountsApi.list, enabled: dockOpen && dockTab === "runtime" });

  const activeDoc: OpenStrategyDoc | null = activeId ? docs[activeId] || null : null;
  const activeDocId = activeDoc?.id || "";
  const dirtyCount = order.reduce((total, id) => total + (docs[id] && isDirty(docs[id]) ? 1 : 0), 0);
  const openTabs = order
    .map((id) => docs[id])
    .filter((doc): doc is OpenStrategyDoc => Boolean(doc))
    .map((doc) => ({
      id: doc.id,
      name: doc.name,
      dirty: isDirty(doc),
      invalid: doc.validationStatus === "invalid",
    }));

  const sortedStrategies = useMemo(() => {
    const search = query.trim().toLowerCase();
    const list = (strategiesQuery.data || []).filter((strategy) => {
      if (!search) return true;
      return strategy.name.toLowerCase().includes(search)
        || String(strategy.description || "").toLowerCase().includes(search)
        || strategy.symbols.some((symbol) => symbol.toLowerCase().includes(search));
    });
    return [...list].sort((a, b) => {
      if (sort === "updated") return (b.lastModified || 0) - (a.lastModified || 0) || a.name.localeCompare(b.name);
      if (sort === "status") return String(a.status || "").localeCompare(String(b.status || "")) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
  }, [strategiesQuery.data, query, sort]);

  const strategyRuntimes = useMemo(
    () => (runtimesQuery.data || []).filter((runtime) => activeDocId && runtime.strategyId === activeDocId),
    [runtimesQuery.data, activeDocId],
  );
  const runtimeIds = useMemo(() => strategyRuntimes.map((runtime) => runtime.runtimeId), [strategyRuntimes]);
  const showNotice = useCallback((tone: NoticeTone, title: string, message: string) => {
    setNotice({ tone, title, message });
  }, []);
  const isCurrentUser = useCallback(
    () => Boolean(userId) && useSession.getState().user?.id === userId,
    [userId],
  );

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 4_500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const refreshLists = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["strategies"] });
    void queryClient.invalidateQueries({ queryKey: ["runtimes"] });
  }, [queryClient]);

  const openStrategy = useCallback(async (id: string, fallback?: StrategySummary) => {
    const state = useStrategyWorkspace.getState();
    if (state.docs[id]) {
      state.setActive(id);
      return;
    }
    if (openingRef.current) return;
    openingRef.current = id;
    setOpeningId(id);
    try {
      const cached = queryClient.getQueryData<StrategySummary[]>(["strategies", userId])?.find((item) => item.id === id);
      const summary = cached || fallback;
      const [detail, schemaState] = await Promise.all([
        strategiesApi.get(id),
        strategiesApi.schemaState(id).catch(() => null),
      ]);
      if (!isCurrentUser()) return;
      const schema = schemaState ? schemaState.schema : detail.schema;
      const compileFailed = schemaState?.status === "COMPILE_ERROR";
      const diagnostics: StrategyDiagnostic[] = compileFailed && schemaState.error
        ? [{ severity: "error", code: "SCHEMA_STATE", message: schemaState.error }]
        : [];
      const doc: OpenStrategyDoc = {
        id,
        name: id,
        code: detail.code,
        savedCode: detail.code,
        description: detail.description || "",
        schema,
        params: detail.params,
        symbols: summary?.symbols || [],
        schemaStatus: schemaState?.status || summary?.schemaStatus || "UNKNOWN",
        createdAt: detail.createdAt ?? summary?.createdAt ?? null,
        updatedAt: detail.updatedAt ?? null,
        diagnostics,
        diagnosticsSource: "saved",
        diagnosticsAt: diagnostics.length ? Date.now() : null,
        validationStatus: diagnostics.length ? "invalid" : "unknown",
        staleAt: null,
      };
      useStrategyWorkspace.getState().openDoc(doc);
    } catch (error) {
      showNotice("bad", "Strategy could not be opened", toApiError(error).message);
    } finally {
      openingRef.current = null;
      setOpeningId(null);
    }
  }, [queryClient, showNotice, isCurrentUser]);

  useEffect(() => {
    if (!userId || !strategiesQuery.isSuccess || restoredForUserRef.current === userId) return;
    const snapshot = readWorkspaceSnapshot(userId);
    if (!snapshot) {
      restoredForUserRef.current = userId;
      return;
    }

    useStrategyWorkspace.getState().restoreUiState({
      inspectorTab: snapshot.inspectorTab,
      dockTab: snapshot.dockTab,
      // Always restore the output area open so lower diagnostics/runtime/activity
      // content remains visible after navigation or reload.
      dockOpen: true,
      explorerOpen: snapshot.explorerOpen,
      inspectorOpen: snapshot.inspectorOpen,
      editorStates: snapshot.editorStates || {},
      editorPreferences: snapshot.editorPreferences || useStrategyWorkspace.getState().editorPreferences,
    });

    let cancelled = false;
    void (async () => {
      const available = new Set((strategiesQuery.data || []).map((item) => item.id));
      for (const id of snapshot.openStrategyIds) {
        if (cancelled) return;
        if (available.has(id)) {
          const summary = strategiesQuery.data?.find((item) => item.id === id);
          await openStrategy(id, summary);
        }
      }
      if (!cancelled && snapshot.activeStrategyId && available.has(snapshot.activeStrategyId)) {
        useStrategyWorkspace.getState().setActive(snapshot.activeStrategyId);
      }
      if (!cancelled && useSession.getState().user?.id === userId) {
        restoredForUserRef.current = userId;
      }
    })();

    return () => { cancelled = true; };
  }, [userId, strategiesQuery.isSuccess, strategiesQuery.data, openStrategy]);

  useEffect(() => {
    if (!userId || restoredForUserRef.current !== userId || !strategiesQuery.isSuccess) return;
    writeWorkspaceSnapshot(userId, {
      version: 1,
      openStrategyIds: order,
      activeStrategyId: activeId,
      inspectorTab,
      dockTab,
      dockOpen,
      explorerOpen,
      inspectorOpen,
      editorStates,
      editorPreferences,
    });
  }, [userId, strategiesQuery.isSuccess, order, activeId, inspectorTab, dockTab, dockOpen, explorerOpen, inspectorOpen, editorStates, editorPreferences]);

  const saveDoc = useCallback(async (doc: OpenStrategyDoc, options?: { force?: boolean }) => {
    if (savingRef.current) return false;
    savingRef.current = doc.id;
    setSavingId(doc.id);
    try {
      const saved = await strategiesApi.save(doc.id, doc.code, options?.force ? null : doc.updatedAt);
      if (!isCurrentUser()) return false;
      useStrategyWorkspace.getState().setSaved(doc.id, {
        code: saved.code,
        updatedAt: saved.updatedAt ?? null,
        schema: saved.schema,
        params: saved.params,
        description: saved.description ?? undefined,
      });
      showNotice("good", "Strategy saved", `The engine compiled and stored ${publicStrategyId(saved.id)}.`);
      refreshLists();
      return true;
    } catch (error) {
      if (!isCurrentUser()) return false;
      const api = toApiError(error);
      if (api.code === "STALE_STRATEGY") {
        const details = api.details as { updatedAt?: number | null } | undefined;
        useStrategyWorkspace.getState().setStale(doc.id, details?.updatedAt ?? null);
        showNotice("warn", "Save rejected: newer server revision", api.message);
      } else if (Array.isArray(api.diagnostics) && api.diagnostics.length) {
        const parsed = DiagnosticsSchema.safeParse(api.diagnostics);
        const diagnostics: StrategyDiagnostic[] = parsed.success && parsed.data.length
          ? parsed.data
          : [{ severity: "error", code: api.code, message: api.message }];
        useStrategyWorkspace.getState().setDiagnostics(doc.id, diagnostics, "unsaved", "invalid");
        useStrategyWorkspace.getState().setDockTab("diagnostics");
        showNotice("bad", "Strategy was not saved", api.message);
      } else {
        showNotice("bad", "Strategy was not saved", api.message);
      }
      return false;
    } finally {
      savingRef.current = null;
      setSavingId(null);
    }
  }, [refreshLists, showNotice, isCurrentUser]);

  const validateDoc = useCallback(async (doc: OpenStrategyDoc) => {
    if (validatingRef.current) return;
    validatingRef.current = doc.id;
    setValidatingId(doc.id);
    try {
      const result = await strategiesApi.validate(doc.id, doc.code);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      store.setDiagnostics(
        doc.id,
        result.diagnostics,
        "unsaved",
        result.valid ? "valid" : "invalid",
        result.valid ? result.schema : undefined,
        result.valid ? result.symbols : undefined,
      );
      store.setDockTab("diagnostics");
      if (result.valid) {
        const count = Object.keys(result.schema).length;
        showNotice(
          "good",
          "Compiler accepted the buffer",
          `The engine compiled the unsaved source without saving it${count ? ` and published ${count} parameter${count === 1 ? "" : "s"}` : ""}.`,
        );
      } else {
        const first = result.diagnostics[0];
        showNotice(
          "bad",
          "Validation failed",
          first ? `${first.message}${first.line ? ` (line ${first.line})` : ""}` : "The engine rejected the source.",
        );
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      showNotice("bad", "Validation request failed", toApiError(error).message);
    } finally {
      validatingRef.current = null;
      setValidatingId(null);
    }
  }, [showNotice, isCurrentUser]);

  const saveActiveDoc = useCallback(() => {
    const state = useStrategyWorkspace.getState();
    const doc = state.activeId ? state.docs[state.activeId] : null;
    if (!doc) return;
    if (doc.staleAt !== null) {
      showNotice("warn", "Resolve the server revision first", "Reload the newer server source or explicitly overwrite it before saving again.");
      return;
    }
    void saveDoc(doc);
  }, [saveDoc, showNotice]);

  const validateActiveDoc = useCallback(() => {
    const state = useStrategyWorkspace.getState();
    const doc = state.activeId ? state.docs[state.activeId] : null;
    if (doc) void validateDoc(doc);
  }, [validateDoc]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        if (!activeId) return;
        event.preventDefault();
        saveActiveDoc();
      } else if (event.key === "Enter") {
        if (!activeId) return;
        event.preventDefault();
        validateActiveDoc();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeId, saveActiveDoc, validateActiveDoc]);

  useEffect(() => {
    if (!dirtyCount) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirtyCount]);

  const requestClose = (id: string) => {
    const doc = docs[id];
    if (!doc) return;
    if (isDirty(doc)) {
      setCloseError("");
      setCloseTarget(id);
      return;
    }
    useStrategyWorkspace.getState().closeDoc(id);
  };

  const closeTargetDoc = closeTarget ? docs[closeTarget] || null : null;

  const confirmCloseSave = async () => {
    if (!closeTargetDoc) return;
    setCloseBusy(true);
    setCloseError("");
    const ok = await saveDoc(closeTargetDoc);
    setCloseBusy(false);
    if (ok) {
      useStrategyWorkspace.getState().closeDoc(closeTargetDoc.id);
      setCloseTarget(null);
    } else {
      setCloseError("The save did not succeed. Resolve the diagnostics or discard the changes.");
    }
  };

  const confirmDiscardClose = () => {
    if (!closeTargetDoc) return;
    useStrategyWorkspace.getState().closeDoc(closeTargetDoc.id);
    setCloseTarget(null);
    setCloseError("");
  };

  const reloadActive = async () => {
    if (!activeDoc) return;
    setReloadingId(activeDoc.id);
    try {
      const [detail, schemaState] = await Promise.all([
        strategiesApi.get(activeDoc.id),
        strategiesApi.schemaState(activeDoc.id).catch(() => null),
      ]);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      store.reloadedDoc(activeDoc.id, {
        code: detail.code,
        description: detail.description || "",
        schema: schemaState ? schemaState.schema : detail.schema,
        schemaStatus: schemaState?.status,
        params: detail.params,
        updatedAt: detail.updatedAt ?? null,
      });
      if (schemaState?.status === "COMPILE_ERROR" && schemaState.error) {
        store.setDiagnostics(
          activeDoc.id,
          [{ severity: "error", code: "SCHEMA_STATE", message: schemaState.error }],
          "saved",
          "invalid",
          schemaState.schema,
        );
      }
      showNotice("info", "Reloaded server version", "The tab now matches the authoritative database revision.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Reload failed", toApiError(error).message);
    } finally {
      setReloadingId(null);
    }
  };

  const submitPrompt = async () => {
    if (!prompt || promptBusy) return;
    const cleaned = normalizeStrategyName(prompt.name);
    if (!cleaned) {
      setPrompt((current) => current ? { ...current, error: NAME_HINT } as Prompt : current);
      return;
    }
    setPromptBusy(true);
    setPrompt((current) => current ? { ...current, error: "" } as Prompt : current);
    try {
      if (prompt.kind === "create") {
        const id = await strategiesApi.create(cleaned);
        if (!isCurrentUser()) return;
        await queryClient.invalidateQueries({ queryKey: ["strategies"] });
        if (!isCurrentUser()) return;
        setPrompt(null);
        showNotice("good", "Strategy created", `${cleaned} was created from the engine-owned template.`);
        await openStrategy(id, {
          id,
          name: id,
          symbols: [],
          schema: {},
          params: {},
          description: "",
          createdAt: Date.now(),
          lastModified: Date.now(),
          status: "STOPPED",
        });
      } else if (prompt.kind === "rename") {
        const result = await strategiesApi.rename(prompt.target.id, cleaned);
        if (!isCurrentUser()) return;
        useStrategyWorkspace.getState().renameDoc(prompt.target.id, result.id, result.updatedAt);
        setPrompt(null);
        showNotice("good", "Strategy renamed", `The identity is now ${result.id}; source and history were preserved.`);
        refreshLists();
      } else {
        const newId = await strategiesApi.duplicate(prompt.target.id, cleaned);
        if (!isCurrentUser()) return;
        await queryClient.invalidateQueries({ queryKey: ["strategies"] });
        if (!isCurrentUser()) return;
        setPrompt(null);
        showNotice("good", "Strategy duplicated", `${cleaned} contains the copied source. Runtime instances and trading history were not copied.`);
        await openStrategy(newId, {
          ...prompt.target,
          id: newId,
          name: newId,
          description: prompt.target.description ? `${prompt.target.description} (copy)` : "",
          lastModified: Date.now(),
          createdAt: Date.now(),
          status: "STOPPED",
        });
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      const message = toApiError(error).message;
      setPrompt((current) => current ? { ...current, error: message } as Prompt : current);
    } finally {
      setPromptBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await strategiesApi.remove(target.id);
      if (!isCurrentUser()) return;
      const store = useStrategyWorkspace.getState();
      if (store.docs[target.id]) store.closeDoc(target.id);
      setDeleteTarget(null);
      showNotice("good", "Strategy deleted", `${target.name} was removed from the engine database. Trading history was not deleted.`);
      refreshLists();
    } catch (error) {
      setDeleteError(toApiError(error).message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const startRuntime = async (input: { accountId: string; symbol: string; timeframe: string; params: Record<string, unknown> }) => {
    if (!activeDoc || starting) return;
    setStarting(true);
    try {
      const result = await runtimesApi.start(activeDoc.id, input);
      if (!isCurrentUser()) return;
      showNotice("good", "Runtime start accepted", `The engine registered ${result.symbol} in ${result.mode} mode. Opening Analysis.`);
      refreshLists();
      navigate(`/analysis?runtimeId=${encodeURIComponent(result.runtimeId)}`);
    } catch (error) {
      showNotice("bad", "Runtime was not started", toApiError(error).message);
    } finally {
      setStarting(false);
    }
  };

  const stopRuntime = async (runtime: { runtimeId: string; strategyId: string }) => {
    if (stoppingId) return;
    setStoppingId(runtime.runtimeId);
    try {
      await runtimesApi.stop(runtime.strategyId, runtime.runtimeId);
      if (!isCurrentUser()) return;
      showNotice("info", "Stop requested", "The engine is closing this runtime instance.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Runtime was not stopped", toApiError(error).message);
    } finally {
      setStoppingId(null);
    }
  };

  const restartRuntime = async () => {
    if (!activeDoc || restarting) return;
    setRestarting(true);
    try {
      await runtimesApi.restart(activeDoc.id);
      if (!isCurrentUser()) return;
      showNotice("info", "Restart requested", "The engine is restarting the registered instances of this strategy.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Runtime was not restarted", toApiError(error).message);
    } finally {
      setRestarting(false);
    }
  };

  const applyParameters = async (values: Record<string, unknown>) => {
    if (!activeDoc || applyingParams) return;
    const id = activeDoc.id;
    setApplyingParams(true);
    try {
      const result = await runtimesApi.patchParams(id, values);
      if (!isCurrentUser()) return;
      const detail = await strategiesApi.get(id);
      if (!isCurrentUser()) return;
      useStrategyWorkspace.getState().updateParams(id, detail.params);
      showNotice(
        "good",
        "Parameters accepted",
        result.message || (strategyRuntimes.length
          ? "The engine validated, persisted and hot-swapped the patch."
          : "The engine validated and persisted the values for the next start."),
      );
      refreshLists();
    } catch (error) {
      const api = toApiError(error);
      const fields = fieldErrorText(api.errors);
      showNotice("bad", "Parameters were not applied", fields ? `${api.message} ${fields}` : api.message);
    } finally {
      setApplyingParams(false);
    }
  };

  const confirmResetParameters = async () => {
    if (!activeDoc || resettingParams) return;
    const id = activeDoc.id;
    setResettingParams(true);
    try {
      await runtimesApi.resetParams(id);
      if (!isCurrentUser()) return;
      const detail = await strategiesApi.get(id);
      if (!isCurrentUser()) return;
      useStrategyWorkspace.getState().updateParams(id, detail.params);
      setResetParamsOpen(false);
      showNotice("good", "Defaults restored", "The engine reset parameters to the schema defaults and persisted them.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Defaults were not restored", toApiError(error).message);
    } finally {
      setResettingParams(false);
    }
  };

  const saveDescription = async (description: string) => {
    if (!activeDoc || savingDescription) return;
    const id = activeDoc.id;
    setSavingDescription(true);
    try {
      const result = await strategiesApi.updateMetadata(id, description);
      useStrategyWorkspace.getState().applyMetadata(id, result?.description ?? description, result?.updatedAt ?? activeDoc.updatedAt);
      showNotice("good", "Description saved", "The definition metadata was stored by the engine.");
      refreshLists();
    } catch (error) {
      showNotice("bad", "Description was not saved", toApiError(error).message);
    } finally {
      setSavingDescription(false);
    }
  };

  const promptCopy = prompt
    ? prompt.kind === "create"
      ? {
        title: "Create strategy",
        description: "The engine creates the source from its package-owned template and opens it in this workspace.",
        label: "Strategy name",
        confirm: "Create & open",
        placeholder: "e.g. MomentumBreakout",
      }
      : prompt.kind === "rename"
        ? {
          title: `Rename ${prompt.target.name}`,
          description: "The strategy keeps its record, parameters and history; only its identity changes.",
          label: "New name",
          confirm: "Rename strategy",
          placeholder: "New strategy name",
        }
        : {
          title: `Duplicate ${prompt.target.name}`,
          description: "The saved source is copied into a new independent identity. Runtime instances and trading history are never copied.",
          label: "New strategy name",
          confirm: "Duplicate & open",
          placeholder: `${prompt.target.name}_copy`,
        }
    : null;

  const runtimeError = runtimesQuery.isError ? toApiError(runtimesQuery.error).message : "";
  const diagnosticsCounts = activeDoc ? countDiagnostics(activeDoc.diagnostics) : { errors: 0, warnings: 0, total: 0 };
  const sourceStats = activeDoc ? formatSourceStats(activeDoc.code) : null;
  const parametersKey = activeDoc
    ? `${activeDoc.id}:${activeDoc.updatedAt ?? "none"}:${Object.keys(activeDoc.schema).join("|")}:${JSON.stringify(activeDoc.params)}`
    : "none";

  return (
    <section className="strategy-ide">
      {notice && (
        <div className={`workspace-toast ${notice.tone}`} role="status" aria-live="polite">
          <span>{notice.title}</span>
          <p>{notice.message}</p>
          <button className="icon-button" type="button" aria-label="Dismiss message" title="Dismiss" onClick={() => setNotice(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      <div className="ide-body">
        <StrategyExplorer
          strategies={sortedStrategies}
          loading={strategiesQuery.isLoading}
          errorMessage={strategiesQuery.isError ? toApiError(strategiesQuery.error).message : undefined}
          query={query}
          onQuery={setQuery}
          sort={sort}
          onSort={setSort}
          activeId={activeId}
          openIds={order}
          openingId={openingId}
          onOpen={(id) => { void openStrategy(id); }}
          onCreate={() => setPrompt({ kind: "create", name: "", error: "" })}
          onRename={(strategy) => setPrompt({ kind: "rename", target: strategy, name: strategy.name, error: "" })}
          onDuplicate={(strategy) => setPrompt({ kind: "duplicate", target: strategy, name: `${strategy.name}_copy`, error: "" })}
          onDelete={(strategy) => { setDeleteError(""); setDeleteTarget(strategy); }}
          collapsed={!explorerOpen}
          onToggle={() => useStrategyWorkspace.getState().toggleExplorer()}
        />

        <div className="ide-main">
          <StrategyTabs
            tabs={openTabs}
            activeId={activeId}
            onSelect={(id) => useStrategyWorkspace.getState().setActive(id)}
            onClose={requestClose}
          />

          {!activeDoc ? (
            <div className="ide-welcome">
              <div className="ide-welcome-icon"><Workflow size={26} /></div>
              <h2>Open a strategy to start editing</h2>
              <p>
                Saved definitions live in the CoreX engine database. Open one from
                the explorer, or create a new strategy from the engine template.
                Tabs are session state and never replace the saved record.
              </p>
              <div className="ide-welcome-actions">
                {order.length > 0 && activeId === null && (
                  <button className="quiet-button" type="button" onClick={() => useStrategyWorkspace.getState().setActive(order[0])}>
                    Reopen {publicStrategyId(order[0])}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className={`ide-split ${inspectorOpen ? "" : "inspector-collapsed"}`}>
                <div className="ide-editor-column">
                  <div className="editor-toolbar">
                    <div className="editor-file">
                      <FileCode2 size={14} />
                      <strong>{publicStrategyId(activeDoc.id)}</strong>
                      <span className={`editor-state ${isDirty(activeDoc) ? "dirty" : "saved"}`}>
                        {isDirty(activeDoc) ? "Unsaved changes" : "Saved to engine"}
                      </span>
                      {activeDoc.staleAt !== null && <span className="status-tag bad">Server changed</span>}
                    </div>
                    <div className="editor-actions">
                      <button className="icon-button inspector-toggle" type="button" title={inspectorOpen ? "Hide parameters and properties" : "Show parameters and properties"} aria-label={inspectorOpen ? "Hide parameters and properties" : "Show parameters and properties"} aria-expanded={inspectorOpen} onClick={() => useStrategyWorkspace.getState().toggleInspector()}>
                        {inspectorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                        <Settings2 size={11} />
                      </button>
                      <details className="editor-preferences">
                        <summary className="icon-button" aria-label="Editor settings" title="Editor settings">
                          <Settings2 size={15} />
                        </summary>
                        <div className="editor-preferences-menu">
                          <label>
                            <span>Font size</span>
                            <select value={editorPreferences.fontSize} onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ fontSize: Number(event.target.value) })}>
                              {[11, 12, 13, 14, 15, 16, 18].map((size) => <option key={size} value={size}>{size}px</option>)}
                            </select>
                          </label>
                          <label className="editor-preference-toggle">
                            <span>Minimap</span>
                            <input type="checkbox" checked={editorPreferences.minimap} onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ minimap: event.target.checked })} />
                          </label>
                          <label>
                            <span>Word wrap</span>
                            <select value={editorPreferences.wordWrap} onChange={(event) => useStrategyWorkspace.getState().setEditorPreferences({ wordWrap: event.target.value as "off" | "on" })}>
                              <option value="off">Off</option>
                              <option value="on">On</option>
                            </select>
                          </label>
                        </div>
                      </details>
                      <button
                        className="icon-button"
                        type="button"
                        onClick={() => setRevertTarget(activeDoc.id)}
                        disabled={!isDirty(activeDoc) || savingId === activeDoc.id}
                        aria-label="Revert changes"
                        title="Revert changes"
                      >
                        <Undo2 size={14} />
                      </button>
                      <button
                        className="icon-button strategy-save-icon"
                        type="button"
                        onClick={() => { void saveDoc(activeDoc); }}
                        disabled={!isDirty(activeDoc) || savingId === activeDoc.id || activeDoc.staleAt !== null}
                        aria-label={savingId === activeDoc.id ? "Saving strategy" : isDirty(activeDoc) ? "Save strategy changes" : "All changes saved"}
                        title={activeDoc.staleAt !== null ? "Resolve the newer server revision first" : savingId === activeDoc.id ? "Saving…" : isDirty(activeDoc) ? "Save changes (Ctrl/Cmd+S)" : "All changes saved"}
                      >
                        {savingId === activeDoc.id ? <Loader2 size={14} className="spin" /> : isDirty(activeDoc) ? <Save size={14} /> : <Check size={14} />}
                      </button>
                    </div>
                  </div>

                  {activeDoc.staleAt !== null && (
                    <div className="stale-banner" role="alert">
                      <AlertTriangle size={16} />
                      <div>
                        <strong>This strategy changed on the server</strong>
                        <p>
                          Saving your buffer would overwrite a newer database revision
                          {activeDoc.staleAt ? ` from ${new Date(activeDoc.staleAt).toLocaleString()}` : ""}.
                          Reload the server source, or overwrite deliberately.
                        </p>
                      </div>
                      <div className="stale-actions">
                        <button className="quiet-button" type="button" onClick={() => { void reloadActive(); }} disabled={reloadingId !== null}>
                          {reloadingId ? "Reloading…" : "Reload server version"}
                        </button>
                        <button
                          className="danger-button"
                          type="button"
                          onClick={() => { void saveDoc(activeDoc, { force: true }); }}
                          disabled={savingId !== null || reloadingId !== null}
                        >
                          Overwrite with my buffer
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="editor-surface">
                    <Suspense fallback={<div className="editor-loading">Loading Monaco editor…</div>}>
                      <CodeEditor
                        documentId={activeDoc.id}
                        ref={editorRef}
                        value={activeDoc.code}
                        diagnostics={activeDoc.diagnostics}
                        viewState={editorStates[activeDoc.id]}
                        preferences={editorPreferences}
                        onViewStateChange={(viewState) => useStrategyWorkspace.getState().setEditorViewState(activeDoc.id, viewState)}
                        onChange={(code) => useStrategyWorkspace.getState().updateCode(activeDoc.id, code)}
                      />
                    </Suspense>
                  </div>

                  <div className="editor-statusbar">
                    <span>{sourceStats ? `${sourceStats.lines} lines · ${sourceStats.characters} chars` : ""}</span>
                    <span>JavaScript · Monaco</span>
                    <span className={diagnosticsCounts.errors ? "bad" : diagnosticsCounts.warnings ? "warn" : "good"}>
                      {diagnosticsCounts.errors
                        ? `${diagnosticsCounts.errors} error${diagnosticsCounts.errors === 1 ? "" : "s"}`
                        : diagnosticsCounts.warnings
                          ? `${diagnosticsCounts.warnings} warning${diagnosticsCounts.warnings === 1 ? "" : "s"}`
                          : activeDoc.validationStatus === "valid" ? "Validated" : "Not validated"}
                    </span>
                    <span>{activeDoc.schemaStatus || "Schema unknown"}</span>
                    <span className="statusbar-spacer" />
                    <span>Server validation on save</span>
                  </div>
                </div>

                {inspectorOpen && <aside className="ide-inspector" aria-label="Strategy inspector">
                  <div className="inspector-tabs" role="tablist" aria-label="Strategy inspector sections">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={inspectorTab === "parameters"}
                      className={inspectorTab === "parameters" ? "active" : ""}
                      onClick={() => useStrategyWorkspace.getState().setInspectorTab("parameters")}
                    >
                      Parameters
                      <span>{Object.keys(activeDoc.schema).length}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={inspectorTab === "properties"}
                      className={inspectorTab === "properties" ? "active" : ""}
                      onClick={() => useStrategyWorkspace.getState().setInspectorTab("properties")}
                    >
                      Properties
                    </button>
                  </div>
                  <div className="inspector-body">
                    {inspectorTab === "parameters" ? (
                      <ParametersPanel
                        key={parametersKey}
                        doc={activeDoc}
                        runtimeCount={strategyRuntimes.length}
                        applying={applyingParams}
                        resetting={resettingParams}
                        onApply={(values) => { void applyParameters(values); }}
                        onReset={() => setResetParamsOpen(true)}
                      />
                    ) : (
                      <PropertiesPanel
                        key={activeDoc.id}
                        doc={activeDoc}
                        runtimeCount={strategyRuntimes.length}
                        savingDescription={savingDescription}
                        onSaveDescription={(description) => { void saveDescription(description); }}
                        onRename={() => {
                          const summary = sortedStrategies.find((item) => item.id === activeDoc.id);
                          if (summary) setPrompt({ kind: "rename", target: summary, name: summary.name, error: "" });
                          else showNotice("warn", "Rename unavailable", "The strategy list has not loaded its current identity yet.");
                        }}
                      />
                    )}
                  </div>
                </aside>}
              </div>

              <div className={`ide-dock ${dockOpen ? "" : "collapsed"}`}>
                <div className="dock-tabs" role="tablist" aria-label="Workspace output">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "diagnostics"}
                    className={dockTab === "diagnostics" ? "active" : ""}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("diagnostics")}
                  >
                    <Terminal size={13} /> Diagnostics
                    {diagnosticsCounts.errors > 0 && <span className="dock-badge bad">{diagnosticsCounts.errors}</span>}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "runtime"}
                    className={dockTab === "runtime" ? "active" : ""}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("runtime")}
                  >
                    <Activity size={13} /> Runtime
                    {strategyRuntimes.length > 0 && <span className="dock-badge good">{strategyRuntimes.length}</span>}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockTab === "activity"}
                    className={dockTab === "activity" ? "active" : ""}
                    onClick={() => useStrategyWorkspace.getState().setDockTab("activity")}
                  >
                    <History size={13} /> Activity
                  </button>
                  <span className="dock-spacer" />
                  <button
                    className="icon-button"
                    type="button"
                    title={dockOpen ? "Collapse output panel" : "Expand output panel"}
                    aria-label={dockOpen ? "Collapse output panel" : "Expand output panel"}
                    onClick={() => useStrategyWorkspace.getState().toggleDock()}
                  >
                    {dockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                  </button>
                </div>

                {dockOpen && (
                  <div className="dock-body">
                    {dockTab === "diagnostics" && (
                      <DiagnosticsPanel
                        doc={activeDoc}
                        onNavigate={(line, column) => editorRef.current?.goTo(line, column)}
                      />
                    )}
                    {dockTab === "runtime" && (
                      <RuntimePanel
                        doc={activeDoc}
                        runtimes={strategyRuntimes}
                        loading={runtimesQuery.isLoading}
                        errorMessage={runtimeError}
                        accounts={accountsQuery.data || []}
                        runtimeIds={runtimeIds}
                        starting={starting}
                        restarting={restarting}
                        stoppingId={stoppingId}
                        onStart={(input) => { void startRuntime(input); }}
                        onStop={(runtime) => { void stopRuntime(runtime); }}
                        onRestart={() => { void restartRuntime(); }}
                      />
                    )}
                    {dockTab === "activity" && (
                      <ActivityPanel doc={activeDoc} runtimeIds={runtimeIds} />
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {prompt && promptCopy && (
        <TextPromptDialog
          title={promptCopy.title}
          description={promptCopy.description}
          label={promptCopy.label}
          value={prompt.name}
          placeholder={promptCopy.placeholder}
          confirmLabel={promptCopy.confirm}
          busy={promptBusy}
          error={prompt.error}
          hint={NAME_HINT}
          onChange={(name) => setPrompt((current) => current ? { ...current, name } as Prompt : current)}
          onSubmit={() => { void submitPrompt(); }}
          onCancel={() => { setPrompt(null); setPromptBusy(false); }}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete strategy"
          message={(
            <>
              Delete <strong>{deleteTarget.name}</strong>? This removes the saved definition
              and its runtime bindings from the engine. Trading history is not deleted.
              {docs[deleteTarget.id] && isDirty(docs[deleteTarget.id])
                ? " Unsaved changes in the open tab will be lost."
                : ""}
              {deleteError && <span className="form-error dialog-error" role="alert">{deleteError}</span>}
            </>
          )}
          confirmLabel="Delete strategy"
          busy={deleteBusy}
          onConfirm={() => { void confirmDelete(); }}
          onCancel={() => { setDeleteTarget(null); setDeleteError(""); }}
        />
      )}

      {closeTargetDoc && (
        <UnsavedChangesDialog
          name={closeTargetDoc.name}
          busy={closeBusy}
          error={closeError}
          onSave={() => { void confirmCloseSave(); }}
          onDiscard={confirmDiscardClose}
          onCancel={() => { setCloseTarget(null); setCloseError(""); }}
        />
      )}

      {revertTarget && docs[revertTarget] && (
        <ConfirmDialog
          title="Revert unsaved changes"
          message={(
            <>
              Discard every change in <strong>{docs[revertTarget].name}</strong> and
              restore the source last saved on the engine?
            </>
          )}
          confirmLabel="Discard edits"
          onConfirm={() => {
            useStrategyWorkspace.getState().updateCode(revertTarget, docs[revertTarget].savedCode);
            setRevertTarget(null);
          }}
          onCancel={() => setRevertTarget(null)}
        />
      )}

      {resetParamsOpen && activeDoc && (
        <ConfirmDialog
          title="Restore parameter defaults"
          message={(
            <>
              Reset the parameters of <strong>{activeDoc.name}</strong> to the
              defaults published by its schema? The engine persists the defaults
              immediately and hot-swaps running instances.
            </>
          )}
          confirmLabel="Restore defaults"
          busy={resettingParams}
          onConfirm={() => { void confirmResetParameters(); }}
          onCancel={() => setResetParamsOpen(false)}
        />
      )}
    </section>
  );
}
````

## File: src/features/strategies/state/workspace.ts
````typescript
import { create } from "zustand";
import type { ParamSpecMap, StrategyDiagnostic } from "../../../core/contracts/strategies";

export type InspectorTab = "parameters" | "properties";
export type DockTab = "diagnostics" | "runtime" | "activity";
export type DiagnosticsSource = "unsaved" | "saved";
export type ValidationStatus = "unknown" | "valid" | "invalid";

export interface EditorViewState {
  lineNumber: number;
  column: number;
  scrollTop: number;
  scrollLeft: number;
}

export interface EditorPreferences {
  fontSize: number;
  minimap: boolean;
  wordWrap: "off" | "on";
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  fontSize: 13,
  minimap: true,
  wordWrap: "off",
};

export interface OpenStrategyDoc {
  id: string;
  name: string;
  code: string;
  savedCode: string;
  description: string;
  schema: ParamSpecMap;
  params: Record<string, unknown>;
  symbols: string[];
  schemaStatus: string;
  createdAt: number | null;
  /** Server revision of `savedCode`; sent back on save for stale-write checks. */
  updatedAt: number | null;
  diagnostics: StrategyDiagnostic[];
  diagnosticsSource: DiagnosticsSource;
  diagnosticsAt: number | null;
  validationStatus: ValidationStatus;
  /** Set when the server rejected a save because the row moved on. */
  staleAt: number | null;
}

export function isDirty(doc: OpenStrategyDoc | null | undefined) {
  return Boolean(doc && doc.code !== doc.savedCode);
}

interface WorkspaceState {
  docs: Record<string, OpenStrategyDoc>;
  order: string[];
  activeId: string | null;
  inspectorTab: InspectorTab;
  dockTab: DockTab;
  dockOpen: boolean;
  explorerOpen: boolean;
  inspectorOpen: boolean;
  editorStates: Record<string, EditorViewState>;
  editorPreferences: EditorPreferences;
  setEditorPreferences: (patch: Partial<EditorPreferences>) => void;
  setEditorViewState: (id: string, viewState: EditorViewState) => void;
  openDoc: (doc: OpenStrategyDoc) => void;
  setActive: (id: string | null) => void;
  closeDoc: (id: string) => void;
  updateCode: (id: string, code: string) => void;
  setSaved: (id: string, patch: {
    code: string;
    updatedAt: number | null;
    schema?: ParamSpecMap;
    params?: Record<string, unknown>;
    description?: string;
    symbols?: string[];
  }) => void;
  setDiagnostics: (
    id: string,
    diagnostics: StrategyDiagnostic[],
    source: DiagnosticsSource,
    status: ValidationStatus,
    schema?: ParamSpecMap,
    symbols?: string[],
  ) => void;
  setStale: (id: string, staleAt: number | null) => void;
  updateParams: (id: string, params: Record<string, unknown>) => void;
  updateDescription: (id: string, description: string) => void;
  /** Description saves bump the row's updated_at on the server. */
  applyMetadata: (id: string, description: string, updatedAt: number | null) => void;
  setSchema: (id: string, schema: ParamSpecMap, schemaStatus?: string) => void;
  renameDoc: (oldId: string, newId: string, updatedAt?: number | null) => void;
  reloadedDoc: (id: string, patch: {
    code: string;
    description: string;
    schema: ParamSpecMap;
    schemaStatus?: string;
    params: Record<string, unknown>;
    symbols?: string[];
    updatedAt: number | null;
  }) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setDockTab: (tab: DockTab) => void;
  restoreUiState: (state: {
    inspectorTab: InspectorTab;
    dockTab: DockTab;
    dockOpen: boolean;
    explorerOpen: boolean;
    inspectorOpen: boolean;
    editorStates: Record<string, EditorViewState>;
    editorPreferences: EditorPreferences;
  }) => void;
  toggleDock: () => void;
  toggleExplorer: () => void;
  toggleInspector: () => void;
  clearWorkspace: () => void;
}

const PATCH = (id: string, patch: Partial<OpenStrategyDoc>) =>
  (state: WorkspaceState): Partial<WorkspaceState> => {
    const doc = state.docs[id];
    if (!doc) return {};
    return { docs: { ...state.docs, [id]: { ...doc, ...patch } } };
  };

export const useStrategyWorkspace = create<WorkspaceState>((set) => ({
  docs: {},
  order: [],
  activeId: null,
  inspectorTab: "parameters",
  dockTab: "diagnostics",
  dockOpen: true,
  explorerOpen: true,
  inspectorOpen: true,
  editorStates: {},
  editorPreferences: DEFAULT_EDITOR_PREFERENCES,

  setEditorPreferences: (patch) => set((state) => ({
    editorPreferences: { ...state.editorPreferences, ...patch },
  })),

  setEditorViewState: (id, viewState) => set((state) => {
    const current = state.editorStates[id];
    if (current && current.lineNumber === viewState.lineNumber
      && current.column === viewState.column
      && current.scrollTop === viewState.scrollTop
      && current.scrollLeft === viewState.scrollLeft) return {};
    return { editorStates: { ...state.editorStates, [id]: viewState } };
  }),

  openDoc: (doc) => set((state) => {
    if (state.docs[doc.id]) {
      // Re-opening an already-open document must never clobber unsaved edits.
      return { activeId: doc.id };
    }
    return {
      docs: { ...state.docs, [doc.id]: doc },
      order: [...state.order, doc.id],
      activeId: doc.id,
    };
  }),

  setActive: (id) => set({ activeId: id }),

  closeDoc: (id) => set((state) => {
    const order = state.order.filter((item) => item !== id);
    const docs = { ...state.docs };
    delete docs[id];
    const editorStates = { ...state.editorStates };
    delete editorStates[id];
    let activeId = state.activeId;
    if (activeId === id) {
      const index = state.order.indexOf(id);
      activeId = order[index] || order[index - 1] || null;
    }
    return { docs, order, activeId, editorStates };
  }),

  updateCode: (id, code) => set((state) => {
    const doc = state.docs[id];
    if (!doc || doc.code === code) return {};
    return {
      docs: { ...state.docs, [id]: { ...doc, code } },
    };
  }),

  setSaved: (id, patch) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          code: patch.code,
          savedCode: patch.code,
          updatedAt: patch.updatedAt,
          schema: patch.schema ?? doc.schema,
          params: patch.params ?? doc.params,
          description: patch.description ?? doc.description,
          symbols: patch.symbols ?? doc.symbols,
          diagnostics: [],
          diagnosticsSource: "saved",
          diagnosticsAt: Date.now(),
          validationStatus: "valid",
          staleAt: null,
        },
      },
    };
  }),

  setDiagnostics: (id, diagnostics, source, status, schema, symbols) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          diagnostics,
          diagnosticsSource: source,
          diagnosticsAt: Date.now(),
          validationStatus: status,
          // An explicitly supplied schema always wins, including an empty one:
          // "the compiler returned no parameters" must not leave an old schema
          // from a previous revision on screen. A validation verdict describes
          // the buffer, not the row revision, so it never clears staleAt.
          schema: schema !== undefined ? schema : doc.schema,
          symbols: symbols ?? doc.symbols,
        },
      },
    };
  }),

  setStale: (id, staleAt) => set(PATCH(id, { staleAt })),

  updateParams: (id, params) => set(PATCH(id, { params })),

  updateDescription: (id, description) => set(PATCH(id, { description })),

  applyMetadata: (id, description, updatedAt) => set(PATCH(id, { description, updatedAt })),

  setSchema: (id, schema, schemaStatus) => set(PATCH(id, {
    schema,
    ...(schemaStatus ? { schemaStatus } : {}),
  })),

  renameDoc: (oldId, newId, updatedAt) => set((state) => {
    const doc = state.docs[oldId];
    if (!doc) return {};
    const renamed: OpenStrategyDoc = {
      ...doc,
      id: newId,
      name: newId,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
    const docs = { ...state.docs };
    delete docs[oldId];
    docs[newId] = renamed;
    const editorStates = { ...state.editorStates };
    if (editorStates[oldId]) {
      editorStates[newId] = editorStates[oldId];
      delete editorStates[oldId];
    }
    return {
      docs,
      editorStates,
      order: state.order.map((item) => (item === oldId ? newId : item)),
      activeId: state.activeId === oldId ? newId : state.activeId,
    };
  }),

  reloadedDoc: (id, patch) => set((state) => {
    const doc = state.docs[id];
    if (!doc) return {};
    return {
      docs: {
        ...state.docs,
        [id]: {
          ...doc,
          code: patch.code,
          savedCode: patch.code,
          description: patch.description,
          schema: patch.schema,
          ...(patch.schemaStatus ? { schemaStatus: patch.schemaStatus } : {}),
          params: patch.params,
          symbols: patch.symbols ?? doc.symbols,
          updatedAt: patch.updatedAt,
          diagnostics: [],
          diagnosticsSource: "saved",
          diagnosticsAt: null,
          validationStatus: "unknown",
          staleAt: null,
        },
      },
    };
  }),

  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setDockTab: (dockTab) => set({ dockTab, dockOpen: true }),
  restoreUiState: (ui) => set(ui),
  toggleDock: () => set((state) => ({ dockOpen: !state.dockOpen })),
  toggleExplorer: () => set((state) => ({ explorerOpen: !state.explorerOpen })),
  toggleInspector: () => set((state) => ({ inspectorOpen: !state.inspectorOpen })),

  clearWorkspace: () => set({
    docs: {},
    order: [],
    activeId: null,
    inspectorTab: "parameters",
    dockTab: "diagnostics",
    dockOpen: true,
    explorerOpen: true,
    inspectorOpen: true,
    editorStates: {},
    editorPreferences: DEFAULT_EDITOR_PREFERENCES,
  }),
}));
````

## File: src/features/strategies/state/workspacePersistence.ts
````typescript
import { z } from "zod";

const EditorViewStateSchema = z.object({
  lineNumber: z.number().int().min(1).max(10_000_000),
  column: z.number().int().min(1).max(100_000),
  scrollTop: z.number().finite().min(0).max(100_000_000),
  scrollLeft: z.number().finite().min(0).max(100_000_000),
}).strict();

const WorkspaceSnapshotSchema = z.object({
  version: z.literal(1),
  openStrategyIds: z.array(z.string().min(1).max(128)).max(100),
  activeStrategyId: z.string().min(1).max(128).nullable(),
  inspectorTab: z.enum(["parameters", "properties"]),
  dockTab: z.enum(["diagnostics", "runtime", "activity"]),
  dockOpen: z.boolean(),
  explorerOpen: z.boolean(),
  inspectorOpen: z.boolean(),
  editorStates: z.record(z.string().min(1).max(128), EditorViewStateSchema).optional(),
  editorPreferences: z.object({
    fontSize: z.number().int().min(10).max(24),
    minimap: z.boolean(),
    wordWrap: z.enum(["off", "on"]),
  }).strict().optional(),
}).strict();

export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

export interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function workspaceStorageKey(userId: string) {
  return `corex:strategies-workspace:v1:${encodeURIComponent(userId)}`;
}

export function readWorkspaceSnapshot(
  userId: string,
  storage: WorkspaceStorage | undefined = typeof window === "undefined" ? undefined : window.localStorage,
): WorkspaceSnapshot | null {
  if (!userId || !storage) return null;
  try {
    const raw = storage.getItem(workspaceStorageKey(userId));
    if (!raw) return null;
    const parsed = WorkspaceSnapshotSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeWorkspaceSnapshot(
  userId: string,
  snapshot: WorkspaceSnapshot,
  storage: WorkspaceStorage | undefined = typeof window === "undefined" ? undefined : window.localStorage,
) {
  if (!userId || !storage) return false;
  const parsed = WorkspaceSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return false;
  try {
    storage.setItem(workspaceStorageKey(userId), JSON.stringify(parsed.data));
    return true;
  } catch {
    return false;
  }
}
````

## File: src/features/strategies/runtime-start.css
````css
.runtime-start-backdrop { z-index: 150; }
.runtime-start-dialog { width: min(720px, calc(100vw - 32px)); max-height: min(90vh, 820px); overflow: auto; padding: 20px; border: 1px solid var(--line); border-radius: 12px; background: #111a25; box-shadow: 0 24px 70px rgba(0,0,0,.55); color: var(--text); }
.runtime-start-dialog-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 18px; }
.runtime-start-dialog-heading h2 { margin: 3px 0 5px; font-size: 18px; }
.runtime-start-dialog-heading .muted { margin: 0; max-width: 540px; font-size: 11px; line-height: 1.5; }
.runtime-start-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
.runtime-start-grid .account-field { min-width: 0; }
.runtime-start-grid .account-field small { color: var(--muted); font-size: 9px; }
.runtime-override-section { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--line); }
.runtime-override-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.runtime-override-heading strong { font-size: 11px; }
.runtime-override-heading span { color: var(--muted); font-size: 9px; }
.runtime-parameter-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; }
.runtime-parameter-field { display: grid; gap: 6px; min-width: 0; color: var(--muted); font-size: 10px; }
.runtime-parameter-field > span { display: flex; justify-content: space-between; gap: 8px; color: #c6d3e1; }
.runtime-parameter-field code { color: #8297ad; font-size: 9px; }
.runtime-parameter-field input:not([type=checkbox]), .runtime-parameter-field select, .runtime-parameter-field textarea { width: 100%; min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 6px; background: #0b121b; color: var(--text); font: inherit; }
.runtime-parameter-field textarea { resize: vertical; font-family: ui-monospace,Consolas,monospace; }
.runtime-parameter-field input[type=checkbox] { justify-self: start; accent-color: var(--accent); }
.runtime-parameter-field small { color: var(--muted); font-size: 9px; line-height: 1.4; }
.runtime-parameter-wrap .param-error { margin: 4px 0 0; }
.runtime-risk-note { display: flex; align-items: flex-start; gap: 8px; margin-top: 14px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 7px; color: var(--muted); font-size: 9.5px; line-height: 1.5; }
.runtime-risk-note svg { flex: none; color: var(--accent); }
.runtime-start-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; padding-top: 13px; border-top: 1px solid var(--line); }
@media(max-width:620px) { .runtime-start-grid,.runtime-parameter-grid { grid-template-columns: 1fr; } .runtime-start-dialog { padding: 14px; } }
````

## File: src/features/strategies/strategies-workspace.css
````css
.ide-split.inspector-collapsed{grid-template-columns:minmax(0,1fr)}
.inspector-toggle{width:34px;display:flex;align-items:center;justify-content:center;gap:0;padding:0 5px;border-color:var(--line);background:#101823;color:#9db4cc}
.inspector-toggle svg+svg{margin-left:-4px;margin-top:13px;background:#101823}
.ide-header-actions{display:none}
.strategy-tabs-empty{padding-left:10px}
@media(max-width:1180px) and (hover:none) and (pointer:coarse){.ide-split.inspector-collapsed{display:flex}.ide-split.inspector-collapsed .ide-editor-column{width:100%}}
````

## File: src/main.tsx
````typescript
import React, { useEffect, useMemo } from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./app/App";
import { useSession } from "./core/auth/session";
import "./styles.css";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

function IdentityScopedProviders() {
  const userId = useSession((state) => state.user?.id ?? null);
  const authenticated = useSession((state) => state.authenticated);
  const identityKey = authenticated && userId ? userId : "anonymous";
  const queryClient = useMemo(createQueryClient, [identityKey]);

  useEffect(() => () => {
    // Late responses from a previous identity can only write to its detached cache.
    queryClient.clear();
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IdentityScopedProviders />
  </React.StrictMode>,
);
````

## File: src/styles.css
````css
:root{font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#e7edf5;font-variant-numeric:tabular-nums;background:#0d1219;font-synthesis:none;text-rendering:optimizeLegibility;font-optical-sizing:auto;font-size:14px;font-weight:400;--bg:#0d1219;--panel:#131b25;--panel-2:#182230;--line:#253243;--muted:#8291a5;--text:#e7edf5;--accent:#68a6ff;--accent-soft:rgba(104,166,255,.12);--good:#43c69a;--warn:#e7b45d;--bad:#ee7777}*{box-sizing:border-box}body{margin:0;min-width:320px;min-height:100vh;background:var(--bg)}button,input,select{font:inherit}button{cursor:pointer}.console-shell{display:flex;min-height:100vh}.sidebar{width:236px;flex:0 0 236px;background:#101720;border-right:1px solid var(--line);display:flex;flex-direction:column;padding:22px 14px 14px}.sidebar-collapsed .sidebar{width:76px;flex-basis:76px}.sidebar-brand{display:flex;align-items:center;gap:12px;padding:0 10px 30px}.sidebar-brand strong{display:block;font-size:13px;letter-spacing:.18em}.sidebar-brand span{display:block;margin-top:3px;color:var(--muted);font-size:9px;letter-spacing:.13em}.brand-mark{width:42px;height:42px;border-radius:12px;background:linear-gradient(145deg,#74b1ff,#3978d4);display:grid;place-items:center;color:#07111f;font-weight:900;letter-spacing:-.08em;font-size:16px;box-shadow:0 7px 22px rgba(60,128,220,.2)}.brand-mark.small{width:34px;height:34px;border-radius:10px;font-size:13px}.brand-mark img{display:block;width:100%;height:100%;object-fit:contain;padding:4px}.nav-caption{padding:0 11px 10px;color:#64748a;font-size:9px;font-weight:700;letter-spacing:.16em}.sidebar nav{display:grid;gap:5px}.nav-item{height:42px;display:flex;align-items:center;gap:12px;padding:0 12px;border-radius:8px;color:#93a2b5;text-decoration:none;font-size:12px;font-weight:550}.nav-item:hover{background:#192433;color:#e7edf5}.nav-item.active{background:var(--accent-soft);color:#8dbbff;box-shadow:inset 2px 0 #68a6ff}.sidebar-bottom{margin-top:auto;display:grid;gap:14px}.sidebar-note{display:flex;gap:9px;align-items:center;margin:0 5px;padding:12px;border:1px solid var(--line);border-radius:8px;color:#83a8d5;font-size:10px;line-height:1.5}.collapse-button{border:0;background:transparent;color:var(--muted);height:36px;display:flex;align-items:center;gap:11px;padding:0 11px;font-size:11px}.main-column{min-width:0;flex:1;display:flex;flex-direction:column}.topbar{height:66px;flex:0 0 66px;border-bottom:1px solid var(--line);background:rgba(19,27,37,.92);display:flex;align-items:center;justify-content:space-between;padding:0 28px;gap:16px}.breadcrumb{display:flex;align-items:center;gap:11px;color:var(--muted);font-size:12px}.breadcrumb .slash{color:#46566a}.breadcrumb strong{color:var(--text);font-weight:600}.topbar-actions{display:flex;align-items:center;gap:13px}.account-select{position:relative;display:flex;align-items:center;gap:9px;border:1px solid var(--line);border-radius:7px;padding:7px 9px;color:var(--muted);font-size:9px;letter-spacing:.08em}.account-select select{appearance:none;border:0;outline:0;background:transparent;color:var(--text);font-size:11px;max-width:160px;padding-right:15px}.account-select option{background:var(--panel);color:var(--text)}.mode-pill{border:1px solid var(--line);border-radius:6px;padding:6px 8px;font-size:9px;font-weight:800;letter-spacing:.1em}.mode-pill.paper{color:#8dbbff;border-color:rgba(104,166,255,.35);background:rgba(104,166,255,.08)}.mode-pill.live{color:#f0bf70;border-color:rgba(231,180,93,.4);background:rgba(231,180,93,.09)}.mode-pill.none{color:var(--muted)}.topbar-hint{font-size:10px;color:var(--muted);white-space:nowrap}.topbar-hint.warning{color:var(--warn)}.live-update-hint{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:10px;white-space:nowrap}.live-update-hint .status-dot{width:6px;height:6px}.connection-pill{display:flex;align-items:center;gap:7px;border:1px solid var(--line);border-radius:99px;padding:7px 10px;font-size:10px;color:var(--muted);white-space:nowrap}.connection-pill>span,.status-dot{width:7px;height:7px;border-radius:50%;background:#65758a}.connection-pill.connected{color:var(--good);border-color:rgba(67,198,154,.28)}.connection-pill.connected>span{background:var(--good)}.connection-pill.connecting>span,.connection-pill.reconnecting>span{background:var(--warn)}.connection-pill.offline>span{background:#65758a}.icon-button{width:32px;height:32px;border:1px solid transparent;background:transparent;border-radius:7px;color:#91a1b5;display:grid;place-items:center}.icon-button:hover:not(:disabled){border-color:var(--line);background:var(--panel-2);color:var(--text)}.icon-button:disabled{opacity:.4;cursor:not-allowed}.user-chip{display:flex;align-items:center;gap:9px;border-left:1px solid var(--line);padding-left:14px}.avatar{width:30px;height:30px;border-radius:50%;background:#253b55;color:#a9ceff;display:grid;place-items:center;font-weight:700;font-size:11px}.user-meta strong,.user-meta span{display:block}.user-meta strong{font-size:10px;font-weight:600}.user-meta span{margin-top:3px;color:var(--muted);font-size:9px;text-transform:capitalize}.content{flex:1;min-height:0;overflow:auto}.persistent-page-stack{height:100%;min-height:0}.persistent-page{height:100%;min-height:0}.persistent-page[hidden]{display:none}.page{max-width:1440px;margin:0 auto;padding:34px 36px 42px}.page-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:27px}.eyebrow{color:#7daee9;font-size:9px;letter-spacing:.17em;font-weight:750;margin:0 0 9px}.page h1,.auth-card h1{font-size:25px;letter-spacing:-.035em;margin:0;font-weight:650}.muted{color:var(--muted);font-size:12px;line-height:1.6;margin:8px 0 0}.notice-card{display:flex;gap:13px;padding:17px 18px;border:1px solid rgba(231,180,93,.25);background:rgba(231,180,93,.055);border-radius:9px;color:var(--warn);margin-bottom:20px}.notice-card strong{font-size:12px;color:#e9c27f}.notice-card p{font-size:11px;line-height:1.6;color:#a99a7d;margin:5px 0 0}.overview-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-bottom:18px}.metric-panel,.empty-panel{border:1px solid var(--line);background:var(--panel);border-radius:9px}.metric-panel{padding:17px 18px}.metric-panel span,.metric-panel small{display:block;color:var(--muted);font-size:10px}.metric-panel strong{display:block;font-size:24px;font-weight:550;margin:10px 0 6px;color:#dce6f2}.metric-panel small{font-size:9px}.empty-panel{min-height:210px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px}.empty-icon{width:42px;height:42px;display:grid;place-items:center;border:1px solid var(--line);background:#182332;border-radius:12px;color:#8ebaff;margin-bottom:14px}.empty-panel h2{font-size:13px;margin:0;font-weight:600}.empty-panel p{max-width:420px;color:var(--muted);font-size:11px;line-height:1.7;margin:8px 0 0}.loading-panel{min-height:210px;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:24px;display:grid;align-content:start;gap:14px}.loading-line{height:10px;border-radius:6px;background:#223043}.loading-line.short{width:90px;margin-bottom:13px}.loading-line.medium{width:35%}.loading-line.long{width:65%;max-width:520px}.statusbar{height:30px;flex:0 0 30px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;padding:0 18px;color:#68798e;font-size:9px;background:#101720}.statusbar>span:first-child{display:flex;align-items:center;gap:7px}.status-dot{background:var(--good);width:6px;height:6px}.auth-screen{min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0%,rgba(55,103,161,.17),transparent 55%),var(--bg)}.auth-card{width:min(100%,390px);padding:32px;border:1px solid var(--line);background:rgba(19,27,37,.96);border-radius:13px;box-shadow:0 25px 80px rgba(0,0,0,.25)}.auth-card .brand-mark{margin-bottom:22px}.auth-card h1{font-size:22px}.auth-card label{display:grid;gap:7px;margin-top:18px;color:#aab7c7;font-size:10px;font-weight:600}.auth-card input{width:100%;height:40px;border:1px solid #2b394a;border-radius:7px;background:#0e151e;color:var(--text);padding:0 11px;outline:0}.auth-card input:focus{border-color:#659fe9;box-shadow:0 0 0 3px rgba(104,166,255,.1)}.primary-button{height:40px;border:0;border-radius:7px;background:#5c9bea;color:#071321;font-weight:700;font-size:11px;margin-top:22px}.primary-button:disabled{opacity:.6;cursor:wait}.secondary-button{margin-top:16px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2);color:var(--text);padding:8px 12px;font-size:11px}.full-width{width:100%}.form-error{color:#ff9393;font-size:11px;margin:14px 0 -8px}.auth-footnote{color:#75869b;font-size:9px;line-height:1.6;margin:18px 0 0;text-align:center}@media(max-width:900px) and (hover:none) and (pointer:coarse){.sidebar{width:76px;flex-basis:76px;padding-inline:10px}.sidebar-brand{padding-inline:10px}.sidebar-brand>div:last-child,.nav-caption,.nav-item span,.sidebar-note,.collapse-button:not(:has(svg)){display:none}.nav-item{justify-content:center;padding:0}.collapse-button{justify-content:center;padding:0}.topbar{padding-inline:16px}.user-meta{display:none}.page{padding:26px 20px}}@media(max-width:640px) and (hover:none) and (pointer:coarse){.sidebar{width:58px;flex-basis:58px;padding:14px 7px}.sidebar-brand{padding:0 5px 24px}.brand-mark.small{width:32px;height:32px}.topbar{height:auto;min-height:60px;flex-wrap:wrap;padding:10px 12px}.topbar-actions{gap:7px}.account-select>span,.account-select svg{display:none}.account-select select{max-width:110px}.connection-pill{font-size:0;padding:8px}.connection-pill>span{width:8px;height:8px}.overview-grid{grid-template-columns:1fr}.page{padding:22px 14px}.page h1{font-size:22px}.statusbar{padding:0 10px}.statusbar>span:last-child{display:none}.user-chip{padding-left:7px}}.metric-value.good{color:var(--good)}.metric-value.warn{color:var(--warn)}.metric-value.bad{color:var(--bad)}.section-heading{display:flex;justify-content:space-between;align-items:end;gap:16px;margin:30px 0 14px}.section-heading h2{font-size:14px;margin:0;font-weight:650}.detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.detail-panel{border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:17px 18px}.detail-title{display:flex;align-items:center;gap:9px;color:#9fc4f2;font-size:12px}.detail-panel dl{display:grid;gap:0;margin:13px 0 0}.detail-panel dl>div{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-top:1px solid rgba(37,50,67,.65)}.detail-panel dt{color:var(--muted);font-size:10px}.detail-panel dd{margin:0;color:var(--text);font-size:10px;text-align:right;overflow-wrap:anywhere}.detail-warning{color:var(--warn);font-size:10px;line-height:1.5;margin:12px 0 0}.overview-footnote{display:flex;align-items:center;gap:9px;color:var(--muted);font-size:10px;margin-top:18px}.overview-footnote svg:last-child{margin-left:auto}.error-notice{border-color:rgba(238,119,119,.3);background:rgba(238,119,119,.06);color:var(--bad)}.error-notice strong{color:#f09b9b}.error-notice p{color:#bd9292}.refresh-button{display:flex;align-items:center;gap:8px;margin:0}.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.compact-empty{margin-top:16px;min-height:160px}.create-strategy-form{display:grid;gap:14px;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:18px;margin-bottom:22px}.create-strategy-form>div:first-child strong{font-size:12px}.create-strategy-form .muted{margin-top:4px}.create-strategy-controls{display:flex;gap:9px}.create-strategy-controls input{flex:1;min-width:0;height:39px;border:1px solid #2b394a;border-radius:7px;background:#0e151e;color:var(--text);padding:0 11px;outline:0}.create-strategy-controls input:focus{border-color:#659fe9;box-shadow:0 0 0 3px rgba(104,166,255,.1)}.create-strategy-controls .primary-button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;padding:0 14px}.create-strategy-form .form-error{margin:0}.strategy-list{display:grid;gap:9px}.strategy-row{display:grid;grid-template-columns:minmax(180px,1.2fr) minmax(240px,1fr) auto;align-items:center;gap:14px;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:13px 15px}.strategy-main{display:flex;align-items:center;gap:11px;min-width:0}.strategy-icon{width:34px;height:34px;display:grid;place-items:center;flex:none;border:1px solid var(--line);border-radius:8px;color:#8ebaff;background:#182332}.strategy-identity{min-width:0}.strategy-identity strong,.strategy-identity span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.strategy-identity strong{font-size:11px}.strategy-identity span{font-size:9px;color:var(--muted);margin-top:4px}.strategy-meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.strategy-meta small{color:var(--muted);font-size:9px}.status-tag{border:1px solid var(--line);border-radius:5px;padding:4px 6px;color:var(--muted);font-size:8px;font-weight:750;letter-spacing:.04em}.status-tag.good{color:var(--good);border-color:rgba(67,198,154,.25)}.status-tag.bad{color:var(--bad);border-color:rgba(238,119,119,.25)}.strategy-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px}.danger-icon{color:#d88787}.confirm-label{color:var(--warn);font-size:9px}.danger-button{border:1px solid rgba(238,119,119,.35);background:rgba(238,119,119,.1);color:#f09b9b;border-radius:6px;padding:7px 9px;font-size:9px}.quiet-button{border:1px solid var(--line);background:transparent;color:var(--muted);border-radius:6px;padding:7px 9px;font-size:9px}.strategy-list-heading{margin-top:28px}@media(max-width:900px){.strategy-row{grid-template-columns:1fr auto}.strategy-meta{grid-column:1/-1;grid-row:2}.strategy-actions{grid-column:2;grid-row:1}}@media(max-width:640px){.create-strategy-controls{flex-direction:column}.create-strategy-controls .primary-button{width:100%}.strategy-row{grid-template-columns:1fr}.strategy-meta,.strategy-actions{grid-column:1;grid-row:auto;justify-content:flex-start}}@media(max-width:640px){.detail-grid{grid-template-columns:1fr}.section-heading{align-items:start;flex-direction:column}.overview-footnote{align-items:flex-start;line-height:1.5}.refresh-button{padding-inline:9px}}.activity-anchor{position:relative}.activity-trigger{position:relative}.activity-count{position:absolute;right:-3px;top:-3px;min-width:15px;height:15px;padding:0 3px;border-radius:99px;background:#e7b45d;color:#15110a;font-size:8px;font-weight:800;display:grid;place-items:center}.activity-panel{position:absolute;z-index:30;right:0;top:42px;width:min(360px,calc(100vw - 28px));max-height:min(480px,70vh);overflow:auto;border:1px solid var(--line);border-radius:10px;background:#131b25;box-shadow:0 18px 55px rgba(0,0,0,.42);padding:13px}.activity-panel-heading{display:flex;align-items:center;justify-content:space-between;padding:2px 2px 10px;border-bottom:1px solid var(--line)}.activity-panel-heading strong{font-size:12px}.activity-list{list-style:none;padding:0;margin:0;display:grid}.activity-list li{padding:11px 3px;border-bottom:1px solid rgba(37,50,67,.7)}.activity-list li:last-child{border-bottom:0}.activity-list li>div{display:flex;justify-content:space-between;align-items:center;gap:12px}.activity-list strong{font-size:10px;color:var(--text)}.activity-list time{font-size:9px;color:var(--muted);white-space:nowrap}.activity-list p,.activity-empty{margin:5px 0 0;color:var(--muted);font-size:10px;line-height:1.5;overflow-wrap:anywhere}.activity-empty{padding:20px 4px;text-align:center}.activity-panel .quiet-button{padding:5px 8px}.account-summary-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px;margin-bottom:24px}.account-create-form{display:grid;grid-template-columns:minmax(150px,.8fr) minmax(180px,1.2fr) auto;align-items:end;gap:12px;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:16px}.account-field{display:grid;gap:7px;color:#aab7c7;font-size:10px;font-weight:600}.account-field b{color:var(--warn)}.account-field input,.account-field select{width:100%;height:39px;border:1px solid #2b394a;border-radius:7px;background:#0e151e;color:var(--text);padding:0 10px;outline:0}.account-field input:focus,.account-field select:focus{border-color:#659fe9;box-shadow:0 0 0 3px rgba(104,166,255,.1)}.account-field option{background:var(--panel)}.account-create-form>.primary-button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;padding:0 14px;white-space:nowrap}.account-create-form .form-error{grid-column:1/-1;margin:0}.accounts-grid,.connections-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.account-card,.connection-card{min-width:0;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:13px}.account-card.selected{border-color:rgba(104,166,255,.55);box-shadow:inset 0 0 0 1px rgba(104,166,255,.13)}.account-card.archived{opacity:.65}.account-card-select{width:100%;display:flex;align-items:center;gap:10px;border:0;background:transparent;color:var(--text);text-align:left;padding:2px 0;min-width:0}.account-card-select:disabled{cursor:default}.account-type-icon,.connection-provider-icon{width:36px;height:36px;display:grid;place-items:center;flex:none;border:1px solid var(--line);border-radius:8px;background:#182332;color:#8ebaff}.account-type-icon.live{color:var(--warn);background:rgba(231,180,93,.07)}.account-card-info,.connection-card-info{min-width:0;flex:1}.account-card-info strong,.account-card-info small,.connection-card-info strong,.connection-card-info span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.account-card-info strong,.connection-card-info strong{font-size:11px}.account-card-info small,.connection-card-info span{margin-top:4px;color:var(--muted);font-size:9px}.account-card-footer{display:flex;justify-content:space-between;align-items:center;gap:8px;border-top:1px solid rgba(37,50,67,.65);margin-top:12px;padding-top:9px}.default-indicator{display:flex;align-items:center;gap:5px;color:#e7bd72;font-size:9px}.account-card-actions,.connection-card-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px}.account-card-actions .quiet-button,.connection-card-actions .quiet-button{display:flex;align-items:center;gap:5px}.account-connections-heading{margin-top:34px}.connection-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:17px;margin-top:14px}.connection-form-heading{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:1px solid var(--line)}.connection-form-heading strong{font-size:12px}.connection-form-heading .muted{margin-top:4px;font-size:10px}.connection-form-icon{width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:8px;color:#8ebaff}.connection-form .account-field small{color:var(--muted);font-size:9px;font-weight:400}.connection-form .primary-button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;padding:0 14px;align-self:end}.account-field input[type=checkbox]{width:16px;height:16px;accent-color:#68a6ff}.connection-form-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;align-self:end}.connection-form-actions .primary-button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;padding:0 14px}.connection-form .form-error{grid-column:1/-1;margin:0}.connection-card-main{display:flex;align-items:center;gap:10px;min-width:0}.connection-card-details{display:flex;flex-wrap:wrap;gap:7px;margin:12px 0;color:var(--muted);font-size:9px}.connection-card-details span{display:flex;align-items:center;gap:4px;padding:5px 7px;background:#101923;border:1px solid rgba(37,50,67,.8);border-radius:5px;overflow-wrap:anywhere}.connection-card-actions{border-top:1px solid rgba(37,50,67,.65);padding-top:9px}.account-info-note{display:flex;align-items:flex-start;gap:9px;padding:11px 13px;border:1px solid rgba(231,180,93,.25);background:rgba(231,180,93,.055);border-radius:8px;color:#c7a96e;font-size:10px;line-height:1.6}.account-info-note svg{flex:none;margin-top:1px}.archived-account-list{margin-top:25px;border:1px solid var(--line);border-radius:8px;background:var(--panel);padding:12px 14px;color:var(--muted);font-size:10px}.archived-account-list summary{display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none}.archived-account-list summary::-webkit-details-marker{display:none}.archived-account-list>div{display:flex;justify-content:space-between;gap:12px;padding:10px 0 0;margin-top:10px;border-top:1px solid var(--line);overflow-wrap:anywhere}.archived-account-list>div span:last-child{white-space:nowrap}@media(max-width:900px){.account-create-form{grid-template-columns:1fr 1fr}.account-create-form>.primary-button{grid-column:1/-1}.accounts-grid,.connections-grid{grid-template-columns:1fr}}@media(max-width:640px){.account-summary-grid{grid-template-columns:1fr}.account-create-form,.connection-form{grid-template-columns:1fr}.account-create-form>.primary-button{grid-column:auto}.connection-form-heading{grid-column:auto}.connection-form .form-error{grid-column:auto}.connection-form .primary-button{width:100%}.account-card-footer{align-items:flex-start}.account-card-actions{flex-wrap:wrap}}.settings-form{display:grid;gap:14px}.settings-panel{border:1px solid var(--line);background:var(--panel);border-radius:9px;padding:18px}.settings-panel-heading{display:flex;align-items:center;gap:11px;padding-bottom:15px;border-bottom:1px solid var(--line);margin-bottom:16px}.settings-icon{width:35px;height:35px;display:grid;place-items:center;border:1px solid var(--line);border-radius:8px;background:#182332;color:#8ebaff;flex:none}.settings-panel-heading h2{font-size:13px;margin:0;font-weight:650}.settings-panel-heading p{font-size:10px;color:var(--muted);margin:5px 0 0}.settings-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.settings-fields .account-field small{color:var(--muted);font-size:9px;font-weight:400}.settings-json{width:100%;resize:vertical;min-height:120px;border:1px solid #2b394a;border-radius:7px;background:#0e151e;color:#dce6f2;padding:11px;font:11px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;outline:0}.settings-json:focus{border-color:#659fe9;box-shadow:0 0 0 3px rgba(104,166,255,.1)}.settings-save-row{display:flex;justify-content:space-between;align-items:center;gap:16px}.settings-save-row .muted{max-width:600px;margin:0}.settings-save-row .primary-button{display:flex;align-items:center;justify-content:center;gap:7px;margin:0;padding:0 16px;white-space:nowrap}@media(max-width:640px){.settings-fields{grid-template-columns:1fr}.settings-save-row{align-items:stretch;flex-direction:column}.settings-save-row .primary-button{width:100%}}
.overview-summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-bottom: 14px; }
.runtime-toolbar { align-items: end; }
.runtime-account-picker { min-width: min(280px, 42%); }
.runtime-account-picker select { min-width: 0; }
@media (max-width: 640px) {
  .overview-summary-grid { grid-template-columns: 1fr 1fr; }
  .runtime-toolbar { align-items: stretch; flex-direction: column; }
  .runtime-account-picker { min-width: 0; width: 100%; }
}
/* Global scroll system: tune these tokens to restyle every scrollbar. */
:root {
  --scrollbar-size: 9px;
  --scrollbar-track: var(--bg);
  --scrollbar-thumb: #34465d;
  --scrollbar-thumb-hover: #527095;
}
* { scrollbar-width: thin; scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track); }
*::-webkit-scrollbar { width: var(--scrollbar-size); height: var(--scrollbar-size); }
*::-webkit-scrollbar-track { background: var(--scrollbar-track); }
*::-webkit-scrollbar-thumb { background: var(--scrollbar-thumb); border: 2px solid var(--scrollbar-track); border-radius: 999px; }
*::-webkit-scrollbar-thumb:hover { background: var(--scrollbar-thumb-hover); }

/* Fixed application frame; only the active page viewport scrolls. */
html, body, #root { width: 100%; height: 100%; min-height: 0; overflow: hidden; }
body { min-height: 0; }
.console-shell { width: 100%; height: 100dvh; min-height: 0; overflow: hidden; }
.sidebar, .main-column { min-height: 0; }
.main-column { overflow: hidden; }
.content { min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.page { min-height: min-content; }

/* State icons inherit semantic status colors rather than muted text styles. */
.metric-panel .metric-value .status-icon { display: inline-flex; align-items: center; justify-content: center; color: currentColor; font-size: inherit; }
.metric-panel .metric-value.good .status-icon { color: var(--good); }
.metric-panel .metric-value.warn .status-icon { color: var(--warn); }
.metric-panel .metric-value.bad .status-icon { color: var(--bad); }
.section-heading .connection-pill > span { width: auto; height: auto; display: inline-flex; align-items: center; justify-content: center; background: transparent; border-radius: 0; }
.connection-pill.connected svg { color: var(--good); }
.connection-pill.connecting svg, .connection-pill.reconnecting svg { color: var(--warn); }
.connection-pill.offline svg { color: var(--bad); }

.overview-summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-bottom: 14px; }
.runtime-toolbar { align-items: end; }
.runtime-account-picker { min-width: min(280px, 42%); }
.runtime-account-picker select { min-width: 0; }
@media (max-width: 640px) {
  .console-shell { height: 100dvh; }
  .content { overscroll-behavior-y: contain; }
  .overview-summary-grid { grid-template-columns: 1fr 1fr; }
  .runtime-toolbar { align-items: stretch; flex-direction: column; }
  .runtime-account-picker { min-width: 0; width: 100%; }
}
.runtime-heading-actions { display:flex; align-items:center; gap:14px; }
.runtime-start-panel { border: 1px solid var(--line); background: var(--panel); border-radius: 10px; padding: 18px; margin: 8px 0 26px; }
@media (max-width: 640px) { .runtime-heading-actions { align-items:flex-end; flex-direction:column; gap:8px; } }
.runtime-start-heading { display: flex; justify-content: space-between; align-items: center; gap: 14px; margin-bottom: 16px; }
.runtime-start-heading h2 { margin: 0; font-size: 14px; }
.runtime-start-heading .muted { margin-top: 5px; }
.runtime-start-form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) auto; align-items: end; gap: 12px; }
.runtime-start-form .primary-button { margin: 0; padding: 0 16px; white-space: nowrap; }
.runtime-start-hint { color: var(--warn); font-size: 10px; margin: 12px 0 0; }
@media (max-width: 900px) { .runtime-start-form { grid-template-columns: repeat(2, minmax(0, 1fr)); } .runtime-start-form .primary-button { grid-column: 1 / -1; } }
@media (max-width: 640px) { .runtime-start-panel { padding: 14px; } .runtime-start-form { grid-template-columns: 1fr; } .runtime-start-form .primary-button { grid-column: auto; width: 100%; } }

/* Account management workspace */
.account-workspace-toolbar,.account-toolbar-actions,.account-detail-heading,.account-overview-actions,.account-sidebar-heading,.account-modal-heading,.account-modal-actions { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.account-workspace-toolbar { margin:18px 0 14px; }
.account-toolbar-actions { justify-content:flex-end; }
.account-workspace { display:grid; grid-template-columns:minmax(245px, 310px) minmax(0,1fr); gap:16px; align-items:start; }
.account-sidebar,.account-detail { min-width:0; border:1px solid var(--line); background:var(--panel); border-radius:12px; }
.account-sidebar { padding:12px; }
.account-sidebar-heading { padding:4px 5px 12px; color:var(--text); }
.account-sidebar-heading span { color:var(--muted); font-size:12px; }
.account-sidebar .account-card { margin-bottom:8px; border-radius:9px; }
.account-sidebar .account-card-footer { padding-top:7px; }
.account-sidebar-summary { display:flex; justify-content:space-between; border-top:1px solid var(--line); padding:12px 5px 3px; margin-top:6px; color:var(--muted); font-size:11px; }
.account-sidebar-summary b { color:var(--text); margin-left:5px; }
.account-detail { overflow:hidden; }
.account-detail-heading { padding:20px 22px 16px; align-items:flex-start; }
.account-detail-heading h2 { margin:3px 0 5px; font-size:20px; }
.account-detail-heading .muted { font-size:11px; overflow-wrap:anywhere; }
.account-tabs { display:flex; gap:4px; padding:0 18px; border-bottom:1px solid var(--line); overflow-x:auto; }
.account-tabs button { background:transparent; color:var(--muted); border:0; border-bottom:2px solid transparent; padding:12px 13px; white-space:nowrap; cursor:pointer; font:inherit; }
.account-tabs button.active { color:var(--text); border-bottom-color:var(--accent); }
.account-tabs button span { font-size:10px; opacity:.7; margin-left:4px; }
.account-tab-content { padding:20px 22px 24px; min-height:250px; }
.account-overview-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.account-overview-grid > div { background:var(--panel-soft,var(--bg)); border:1px solid var(--line); border-radius:9px; padding:14px; display:grid; gap:7px; }
.account-overview-grid span { color:var(--muted); font-size:11px; }
.account-overview-grid strong { font-size:15px; }
.account-overview-actions { justify-content:flex-start; margin-top:16px; }
.account-tab-content .section-heading { margin:0 0 14px; }
.account-tab-content .section-heading h3 { margin:0; font-size:15px; }
.account-tab-content .connections-grid { grid-template-columns:1fr; }
.account-sub-empty { text-align:center; padding:36px 20px; border:1px dashed var(--line); border-radius:10px; margin-top:12px; }
.account-sub-empty h3 { margin:12px 0 6px; }
.account-sub-empty p { color:var(--muted); max-width:520px; margin:0 auto 16px; line-height:1.6; }
.funds-empty { margin-top:0; }
.account-empty-state { min-height:390px; border:1px dashed var(--line); border-radius:14px; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:36px 24px; background:var(--panel); }
.account-empty-state .empty-icon { width:58px; height:58px; display:grid; place-items:center; border-radius:16px; background:var(--bg); margin-bottom:18px; }
.account-empty-state h2 { font-size:23px; margin:7px 0; }
.account-empty-state p:not(.eyebrow) { color:var(--muted); line-height:1.65; max-width:480px; margin:0 0 20px; }
.account-empty-state .eyebrow { margin:0; }
.account-toast { display:flex; align-items:center; gap:9px; padding:11px 13px; border:1px solid var(--line); border-radius:9px; margin:12px 0; color:var(--good); background:var(--panel); }
.account-toast span { flex:1; color:var(--text); }
.account-toast button { border:0; background:transparent; color:var(--muted); font-size:18px; cursor:pointer; }
.modal-backdrop { position:fixed; inset:0; z-index:1000; display:flex; align-items:center; justify-content:center; padding:20px; background:rgba(3,8,14,.72); backdrop-filter:blur(5px); }
.account-modal { width:min(100%,480px); max-height:min(90dvh,780px); overflow:auto; background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:22px; box-shadow:0 24px 80px rgba(0,0,0,.48); }
.connector-modal { width:min(100%,600px); }
.account-modal-heading { align-items:flex-start; margin-bottom:20px; }
.account-modal-heading h2 { margin:4px 0 5px; font-size:19px; }
.account-modal-heading .muted { margin:0; }
.account-modal-form { display:grid; gap:15px; }
.account-modal-actions { justify-content:flex-end; margin-top:8px; }
.account-modal .connection-form { border:0; padding:0; background:transparent; }
.account-modal .connection-form-heading { display:none; }
.account-modal .connection-form-actions { justify-content:flex-end; }
@media (max-width:850px) { .account-workspace { grid-template-columns:1fr; } .account-sidebar { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; } .account-sidebar-heading,.account-sidebar-summary { grid-column:1/-1; } .account-sidebar .account-card { margin:0; } }
@media (max-width:560px) { .account-workspace-toolbar { align-items:flex-start; flex-direction:column; } .account-toolbar-actions { width:100%; } .account-toolbar-actions button { flex:1; justify-content:center; } .account-sidebar { grid-template-columns:1fr; } .account-detail-heading,.account-tab-content { padding-left:15px; padding-right:15px; } .account-overview-grid { grid-template-columns:1fr 1fr; } .account-tabs { padding:0 8px; } .account-tabs button { padding:11px 9px; font-size:12px; } .account-modal { padding:17px; } }

/* Accounts: persistent application-level section navigation */
.account-primary-tabs { display:flex; align-items:stretch; gap:2px; min-height:48px; margin:22px 0 0; padding:0 10px; border-bottom:1px solid var(--line); overflow-x:auto; overflow-y:hidden; scrollbar-width:none; -ms-overflow-style:none; }
.account-primary-tabs::-webkit-scrollbar { display:none; }
.account-primary-tabs button { position:relative; display:flex; align-items:center; gap:9px; flex:none; padding:0 17px; border:0; border-bottom:2px solid transparent; margin-bottom:-1px; background:transparent; color:var(--muted); font-size:12px; font-weight:550; white-space:nowrap; cursor:pointer; }
.account-primary-tabs button:hover { color:var(--text); background:rgba(255,255,255,.025); }
.account-primary-tabs button.active { color:var(--text); border-bottom-color:var(--accent); background:linear-gradient(180deg,transparent,rgba(104,166,255,.045)); }
.account-primary-tabs button.active svg { color:var(--accent); }
.account-primary-tabs button span { min-width:19px; padding:2px 5px; border-radius:10px; background:var(--panel-2); color:var(--muted); font-size:9px; text-align:center; }
.account-page-content { padding:26px 0 40px; min-height:420px; }
.account-overview-header,.account-section-heading { display:flex; align-items:center; justify-content:space-between; gap:20px; }
.account-overview-header h2,.account-section-heading h2 { margin:0; font-size:19px; letter-spacing:-.025em; }
.account-overview-header .muted,.account-section-heading .muted { margin-top:6px; }
.account-overview-header .primary-button,.account-section-heading .primary-button { display:flex; align-items:center; justify-content:center; gap:7px; flex:none; margin:0; padding:0 15px; }
.account-overview-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:0; margin:26px 0 20px; border:1px solid var(--line); border-radius:10px; background:var(--panel); }
.account-overview-stats>div { display:grid; gap:9px; padding:18px 20px; border-right:1px solid var(--line); }
.account-overview-stats>div:last-child { border-right:0; }
.account-overview-stats span { color:var(--muted); font-size:10px; }
.account-overview-stats strong { font-size:24px; font-weight:600; }
.account-default-summary { display:flex; align-items:center; justify-content:space-between; gap:20px; padding:19px 20px; border:1px solid var(--line); border-radius:10px; background:var(--panel); }
.account-default-summary>div { display:grid; gap:5px; min-width:0; }
.account-default-summary .eyebrow { margin:0; }
.account-default-summary strong { font-size:14px; }
.account-default-summary small { color:var(--muted); font-size:10px; overflow-wrap:anywhere; }
.account-default-summary .quiet-button { flex:none; }
.account-overview-links { display:grid; grid-template-columns:1fr 1fr; gap:0 24px; margin-top:24px; border-top:1px solid var(--line); }
.account-overview-links button { display:flex; align-items:center; gap:13px; padding:18px 5px; border:0; border-bottom:1px solid var(--line); background:transparent; color:var(--muted); text-align:left; cursor:pointer; }
.account-overview-links button>svg { color:var(--accent); flex:none; }
.account-overview-links button>span:nth-child(2) { display:grid; gap:4px; flex:1; }
.account-overview-links strong { color:var(--text); font-size:12px; }
.account-overview-links small { color:var(--muted); font-size:10px; line-height:1.5; }
.account-overview-links button:hover strong { color:var(--accent); }
.account-section-heading { margin-bottom:18px; }
.account-section-heading.compact-heading { margin-top:30px; }
.account-section-heading h3 { margin:0; font-size:14px; }
.account-section-heading .account-toolbar-actions { display:flex; gap:8px; }
.account-section-heading .account-toolbar-actions .primary-button { margin:0; }
.account-context-picker { display:flex; align-items:center; gap:10px; flex:none; padding:7px 10px; border:1px solid var(--line); border-radius:7px; background:var(--panel); }
.account-context-picker>span { color:var(--muted); font-size:9px; letter-spacing:.08em; }
.account-context-picker select { max-width:240px; border:0; outline:0; background:transparent; color:var(--text); font-size:11px; }
.account-context-picker option { background:var(--panel); }
.account-list { display:grid; border-top:1px solid var(--line); }
.account-list .account-card { display:flex; align-items:center; justify-content:space-between; gap:18px; padding:13px 10px; border:0; border-bottom:1px solid var(--line); border-radius:0; background:transparent; }
.account-list .account-card.selected { border-left:3px solid var(--accent); padding-left:7px; background:rgba(104,166,255,.045); box-shadow:none; }
.account-list .account-card-select { width:auto; flex:1; min-width:0; }
.account-list .account-card-footer { display:flex; align-items:center; gap:14px; margin:0; padding:0; border:0; }
.account-list .account-card-actions { flex-wrap:wrap; }
.account-list .account-card-info strong { font-size:12px; }
.account-list .account-card-info small { font-size:10px; }
.account-list .account-type-icon { width:32px; height:32px; }
.selected-account-summary { display:flex; align-items:center; justify-content:space-between; gap:20px; margin-top:24px; padding:17px 18px; border:1px solid var(--line); border-radius:9px; background:var(--panel); }
.selected-account-summary h3 { margin:2px 0 5px; font-size:14px; }
.selected-account-summary small { color:var(--muted); font-size:10px; overflow-wrap:anywhere; }
.selected-account-actions { display:flex; align-items:center; gap:9px; flex-wrap:wrap; justify-content:flex-end; }
.selected-account-context { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; padding:11px 13px; border-left:2px solid var(--accent); background:var(--panel); }
.selected-account-context>span { color:var(--muted); font-size:9px; letter-spacing:.08em; }
.selected-account-context strong { font-size:12px; }
.selected-account-context small { color:var(--muted); font-size:10px; }
.account-ledger-placeholder { display:flex; flex-direction:column; align-items:center; text-align:center; padding:60px 24px; border:1px dashed var(--line); border-radius:10px; background:var(--panel); }
.account-ledger-placeholder .eyebrow { margin:0 0 7px; }
.account-ledger-placeholder h3 { margin:0; font-size:17px; }
.account-ledger-placeholder p { max-width:620px; color:var(--muted); font-size:11px; line-height:1.75; }
.account-ledger-placeholder>div:last-child { display:grid; gap:4px; margin-top:14px; padding-top:14px; border-top:1px solid var(--line); min-width:min(100%,320px); }
.account-ledger-placeholder>div:last-child strong { font-size:11px; }
.account-ledger-placeholder>div:last-child small { color:var(--muted); font-size:9px; }
.account-empty-state.compact { min-height:280px; margin-top:14px; }
.account-page-content>.connections-grid { grid-template-columns:repeat(2,minmax(0,1fr)); margin-top:16px; }
.account-page-content>.connections-grid .connection-card { border-radius:7px; }
.account-page-content .archived-account-list { margin-top:22px; }
.archived-account-list>div { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.archived-account-actions { display:flex; align-items:center; gap:10px; }
.archived-account-actions>span { color:var(--muted); font-size:10px; }
.archived-account-actions .quiet-button { padding:5px 9px; }
.confirm-modal-backdrop { z-index: 120; }
.confirm-dialog { width:min(100%,430px); padding:26px; border:1px solid var(--line); border-radius:14px; background:var(--panel); box-shadow:0 28px 90px rgba(0,0,0,.5); text-align:center; }
.confirm-dialog-icon { width:48px; height:48px; display:grid; place-items:center; margin:0 auto 15px; border:1px solid rgba(231,180,93,.3); border-radius:50%; background:rgba(231,180,93,.09); color:var(--warn); }
.confirm-dialog h2 { margin:0; color:var(--text); font-size:17px; }
.confirm-dialog p { margin:10px 0 22px; color:var(--muted); font-size:11px; line-height:1.75; }
.confirm-dialog-actions { display:flex; justify-content:center; gap:9px; }
.confirm-dialog-actions .danger-button { min-width:130px; }
@media(max-width:480px) { .confirm-dialog { padding:21px 17px; } .confirm-dialog-actions { flex-direction:column-reverse; } .confirm-dialog-actions button { width:100%; justify-content:center; } }
@media(max-width:760px) { .account-overview-stats { grid-template-columns:repeat(2,minmax(0,1fr)); } .account-overview-stats>div:nth-child(2) { border-right:0; } .account-overview-stats>div:nth-child(-n+2) { border-bottom:1px solid var(--line); } .account-overview-links { grid-template-columns:1fr; } .account-page-content>.connections-grid { grid-template-columns:1fr; } }
@media(max-width:600px) { .account-primary-tabs { margin-top:16px; padding:0 2px; } .account-primary-tabs button { padding:0 12px; font-size:11px; } .account-page-content { padding-top:20px; } .account-overview-header,.account-section-heading { align-items:flex-start; flex-direction:column; } .account-overview-header .primary-button { width:100%; } .account-section-heading .account-toolbar-actions { width:100%; } .account-section-heading .account-toolbar-actions button { flex:1; } .account-context-picker { width:100%; justify-content:space-between; } .account-context-picker select { flex:1; max-width:none; } .account-list .account-card { align-items:flex-start; flex-direction:column; gap:9px; } .account-list .account-card-select { width:100%; } .account-list .account-card-footer { width:100%; justify-content:space-between; } .selected-account-summary { align-items:flex-start; flex-direction:column; } .selected-account-actions { justify-content:flex-start; } .account-default-summary { align-items:flex-start; flex-direction:column; } }

/* ChatGPT-inspired sidebar header: clean brand mark, top-priority collapse control. */
.sidebar { padding-top: 12px; }
.sidebar-brand { min-height: 46px; padding: 2px 8px 18px; gap: 10px; }
.sidebar-brand-logo { width: 34px; height: 34px; flex: 0 0 34px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 7px; background: transparent; }
button.sidebar-brand-logo { cursor: pointer; }
.sidebar-brand-logo img { display: block; width: 100%; height: 100%; object-fit: contain; padding: 0; }
.sidebar-brand-copy { min-width: 0; }
.sidebar-brand-copy strong { display: block; font-size: 13px; letter-spacing: .18em; }
.sidebar-brand-copy span { display: block; margin-top: 3px; color: var(--muted); font-size: 9px; letter-spacing: .13em; }
.sidebar-toggle-top { width: 30px; height: 30px; flex: 0 0 30px; display: grid; place-items: center; margin-left: auto; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--muted); opacity: .68; }
.sidebar-toggle-top:hover, .sidebar-toggle-top:focus-visible { border-color: var(--line); background: var(--panel-2); color: var(--text); opacity: 1; }
.sidebar-brand:hover .sidebar-toggle-top { opacity: 1; }
.sidebar-collapsed .sidebar-brand { justify-content: center; padding: 2px 0 18px; }
.sidebar-collapsed .sidebar-brand-logo { width: 38px; height: 38px; flex-basis: 38px; }
.sidebar-collapsed .sidebar-brand-copy, .sidebar-collapsed .sidebar-toggle-top { display: none; }
.sidebar .sidebar-bottom { gap: 10px; }
.account-overview-stats { grid-template-columns: repeat(5, minmax(0, 1fr)); }
@media(max-width:760px) {
  .account-overview-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .account-overview-stats>div:nth-child(2n) { border-right: 0; }
  .account-overview-stats>div:nth-child(3), .account-overview-stats>div:nth-child(4) { border-bottom: 1px solid var(--line); }
  .account-overview-stats>div:last-child { grid-column: 1 / -1; border-right: 0; }
}
@media(max-width:900px) and (hover:none) and (pointer:coarse) { .sidebar-brand { position: relative; justify-content: center; padding-inline: 7px; } .sidebar-brand-copy { display: none; } .sidebar-toggle-top { position: absolute; top: 2px; right: 0; margin: 0; opacity: 0; background: var(--panel-2); } .sidebar-brand:hover .sidebar-toggle-top, .sidebar-toggle-top:focus-visible { opacity: 1; } .sidebar-brand:hover .sidebar-brand-logo { opacity: .2; } }
@media(max-width:640px) { .sidebar-brand { justify-content: center; padding: 0 0 20px; } .sidebar-brand-logo { width: 32px; height: 32px; flex-basis: 32px; } .sidebar-toggle-top { display: grid; } }

/* ============================================================
   Strategies IDE workspace
   ============================================================ */
.strategy-ide { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 18px 22px 16px; }
.ide-header { flex: 0 0 auto; display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; }
.ide-heading h1 { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -.03em; }
.ide-heading .muted { margin-top: 5px; font-size: 11px; }
.ide-heading .eyebrow { margin-bottom: 6px; }
.ide-header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 9px; flex-wrap: wrap; }
.strategy-ide .primary-button.compact,
.strategy-ide .quiet-button,
.strategy-ide .danger-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.strategy-ide .primary-button.compact { height: 32px; margin: 0; padding: 0 12px; font-size: 10px; }
.ide-header-actions > .primary-button { margin: 0; height: 36px; padding: 0 14px; display: inline-flex; align-items: center; gap: 7px; }

.engine-health-icon { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; }
.engine-health-icon.online { color: var(--good); }
.engine-health-icon.offline { color: var(--bad); }
.workspace-toast { position: fixed; z-index: 120; left: 22px; bottom: 26px; display: flex; align-items: center; gap: 10px; width: min(520px, calc(100vw - 44px)); padding: 11px 12px; border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 8px; background: #111b27; box-shadow: 0 12px 34px rgba(0,0,0,.38); animation: workspace-toast-in .16s ease-out; }
.workspace-toast > span { flex: none; font-size: 11px; font-weight: 700; color: #a9ceff; }
.workspace-toast p { flex: 1; min-width: 0; margin: 0; color: var(--muted); font-size: 10px; line-height: 1.5; overflow-wrap: anywhere; }
.workspace-toast.good { border-left-color: var(--good); }
.workspace-toast.good > span { color: #a9e8d3; }
.workspace-toast.warn { border-left-color: var(--warn); }
.workspace-toast.warn > span { color: #e9c27f; }
.workspace-toast.bad { border-left-color: var(--bad); }
.workspace-toast.bad > span { color: #f09b9b; }
.workspace-toast .icon-button { width: 26px; height: 26px; flex: none; }
@keyframes workspace-toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

.ide-body { flex: 1; min-height: 0; display: flex; gap: 11px; }
.ide-main { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 8px; }

/* Explorer */
.strategy-explorer { width: 264px; flex: 0 0 264px; min-height: 0; display: flex; flex-direction: column; gap: 7px; padding: 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); overflow: hidden; }
.strategy-explorer.collapsed { width: 44px; flex-basis: 44px; align-items: center; padding: 8px 5px; gap: 6px; }
.explorer-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 1px 2px 3px; }
.explorer-heading h2 { margin: 0; font-size: 14px; font-weight: 650; }
.explorer-heading .eyebrow { margin-bottom: 4px; }
.explorer-heading-actions { display: flex; gap: 1px; }
.explorer-search { flex: 0 0 auto; display: flex; align-items: center; gap: 7px; height: 31px; padding: 0 8px; border: 1px solid var(--line); border-radius: 6px; background: #0e151e; color: var(--muted); }
.explorer-search:focus-within { border-color: #659fe9; box-shadow: 0 0 0 3px rgba(104,166,255,.08); }
.explorer-search input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; color: var(--text); font-size: 11px; }
.explorer-sort { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px; color: var(--muted); font-size: 9px; }
.explorer-sort select { padding: 3px 5px; border: 1px solid var(--line); border-radius: 5px; background: #0e151e; color: var(--text); font-size: 9px; }
.explorer-error { margin: 0; padding: 7px 8px; border: 1px solid rgba(238,119,119,.3); border-radius: 6px; background: rgba(238,119,119,.06); color: #e59c9c; font-size: 9px; line-height: 1.5; }
.explorer-loading { display: grid; gap: 9px; padding: 8px 3px; }
.explorer-empty { padding: 18px 8px; text-align: center; color: var(--muted); font-size: 10px; line-height: 1.6; }
.explorer-empty p { margin: 0 0 8px; }
.explorer-list { list-style: none; flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.explorer-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; border: 1px solid transparent; border-radius: 7px; }
.explorer-item:hover { background: #18222f; }
.explorer-item.active { background: rgba(104,166,255,.09); border-color: rgba(104,166,255,.24); }
.explorer-open { display: flex; align-items: center; gap: 8px; min-width: 0; width: 100%; padding: 7px 6px; border: 0; border-radius: 7px; background: transparent; color: var(--text); text-align: left; }
.explorer-open:disabled { opacity: .6; cursor: progress; }
.explorer-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: #2b3b4f; }
.explorer-item.is-open .explorer-dot { background: var(--good); }
.explorer-item.active .explorer-dot { background: var(--accent); box-shadow: 0 0 0 2px rgba(104,166,255,.18); }
.explorer-item-copy { min-width: 0; flex: 1; display: grid; gap: 2px; }
.explorer-item-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; font-weight: 600; }
.explorer-item-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 8.5px; }
.explorer-item .status-tag { font-size: 7px; padding: 3px 4px; }
.explorer-actions { display: flex; align-items: center; gap: 0; padding-right: 2px; opacity: 0; }
.explorer-item:hover .explorer-actions, .explorer-item.active .explorer-actions { opacity: 1; }
.explorer-actions .icon-button { width: 23px; height: 23px; border-radius: 5px; }
.explorer-schema { grid-column: 1 / -1; margin: 0 7px 5px 20px; color: var(--warn); font-size: 8px; }
.explorer-schema.bad { color: var(--bad); }

/* Tabs */
.strategy-tabs { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; min-height: 38px; border-bottom: 1px solid var(--line); }
.strategy-tab-scroll { flex: 1; min-width: 0; display: flex; align-items: flex-end; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.strategy-tab-scroll::-webkit-scrollbar { display: none; }
.strategy-tab { position: relative; display: flex; align-items: center; min-width: 0; border: 1px solid transparent; border-bottom: 0; border-radius: 7px 7px 0 0; }
.strategy-tab:hover { background: #151f2b; }
.strategy-tab.active { background: var(--panel); border-color: var(--line); }
.strategy-tab.active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 1px; background: var(--panel); }
.strategy-tab-label { display: flex; align-items: center; gap: 6px; max-width: 230px; padding: 9px 5px 8px 11px; border: 0; background: transparent; color: var(--muted); font-size: 10.5px; }
.strategy-tab-label > span:not(.strategy-tab-dirty):not(.strategy-tab-invalid) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.strategy-tab.active .strategy-tab-label { color: var(--text); }
.strategy-tab-label svg { flex: none; opacity: .8; }
.strategy-tab-close { width: 23px; height: 27px; display: grid; place-items: center; border: 0; border-radius: 5px; background: transparent; color: var(--muted); }
.strategy-tab-close:hover { background: var(--panel-2); color: var(--text); }
.strategy-tab-dirty { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--warn); }
.strategy-tab-invalid { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--bad); }
.strategy-tabs-empty { align-self: center; padding: 0 6px 7px; color: var(--muted); font-size: 9.5px; }
.strategy-tab-actions { display: flex; align-items: center; gap: 1px; }
.strategy-tab-actions .icon-button { width: 27px; height: 27px; }

/* Editor + inspector split */
.ide-split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 328px; gap: 10px; }
.ide-editor-column { min-width: 0; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 9px; background: #0b1118; overflow: hidden; }
.editor-toolbar { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 9px; padding: 6px 9px; border-bottom: 1px solid var(--line); background: #101823; flex-wrap: wrap; }
.editor-file { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 10.5px; }
.editor-file strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; font-weight: 650; }
.editor-file svg { color: #8ebaff; flex: none; }
.editor-state { padding: 2px 6px; border: 1px solid var(--line); border-radius: 4px; background: var(--panel); color: var(--muted); font-size: 8px; white-space: nowrap; }
.editor-state.dirty { color: var(--warn); border-color: rgba(231,180,93,.3); }
.editor-state.saved { color: var(--good); border-color: rgba(67,198,154,.25); }
.editor-actions { display: flex; align-items: center; gap: 4px; }
.editor-actions .quiet-button, .editor-actions .primary-button { height: 27px; padding: 0 8px; font-size: 9px; }
.editor-actions .primary-button { margin: 0; }
.editor-preferences { position:relative; }
.editor-preferences > summary { list-style:none; cursor:pointer; }
.editor-preferences > summary::-webkit-details-marker { display:none; }
.editor-preferences-menu { position:absolute; z-index:140; top:36px; right:0; width:190px; display:grid; gap:10px; padding:12px; border:1px solid var(--line); border-radius:8px; background:#131d29; box-shadow:0 14px 36px rgba(0,0,0,.38); }
.editor-preferences-menu label { display:flex; align-items:center; justify-content:space-between; gap:10px; color:var(--muted); font-size:9px; }
.editor-preferences-menu select { min-width:70px; height:27px; border:1px solid var(--line); border-radius:5px; background:#0e151e; color:var(--text); padding:0 6px; font-size:9px; }
.editor-preferences-menu input[type=checkbox] { width:15px; height:15px; accent-color:var(--accent); }
.editor-preferences-menu .editor-preference-toggle { justify-content:space-between; }
.editor-surface { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.strategy-code-editor { position: absolute; inset: 0; }
.strategy-code-editor .monaco-editor,
.strategy-code-editor .monaco-editor .overflow-guard { height: 100%; }
.editor-loading { display: grid; place-items: center; width: 100%; height: 100%; color: var(--muted); font-size: 12px; }
.editor-statusbar { flex: 0 0 auto; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 4px 10px; border-top: 1px solid var(--line); background: #0d141d; color: #68798e; font-size: 8.5px; }
.editor-statusbar .good { color: var(--good); }
.editor-statusbar .warn { color: var(--warn); }
.editor-statusbar .bad { color: var(--bad); }
.statusbar-spacer { flex: 1; }
.stale-banner { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 9px; flex-wrap: wrap; padding: 9px 11px; border-bottom: 1px solid rgba(231,180,93,.25); background: rgba(231,180,93,.07); color: #e7c48a; }
.stale-banner > svg { flex: none; margin-top: 1px; }
.stale-banner strong { display: block; font-size: 10.5px; }
.stale-banner p { margin: 3px 0 0; color: #b7a379; font-size: 9px; line-height: 1.55; }
.stale-actions { margin-left: auto; display: flex; align-items: center; gap: 5px; }
.stale-actions .quiet-button, .stale-actions .danger-button { height: 26px; padding: 0 8px; font-size: 8.5px; }
.ide-inspector { min-width: 0; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 9px; background: var(--panel); overflow: hidden; }
.inspector-tabs { flex: 0 0 auto; display: flex; border-bottom: 1px solid var(--line); }
.inspector-tabs button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; height: 36px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); font-size: 10px; }
.inspector-tabs button.active { color: var(--text); border-bottom-color: var(--accent); }
.inspector-tabs button span { min-width: 17px; padding: 1px 4px; border-radius: 9px; background: var(--panel-2); color: var(--muted); font-size: 8px; text-align: center; }
.inspector-body { flex: 1; min-height: 0; overflow: auto; padding: 11px; }

/* Inspector panels */
.panel-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 9px; }
.panel-heading .eyebrow { margin-bottom: 3px; }
.panel-heading h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; font-weight: 650; }
.panel-heading h3 svg { color: #8ebaff; }
.panel-hint { margin: 7px 0 0; color: var(--muted); font-size: 9px; line-height: 1.6; }
.panel-hint.warn { color: #c7a96e; }
.panel-hint.bad { color: #e59c9c; }
.panel-hint + .parameters-form { margin-top: 9px; }
.panel-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 22px 10px; text-align: center; color: var(--muted); }
.panel-empty svg { color: #8ebaff; margin-bottom: 2px; }
.panel-empty strong { color: var(--text); font-size: 11px; }
.panel-empty p { margin: 0; font-size: 9px; line-height: 1.65; max-width: 290px; }
.param-list { display: grid; gap: 8px; margin-top: 10px; }
.param-field { display: grid; gap: 6px; padding: 9px; border: 1px solid var(--line); border-radius: 7px; background: #101823; }
.param-field.invalid { border-color: rgba(238,119,119,.4); }
.param-field-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.param-field-heading label { display: grid; gap: 2px; min-width: 0; color: var(--text); font-size: 10.5px; }
.param-field-heading code { color: var(--muted); font-size: 8.5px; }
.param-type { flex: none; padding: 2px 5px; border: 1px solid var(--line); border-radius: 4px; color: #9db4cc; font-size: 7.5px; letter-spacing: .05em; text-transform: uppercase; }
.param-description { margin: 0; color: var(--muted); font-size: 9px; line-height: 1.55; }
.param-field input[type=text], .param-field input[type=number], .param-field select, .param-field textarea, .property-description textarea { width: 100%; padding: 6px 8px; border: 1px solid #2b394a; border-radius: 6px; outline: 0; background: #0e151e; color: var(--text); font-size: 10.5px; }
.param-field textarea, .property-description textarea { min-height: 58px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; line-height: 1.5; }
.param-field input:focus, .param-field select:focus, .param-field textarea:focus, .property-description textarea:focus { border-color: #659fe9; box-shadow: 0 0 0 3px rgba(104,166,255,.08); }
.param-checkbox { display: flex; align-items: center; gap: 7px; color: var(--text); font-size: 10px; }
.param-checkbox input { width: 15px; height: 15px; accent-color: #68a6ff; }
.param-field-meta { display: flex; flex-wrap: wrap; gap: 3px 9px; color: #6f8198; font-size: 8px; }
.param-field-meta b { color: #9db4cc; font-weight: 600; }
.param-error { margin: 0; color: var(--bad); font-size: 8.5px; line-height: 1.4; }
.parameters-footer { display: grid; gap: 7px; margin-top: 11px; padding-top: 9px; border-top: 1px solid var(--line); }
.parameters-actions { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.parameters-actions .quiet-button, .parameters-actions .primary-button { height: 28px; padding: 0 9px; font-size: 9px; }
.parameters-actions .primary-button { margin: 0; }
.property-list { display: grid; gap: 0; margin: 10px 0 0; }
.property-list > div { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 7px 0; border-top: 1px solid rgba(37,50,67,.6); }
.property-list dt { flex: none; color: var(--muted); font-size: 9px; }
.property-list dd { margin: 0; max-width: 64%; color: var(--text); font-size: 9px; text-align: right; overflow-wrap: anywhere; }
.property-list code { font-size: 9px; }
.property-description { display: grid; gap: 6px; margin-top: 11px; padding-top: 9px; border-top: 1px solid var(--line); }
.property-description-heading { display: flex; align-items: center; justify-content: space-between; color: var(--muted); font-size: 9px; }
.property-description-actions { display: flex; align-items: center; gap: 5px; margin-top: 2px; }
.property-description-actions .primary-button { height: 28px; margin: 0; padding: 0 10px; font-size: 9px; }
.property-description-actions .quiet-button { height: 28px; padding: 0 9px; font-size: 9px; }
.property-note { display: flex; align-items: flex-start; gap: 6px; margin: 11px 0 0; padding-top: 9px; border-top: 1px solid var(--line); color: #6f8198; font-size: 8.5px; line-height: 1.6; }
.property-note svg { flex: none; margin-top: 1px; }

/* Dock */
.ide-dock { flex: 0 0 auto; display: flex; flex-direction: column; min-height: 0; height: 232px; border: 1px solid var(--line); border-radius: 9px; background: var(--panel); overflow: hidden; }
.ide-dock.collapsed { height: 38px; }
.dock-tabs { flex: 0 0 auto; display: flex; align-items: center; gap: 1px; min-height: 37px; padding: 0 5px; border-bottom: 1px solid var(--line); }
.dock-tabs button { display: flex; align-items: center; gap: 6px; height: 36px; padding: 0 10px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); font-size: 9.5px; }
.dock-tabs button.active { color: var(--text); border-bottom-color: var(--accent); }
.dock-badge { min-width: 15px; padding: 0 4px; border-radius: 9px; background: var(--panel-2); color: var(--muted); font-size: 8px; line-height: 15px; text-align: center; }
.dock-badge.bad { background: rgba(238,119,119,.18); color: var(--bad); }
.dock-badge.good { background: rgba(67,198,154,.16); color: var(--good); }
.dock-spacer { flex: 1; }
.dock-body { flex: 1; min-height: 0; overflow: auto; padding: 9px 11px; }
.dock-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 9px; flex-wrap: wrap; }
.dock-heading-copy { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 10px; }
.dock-heading-copy strong { font-size: 10.5px; }
.dock-heading-copy svg { color: #8ebaff; }
.dock-source { color: var(--muted); font-size: 8.5px; }
.dock-source.connected { color: var(--good); }
.dock-source.connecting, .dock-source.reconnecting { color: var(--warn); }
.dock-source.offline { color: var(--bad); }
.dock-heading-actions { display: flex; align-items: center; gap: 5px; }
.dock-heading-actions .quiet-button, .dock-heading-actions .primary-button { height: 26px; padding: 0 8px; font-size: 8.5px; }
.dock-heading-actions .primary-button { margin: 0; }
.dock-heading-actions select { padding: 4px 6px; border: 1px solid var(--line); border-radius: 5px; background: #0e151e; color: var(--text); font-size: 8.5px; }
.diagnostic-list { list-style: none; display: grid; gap: 4px; margin: 8px 0 0; padding: 0; }
.diagnostic-item { border: 1px solid var(--line); border-left: 3px solid var(--bad); border-radius: 5px; background: #101823; }
.diagnostic-item.warn { border-left-color: var(--warn); }
.diagnostic-item.info { border-left-color: var(--accent); }
.diagnostic-main { display: flex; align-items: flex-start; gap: 8px; width: 100%; padding: 7px 9px; border: 0; background: transparent; color: var(--text); text-align: left; }
.diagnostic-main:disabled { cursor: default; }
.diagnostic-item.bad .diagnostic-main > svg { color: var(--bad); }
.diagnostic-item.warn .diagnostic-main > svg { color: var(--warn); }
.diagnostic-item.info .diagnostic-main > svg { color: var(--accent); }
.diagnostic-copy { flex: 1; min-width: 0; display: grid; gap: 2px; }
.diagnostic-copy strong { font-size: 9.5px; font-weight: 550; overflow-wrap: anywhere; }
.diagnostic-copy small { color: var(--muted); font-size: 8px; }
.diagnostic-jump { display: flex; align-items: center; gap: 3px; color: var(--accent); font-size: 8px; white-space: nowrap; }
.dock-success { display: flex; align-items: flex-start; gap: 9px; margin-top: 9px; padding: 9px 10px; border: 1px solid rgba(67,198,154,.25); border-radius: 7px; background: rgba(67,198,154,.06); color: var(--good); }
.dock-success svg { flex: none; }
.dock-success strong { color: #a9e8d3; font-size: 10px; }
.dock-success p { margin: 3px 0 0; color: #7fa99a; font-size: 8.5px; line-height: 1.55; }
.dock-empty { display: flex; align-items: flex-start; gap: 9px; padding: 12px 3px; color: var(--muted); }
.dock-empty svg { flex: none; margin-top: 1px; }
.dock-empty p { margin: 0; font-size: 9px; line-height: 1.6; }
.dock-empty-text { margin: 7px 0 0; color: var(--muted); font-size: 9px; line-height: 1.6; }
.dock-footnote { margin: 9px 0 0; padding-top: 7px; border-top: 1px solid rgba(37,50,67,.7); color: #6f8198; font-size: 8px; line-height: 1.6; }

/* Runtime panel */
.runtime-definition-strip { display: flex; align-items: flex-start; gap: 7px; margin: 8px 0; padding: 7px 9px; border-left: 2px solid var(--accent); background: #101823; color: var(--muted); font-size: 8.5px; line-height: 1.55; }
.runtime-definition-strip svg { flex: none; margin-top: 1px; color: #8ebaff; }
.runtime-definition-strip b { color: var(--text); }
.runtime-loading { display: flex; align-items: center; gap: 7px; padding: 6px 0; color: var(--muted); font-size: 9px; }
.runtime-instance-list { list-style: none; display: grid; gap: 6px; margin: 8px 0 0; padding: 0; }
.runtime-instance { display: flex; align-items: center; justify-content: space-between; gap: 9px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--line); border-radius: 7px; background: #101823; }
.runtime-instance-main { flex: 1; min-width: 0; display: grid; gap: 3px; }
.runtime-instance-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.runtime-instance-title strong { font-size: 10.5px; }
.runtime-instance-title .mode-pill { padding: 3px 5px; font-size: 7.5px; }
.runtime-instance-meta { display: flex; flex-wrap: wrap; gap: 3px 9px; color: var(--muted); font-size: 8px; }
.runtime-instance-meta span { display: flex; align-items: center; gap: 3px; }
.runtime-id { color: #5d718a; font-size: 7.5px; overflow-wrap: anywhere; }
.runtime-instance-actions { display: flex; align-items: center; gap: 5px; }
.runtime-instance-actions .quiet-button, .runtime-instance-actions .danger-button { height: 25px; padding: 0 7px; font-size: 8px; }
.danger-text { color: #d88787; }
.runtime-start-form.compact { display: grid; grid-template-columns: minmax(140px, 1.1fr) minmax(105px, 1fr) minmax(95px, .8fr) minmax(88px, .7fr) auto; align-items: end; gap: 8px; margin: 8px 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 8px; background: #101823; }
.runtime-start-copy { grid-column: 1 / -1; display: grid; gap: 2px; }
.runtime-start-copy strong { font-size: 10px; }
.runtime-start-copy p { margin: 0; color: var(--muted); font-size: 8.5px; }
.runtime-start-form.compact .account-field { gap: 4px; font-size: 8px; }
.runtime-start-form.compact .account-field input, .runtime-start-form.compact .account-field select { height: 30px; padding: 0 7px; font-size: 9.5px; }
.runtime-start-form.compact .primary-button { height: 30px; margin: 0; padding: 0 10px; font-size: 8.5px; }
.runtime-start-form.compact .form-span { grid-column: 1 / -1; }
.runtime-mode-note { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin: 8px 0 0; }
.disabled-mode { color: #5d6d82; border-color: #2a394b; background: #111a24; text-decoration: line-through; text-decoration-thickness: 1px; }
.runtime-events { margin-top: 7px; padding-top: 7px; border-top: 1px solid var(--line); }
.runtime-events-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 9.5px; }
.runtime-events-heading span { color: var(--muted); font-size: 8px; }
.runtime-event-list { list-style: none; display: grid; gap: 2px; max-height: 118px; margin: 5px 0 0; padding: 0; overflow: auto; }
.runtime-event-list li { display: flex; align-items: flex-start; gap: 8px; padding: 4px 2px; border-bottom: 1px solid rgba(37,50,67,.5); }
.runtime-event-list time { flex: none; color: #6f8198; font-size: 8px; white-space: nowrap; }
.runtime-event-list strong { font-size: 8.5px; }
.runtime-event-list p { margin: 1px 0 0; color: var(--muted); font-size: 8px; line-height: 1.45; }
.runtime-event-list code { color: #5d718a; font-size: 7px; }

/* Activity panel */
.activity-workspace-list { list-style: none; display: grid; margin: 8px 0 0; padding: 0; }
.activity-workspace-list li { display: grid; grid-template-columns: 60px 124px minmax(0, 1fr); align-items: start; gap: 9px; padding: 5px 2px; border-bottom: 1px solid rgba(37,50,67,.55); }
.activity-workspace-list time { color: #6f8198; font-size: 8px; white-space: nowrap; }
.activity-type { color: #9db4cc; font-size: 8.5px; font-weight: 600; overflow-wrap: anywhere; }
.activity-workspace-list p { margin: 0; color: var(--muted); font-size: 8.5px; line-height: 1.5; overflow-wrap: anywhere; }

/* Welcome */
.ide-welcome { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 30px; border: 1px dashed var(--line); border-radius: 10px; background: var(--panel); text-align: center; }
.ide-welcome-icon { width: 54px; height: 54px; display: grid; place-items: center; margin-bottom: 14px; border: 1px solid var(--line); border-radius: 15px; background: #182332; color: #8ebaff; }
.ide-welcome h2 { margin: 0; font-size: 17px; font-weight: 600; }
.ide-welcome p { max-width: 520px; margin: 9px 0 18px; color: var(--muted); font-size: 10.5px; line-height: 1.75; }
.ide-welcome-actions { display: flex; justify-content: center; gap: 7px; flex-wrap: wrap; }
.ide-welcome-actions .primary-button { margin: 0; }

/* Dialog additions */
.confirm-dialog.warn .confirm-dialog-icon { border-color: rgba(231,180,93,.35); background: rgba(231,180,93,.1); color: var(--warn); }
.confirm-dialog-actions.three-way { flex-wrap: wrap; }
.confirm-dialog-actions.three-way .primary-button { margin: 0; height: 34px; padding: 0 14px; font-size: 10px; }
.dialog-error { display: block; margin-top: 9px; font-size: 10px; }

@media (max-width: 1180px) and (hover:none) and (pointer:coarse) {
  .ide-split { display: flex; flex-direction: column; }
  .ide-editor-column { min-height: 400px; flex: 1 1 auto; }
  .ide-inspector { flex: 0 0 auto; min-height: 240px; max-height: 330px; }
  .strategy-ide { height: auto; min-height: 100%; }
}
@media (max-width: 900px) {
  .strategy-ide { padding: 14px 16px; }
  .strategy-explorer { width: 218px; flex-basis: 218px; }
  .ide-header { align-items: flex-start; flex-direction: column; }
  .ide-header-actions { width: 100%; justify-content: space-between; }
  .activity-workspace-list li { grid-template-columns: 54px minmax(0, 1fr); }
  .activity-workspace-list p { grid-column: 1 / -1; }
}
@media (max-width: 720px) {
  .strategy-ide { padding: 12px; }
  .ide-body { flex-direction: column; }
  .strategy-explorer { width: 100%; flex: 0 0 auto; max-height: 230px; }
  .strategy-explorer.collapsed { width: 100%; flex-basis: auto; flex-direction: row; justify-content: flex-start; }
  .ide-dock { height: 250px; }
  .editor-toolbar { gap: 6px; }
  .editor-file strong { max-width: 130px; }
  .runtime-start-form.compact { grid-template-columns: 1fr 1fr; }
  .runtime-start-form.compact .primary-button { grid-column: 1 / -1; }
  .activity-workspace-list li { grid-template-columns: 1fr; gap: 2px; }
  .activity-workspace-list p { grid-column: auto; }
  .workspace-notice { align-items: flex-start; }
}
@media (max-width: 480px) {
  .strategy-tab-label { max-width: 150px; }
  .runtime-start-form.compact { grid-template-columns: 1fr; }
  .runtime-start-form.compact .primary-button { grid-column: auto; width: 100%; }
  .dock-heading { flex-direction: column; }
  .dock-heading-actions { width: 100%; justify-content: flex-end; }
  .stale-actions { width: 100%; margin-left: 0; }
}

.runtime-toolbar-actions { display:flex; align-items:flex-end; justify-content:flex-end; gap:10px; }
.runtime-toolbar-actions .primary-button { display:flex; align-items:center; justify-content:center; gap:7px; height:36px; margin:0; padding:0 13px; white-space:nowrap; }
.runtime-account-picker { min-width:180px; }
@media(max-width:640px) {
  .runtime-toolbar-actions { width:100%; align-items:stretch; flex-direction:column; }
  .runtime-toolbar-actions .primary-button { width:100%; }
  .runtime-account-picker { min-width:0; }
}

/* Stable application frame: desktop zoom must not trigger a different layout.
   Fixed chrome keeps its footprint; the active page owns the remaining space.
   Narrow content scrolls inside its region instead of pushing sibling regions. */
html, body, #root { width: 100%; height: 100%; min-height: 0; }
body { min-width: 320px; overflow: hidden; }
.console-shell { display: flex; width: 100%; height: 100dvh; min-height: 0; overflow: hidden; }
.sidebar { align-self: stretch; flex: 0 0 236px; min-height: 0; }
.main-column { min-width: 0; min-height: 0; height: 100dvh; flex: 1 1 0; overflow: hidden; }
.topbar { flex: 0 0 66px; min-width: 0; flex-wrap: nowrap; overflow-x: auto; }
.topbar-actions { flex: 0 0 auto; flex-wrap: nowrap; white-space: nowrap; }
.content {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 8px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.persistent-page-stack {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
}
.persistent-page {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  height: auto;
}
.persistent-page[hidden] { display: none; }
.analysis-shell { min-width: 760px; height: 100%; min-height: 0; }
.analysis-toolbar, .analysis-tabs { flex-wrap: nowrap; }
.analysis-toolbar-id { flex: 1 1 auto; }
.analysis-toolbar-actions { flex: 0 0 auto; white-space: nowrap; }
.connection-signal {
  width: 30px; height: 30px; flex: 0 0 30px;
  display: inline-grid; place-items: center;
  color: var(--bad);
}
.connection-signal.connected { color: var(--good); }
.connection-signal.connecting, .connection-signal.reconnecting { color: var(--warn); }
.strategy-save-icon { color: var(--muted); }
.strategy-save-icon:not(:disabled) { color: var(--accent); }
.strategy-save-icon:disabled { cursor: default; opacity: .72; }
.strategy-save-icon:disabled:hover { border-color: transparent; background: transparent; color: var(--good); }
.activity-connection-dot { width: 7px; height: 7px; flex: 0 0 7px; border-radius: 50%; background: var(--bad); }
.activity-connection-dot.connected { background: var(--good); }
.activity-connection-dot.connecting, .activity-connection-dot.reconnecting { background: var(--warn); }
.dock-heading-copy { min-width: 0; }
.dock-heading-actions { flex: 0 0 auto; }
.dock-footnote { display: none; }
@media (max-width: 900px) {
  .page { padding: 18px 16px; }
}
@media (max-width: 720px) {
  .page { padding: 14px 12px; }
  .strategy-ide { min-height: 100%; padding: 12px; }
  .ide-body { min-height: 0; }
}

/* Floating UI must escape the chart/workspace stacking and overflow contexts. */
.workspace-toast { z-index: 950; }
.activity-anchor { position: relative; z-index: 900; }
.activity-panel { position: fixed; top: 58px; right: 48px; z-index: 950; max-height: min(70vh, 620px); overflow: auto; }
.topbar { position: relative; z-index: 900; }
.boundary-error-detail { max-width: 720px; overflow-wrap: anywhere; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; }

/* Desktop zoom is not a mobile breakpoint. Keep the desktop workspace topology
   intact and let the page viewport scroll when Ctrl +/- reduces CSS width. */
@media (hover: hover) and (pointer: fine) {
  .content { overflow: auto; }
  .page { min-width: 960px; }
  .strategy-ide { height: 100%; min-height: 0; min-width: 1160px; padding: 18px 22px 16px; }
  .ide-header { align-items: flex-end; flex-direction: row; }
  .ide-header-actions { width: auto; justify-content: flex-end; flex-wrap: nowrap; }
  .ide-body { flex-direction: row; min-height: 0; }
  .strategy-explorer { width: 264px; flex: 0 0 264px; max-height: none; }
  .ide-main { min-width: 0; }
  .ide-split { display: grid; grid-template-columns: minmax(0, 1fr) 328px; }
  .ide-editor-column { min-height: 0; flex: initial; }
  .ide-inspector { flex: initial; min-height: 0; max-height: none; }
  .ide-dock { height: 232px; flex: 0 0 232px; }
  .ide-dock.collapsed { height: 38px; flex-basis: 38px; }
  .editor-toolbar { flex-wrap: nowrap; }
  .analysis-shell { min-width: 760px; }
}

/* Keep fixed workspaces inside the application viewport. The page itself may
   scroll horizontally for the desktop minimum width, but never vertically
   past the bottom status bar. Internal panels own their own scrolling. */
.persistent-page:has(.strategy-ide) {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
}
.persistent-page:has(.strategy-ide) > .strategy-ide {
  flex: 1 1 0;
  height: auto;
  min-height: 0;
  min-width: 1160px;
  overflow: hidden;
}
.persistent-page:has(.strategy-ide) .ide-body,
.persistent-page:has(.strategy-ide) .ide-main {
  min-height: 0;
}
.persistent-page:has(.strategy-ide) .ide-dock {
  flex: 0 0 232px;
  min-height: 38px;
}
.persistent-page:has(.strategy-ide) .ide-dock.collapsed {
  flex-basis: 38px;
  height: 38px;
}
.persistent-page:has(.analysis-shell) {
  display: flex;
  min-height: 0;
  overflow: auto;
}
.persistent-page:has(.analysis-shell) > .analysis-shell {
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
}
````

## File: src/vite-env.d.ts
````typescript
/// <reference types="vite/client" />
````

## File: tests/account-management-contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import {
  TradingAccountsResponseSchema,
  ConnectorCatalogResponseSchema,
  AccountConnectionsResponseSchema,
} from "../src/core/contracts/accounts.ts";

test("accepts PAPER and LIVE account identities with archive/default metadata", () => {
  const result = TradingAccountsResponseSchema.parse({
    success: true,
    payload: [
      { accountId: "cx_pap_01", userId: "user-1", type: "paper", label: "Research", isDefault: true, status: "active" },
      { accountId: "cx_liv_01", userId: "user-1", type: "live", label: "Broker", isDefault: false, status: "archived" },
    ],
  });
  assert.equal(result.payload[0].isDefault, true);
  assert.equal(result.payload[1].status, "archived");
});

test("accepts a server-defined connector catalog without hardcoded provider names", () => {
  const result = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [{
      connectorType: "future_provider",
      axis: "data",
      schema: {
        config: { endpoint: { type: "string", required: true }, enabled: { type: "boolean", default: true } },
        secrets: ["accessToken"],
      },
    }],
  });
  assert.equal(result.payload[0].connectorType, "future_provider");
  assert.equal(result.payload[0].schema.secrets[0], "accessToken");
});

test("normalizes legacy connector axis labels returned by the running API", () => {
  const result = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [
      { connectorType: "legacy_market_feed", axis: "market-data", schema: { config: {}, secrets: [] } },
      { connectorType: "legacy_broker", axis: "broker", schema: { config: {}, secrets: [] } },
    ],
  });
  assert.equal(result.payload[0].axis, "data");
  assert.equal(result.payload[1].axis, "execution");
  const unknownAxis = ConnectorCatalogResponseSchema.parse({
    success: true,
    payload: [{ connectorType: "future_adapter", axis: "analytics", schema: { config: {}, secrets: [] } }],
  });
  assert.equal(unknownAxis.payload[0].axis, "other");
});

test("connection contract exposes masked credential metadata, never raw secrets", () => {
  const result = AccountConnectionsResponseSchema.parse({
    success: true,
    payload: [{
      connectionId: "connection-1",
      accountId: "cx_pap_01",
      connectorType: "future_provider",
      status: "active",
      settingsVersion: 3,
      hasSecrets: true,
      maskedKeys: { accessToken: "••••abcd" },
      config: { endpoint: "https://provider.example" },
    }],
  });
  assert.equal(result.payload[0].settingsVersion, 3);
  assert.equal(result.payload[0].maskedKeys.accessToken, "••••abcd");
  assert.equal("secrets" in result.payload[0], false);
});
````

## File: tests/analysis-performance.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { useRealtimeState } from "../src/core/realtime/state.ts";

test("runtime telemetry is retained separately per runtime and bounded", () => {
  const state = useRealtimeState.getState();
  state.clearActivity();
  for (let index = 0; index < 305; index += 1) {
    state.pushRuntimeTelemetry({
      type: "STRATEGY_METRICS_TICK",
      payload: { runtimeId: "runtime-a", metrics: { equity: index } },
      meta: { eventId: `metrics-${index}`, runtimeId: "runtime-a" },
    });
  }
  state.pushRuntimeTelemetry({
    type: "STRATEGY_PLOT_UPDATE",
    payload: { runtimeId: "runtime-b", series: { fast: [{ time: 1, value: 2 }] } },
    meta: { eventId: "plot-b", runtimeId: "runtime-b" },
  });

  const telemetry = useRealtimeState.getState().runtimeTelemetry;
  assert.equal(telemetry["runtime-a"].metrics.length, 300);
  assert.equal(telemetry["runtime-a"].plots.length, 0);
  assert.equal(telemetry["runtime-b"].plots.length, 1);
});

test("market candle events normalize seconds and preserve OHLC data", () => {
  const state = useRealtimeState.getState();
  state.clearActivity();
  state.pushMarketCandle({
    type: "DATA_CANDLE",
    payload: { symbol: "EURUSD", time: 1795680000, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 8 },
    meta: { eventId: "candle-1" },
  });
  const candles = useRealtimeState.getState().marketCandles.EURUSD;
  assert.equal(candles.length, 1);
  assert.equal(candles[0].time, 1795680000000);
  assert.equal(candles[0].high, 1.2);
  assert.equal(candles[0].close, 1.15);
});

test("identity cleanup clears user-scoped runtime telemetry and market candles", () => {
  const state = useRealtimeState.getState();
  state.clearUserRealtimeState();
  state.pushRuntimeTelemetry({
    type: "STRATEGY_METRICS_TICK",
    payload: { runtimeId: "runtime-a", metrics: { equity: 100 } },
    meta: { eventId: "metric-cleanup", runtimeId: "runtime-a" },
  });
  state.pushMarketCandle({
    type: "DATA_CANDLE",
    payload: { symbol: "BTCUSD", time: 1795680000000, open: 1, high: 2, low: 0.5, close: 1.5 },
    meta: {},
  });
  useRealtimeState.getState().pushActivity({
    type: "SYSTEM_LOG",
    payload: { message: "test" },
    meta: { eventId: "activity-only" },
  });
  useRealtimeState.getState().clearActivity();
  assert.equal(useRealtimeState.getState().activity.length, 0);
  assert.equal(useRealtimeState.getState().runtimeTelemetry["runtime-a"].metrics.length, 1);
  assert.equal(useRealtimeState.getState().marketCandles.BTCUSD.length, 1);

  useRealtimeState.getState().clearUserRealtimeState();
  assert.deepEqual(useRealtimeState.getState().runtimeTelemetry, {});
  assert.deepEqual(useRealtimeState.getState().marketCandles, {});
});

test("workspace routes preserve visited pages and the Monaco host is not keyed by strategy ID", () => {
  const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const strategies = readFileSync(new URL("../src/features/strategies/pages/StrategiesPage.tsx", import.meta.url), "utf8");
  const editor = readFileSync(new URL("../src/features/strategies/components/CodeEditor.tsx", import.meta.url), "utf8");
  assert.match(app, /function PersistentPages/);
  assert.match(app, /hidden=\{page\.path !== pagePath\}/);
  assert.match(strategies, /documentId=\{activeDoc\.id\}/);
  assert.doesNotMatch(strategies, /<CodeEditor\s+key=/);
  assert.match(editor, /\[documentId\]/);
});

test("Analysis consumes websocket state and reconciles REST snapshots while supporting backtests", () => {
  const analysis = readFileSync(new URL("../src/features/analysis/pages/AnalysisPage.tsx", import.meta.url), "utf8");
  const realtime = readFileSync(new URL("../src/core/realtime/state.ts", import.meta.url), "utf8");
  const launcher = readFileSync(new URL("../src/features/analysis/pages/BacktestLauncher.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/core/api/backtests.ts", import.meta.url), "utf8");
  assert.match(analysis, /useRealtimeState/);
  assert.match(analysis, /refetchInterval: selectedRuntime \? 15_000 : false/);
  assert.match(realtime, /pushMarketCandle/);
  assert.match(analysis, /BacktestLauncher/);
  assert.match(launcher, /backtestsApi\.run/);
  assert.match(launcher, /backtestsApi\.jobs/);
  assert.match(launcher, /backtestsApi\.cancel/);
  assert.match(api, /async upload/);
  assert.match(api, /async run/);
  assert.match(api, /async jobs/);
});
````

## File: tests/contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountsResponseSchema,
  SignInResponseSchema,
} from "../src/core/contracts/auth.ts";

test("accepts the observed CoreX sign-in response envelope", () => {
  const parsed = SignInResponseSchema.parse({
    success: true,
    payload: {
      token: "opaque-jwt",
      sessionId: "session-1",
      user: {
        id: "user-1",
        email: "operator@example.test",
        name: "Operator",
        role: "admin",
        status: "active",
        subscriptionTier: "developer",
        lastLoginAt: null,
      },
    },
  });
  assert.equal(parsed.payload.user.role, "admin");
});

test("accepts account list records and rejects unknown account modes", () => {
  const parsed = AccountsResponseSchema.parse({
    success: true,
    payload: [{
      accountId: "account-1",
      userId: "user-1",
      type: "paper",
      label: "Paper",
      isDefault: true,
      status: "active",
    }],
  });
  assert.equal(parsed.payload[0].accountId, "account-1");

  assert.throws(() => AccountsResponseSchema.parse({
    success: true,
    payload: [{ accountId: "account-2", userId: "user-1", type: "demo" }],
  }));
});
````

## File: tests/overview-contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { FeedMetricsSchema, SystemHeartbeatSchema } from "../src/core/contracts/overview.ts";

test("validates the system heartbeat response shape", () => {
  const result = SystemHeartbeatSchema.parse({
    status: "OPERATIONAL",
    uptime: "2h 14m",
    uptimeSeconds: 8040,
    db: "CONNECTED",
    worker: "CONNECTED",
    resources: { cpu: "0.10", cpuPct: "2.1", ram: "82.5 MB", ramUsedMb: "4096", ramTotalMb: "8192", ramPct: "50.0" },
    connectivity: { marketData: "CONNECTED", marketDataDetail: { connected: true }, latency: 14 },
  });
  assert.equal(result.db, "CONNECTED");
  assert.equal(result.connectivity.latency, 14);
});

test("validates provider feed metrics without assuming provider-specific engine fields", () => {
  const result = FeedMetricsSchema.parse({
    broker: {
      connected: true,
      websocketEnabled: true,
      state: "CONNECTED",
      lastLatency: 12,
      reconnectAttempts: 0,
      nextReconnectAt: 0,
      lastDisconnectAt: 0,
      lastDisconnectReason: null,
      symbols: ["EURUSD"],
    },
    engine: { eventsPerSecond: 0, subscribers: 1 },
  });
  assert.equal(result.broker.symbols[0], "EURUSD");
  assert.equal(result.broker.connected, true);
});

test("rejects incomplete health snapshots rather than rendering invented status", () => {
  assert.throws(() => SystemHeartbeatSchema.parse({ status: "OPERATIONAL" }));
});
````

## File: tests/realtime-client.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { CoreXRealtimeClient } from "../src/core/realtime/client.ts";

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];
  readyState = 0;
  sent = [];
  onopen = null;
  onmessage = null;
  onerror = null;
  onclose = null;

  constructor(url) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(value) { this.sent.push(JSON.parse(value)); }
  open() { this.readyState = FakeWebSocket.OPEN; this.onopen?.(); }
  message(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

globalThis.WebSocket = FakeWebSocket;

test("uses a short-lived ticket, subscribes after connect and deduplicates event IDs", async () => {
  FakeWebSocket.instances = [];
  let ticketCalls = 0;
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: async () => { ticketCalls += 1; return "one-time-ticket"; } },
    (url) => new FakeWebSocket(url),
  );

  const received = [];
  client.onMessage((message) => received.push(message));
  await client.connect();

  const socket = FakeWebSocket.instances[0];
  assert.equal(ticketCalls, 1);
  const socketUrl = new URL(socket.url);
  assert.equal(socketUrl.searchParams.get("ticket"), "one-time-ticket");
  assert.equal(socketUrl.searchParams.has("token"), false);

  socket.open();
  assert.deepEqual(socket.sent[0], {
    type: "SUBSCRIBE",
    payload: { channels: ["status"], symbols: [] },
  });

  client.subscribe(["market"], ["eurusd"]);
  assert.deepEqual(socket.sent[1], {
    type: "SUBSCRIBE",
    payload: { channels: ["market"], symbols: ["eurusd"] },
  });

  const frame = {
    type: "STATUS_UPDATE",
    payload: {},
    meta: { schema: "corex.ws.v1", eventId: "evt-1", ts: 100 },
  };
  socket.message(frame);
  socket.message(frame);
  assert.equal(received.length, 1);

  client.disconnect();
});

test("drops user-owned realtime events stamped for a different authenticated user", async () => {
  FakeWebSocket.instances = [];
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: async () => "ticket-for-user-a" },
    (url) => new FakeWebSocket(url),
    "user-a",
  );
  const received = [];
  client.onMessage((message) => received.push(message));
  await client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  socket.message({
    type: "STRATEGY_START",
    payload: { runtimeId: "runtime-b" },
    meta: { schema: "corex.ws.v1", eventId: "user-b-event", userId: "user-b" },
  });
  socket.message({
    type: "STRATEGY_START",
    payload: { runtimeId: "runtime-a" },
    meta: { schema: "corex.ws.v1", eventId: "user-a-event", userId: "user-a" },
  });
  assert.equal(received.length, 1);
  assert.equal(received[0].meta.userId, "user-a");
  client.disconnect();
});

test("does not open a socket if the app disconnects while acquiring a ticket", async () => {
  FakeWebSocket.instances = [];
  let resolveTicket;
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: () => new Promise((resolve) => { resolveTicket = resolve; }) },
    (url) => new FakeWebSocket(url),
  );

  const connecting = client.connect();
  client.disconnect();
  resolveTicket("late-ticket");
  await connecting;

  assert.equal(FakeWebSocket.instances.length, 0);
});
````

## File: tests/runtime-contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeListSchema } from "../src/core/contracts/runtimes.ts";

test("accepts account-scoped runtime telemetry", () => {
  const result = RuntimeListSchema.parse({
    success: true,
    payload: [{
      runtimeId: "user::Momentum::EURUSD::PAPER::ACCOUNT::paper-1",
      strategyId: "Momentum",
      strategyName: "Momentum",
      accountId: "paper-1",
      symbol: "EURUSD",
      mode: "PAPER",
      state: "ACTIVE",
      status: "ACTIVE",
      startedAt: 1795700000000,
      uptimeSeconds: 120,
      dataDelivery: { receivedTicks: 14, processedTicks: 14, failedTicks: 0, lastTickAt: 1795700120000 },
    }],
  });
  assert.equal(result.payload[0].dataDelivery.processedTicks, 14);
  assert.equal(result.payload[0].accountId, "paper-1");
});

test("rejects runtime rows without an exact runtime identity", () => {
  assert.throws(() => RuntimeListSchema.parse({ success: true, payload: [{ strategyId: "Momentum" }] }));
});
````

## File: tests/session-isolation.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { rotateSessionRequests, sessionRequestSignal } from "../src/core/api/sessionRequests.ts";

test("rotating authenticated sessions aborts requests from the previous identity", () => {
  const previousSessionSignal = sessionRequestSignal();
  assert.equal(previousSessionSignal.aborted, false);

  rotateSessionRequests();

  assert.equal(previousSessionSignal.aborted, true);
  assert.notEqual(sessionRequestSignal(), previousSessionSignal);
  assert.equal(sessionRequestSignal().aborted, false);
});

test("session cancellation composes with a query's own abort signal", () => {
  const queryController = new AbortController();
  const combined = sessionRequestSignal(queryController.signal);
  assert.equal(combined.aborted, false);

  queryController.abort();

  assert.equal(combined.aborted, true);
});
````

## File: tests/settings-contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { EngineSettingsResponseSchema } from "../src/core/contracts/settings.ts";

test("accepts persisted user engine defaults and optional risk limits", () => {
  const result = EngineSettingsResponseSchema.parse({
    success: true,
    payload: {
      userId: "user-1",
      maxConcurrentStrategies: 4,
      defaultPaperBalance: 50000,
      defaultTimeframe: "5m",
      defaultMode: "PAPER",
      riskMaxDailyLossPct: 3,
      riskMaxPositionPct: null,
      notifications: { email: false, browser: true },
    },
  });
  assert.equal(result.payload.defaultPaperBalance, 50000);
  assert.equal(result.payload.riskMaxPositionPct, null);
  assert.equal(result.payload.notifications.browser, true);
});

test("rejects invalid engine setting values", () => {
  assert.throws(() => EngineSettingsResponseSchema.parse({
    success: true,
    payload: {
      maxConcurrentStrategies: 0,
      defaultPaperBalance: -1,
      defaultTimeframe: "",
      defaultMode: "PAPER",
      riskMaxDailyLossPct: null,
      riskMaxPositionPct: null,
      notifications: {},
    },
  }));
});
````

## File: tests/strategy-contracts.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { StrategyListSchema } from "../src/core/contracts/strategies.ts";

test("accepts the observed strategy-list envelope and declared metadata", () => {
  const result = StrategyListSchema.parse({
    success: true,
    payload: [{
      id: "Momentum",
      name: "Momentum",
      symbols: ["EURUSD", "BTCUSD"],
      schema: { period: { type: "number" } },
      schemaStatus: "OK",
      params: { period: 14 },
      lastModified: 1795680000000,
      status: "STOPPED",
    }],
  });
  assert.equal(result.payload[0].symbols[1], "BTCUSD");
  assert.equal(result.payload[0].status, "STOPPED");
});

test("rejects malformed strategy identity instead of rendering it", () => {
  assert.throws(() => StrategyListSchema.parse({
    success: true,
    payload: [{ name: "Missing ID" }],
  }));
});
````

## File: tests/strategy-workspace.test.mjs
````javascript
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import {
  DiagnosticsSchema,
  StrategyDetailSchema,
  StrategyMutationResponseSchema,
  StrategySaveResponseSchema,
  StrategySchemaStateResponseSchema,
  ValidateResponseSchema,
} from "../src/core/contracts/strategies.ts";
import {
  coerceParamValue,
  countDiagnostics,
  defaultParamsFromSchema,
  formatSourceStats,
  paramDraftFromSchema,
  paramType,
  publicStrategyId,
  validateParamDraft,
} from "../src/features/strategies/lib/params.ts";
import { isDirty, useStrategyWorkspace } from "../src/features/strategies/state/workspace.ts";
import {
  readWorkspaceSnapshot,
  workspaceStorageKey,
  writeWorkspaceSnapshot,
} from "../src/features/strategies/state/workspacePersistence.ts";

/**
 * activity.ts has a runtime relative import without an extension, so plain Node
 * ESM resolution cannot load it. Bundle the real source with the esbuild that
 * ships with Vite, then import the bundle. The code under test is unmodified.
 */
async function loadActivityModule() {
  const entry = fileURLToPath(new URL("../src/features/strategies/lib/activity.ts", import.meta.url));
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

const activity = await loadActivityModule();

function makeDoc(overrides = {}) {
  return {
    id: "Momentum",
    name: "Momentum",
    code: "return 1",
    savedCode: "return 1",
    description: "",
    schema: {},
    params: {},
    symbols: ["EURUSD"],
    schemaStatus: "OK",
    createdAt: 1,
    updatedAt: 10,
    diagnostics: [],
    diagnosticsSource: "saved",
    diagnosticsAt: null,
    validationStatus: "unknown",
    staleAt: null,
    ...overrides,
  };
}

const store = () => useStrategyWorkspace.getState();

// ---------------------------------------------------------------- contracts

test("parses a strategy detail payload including an empty source", () => {
  const parsed = StrategyDetailSchema.parse({
    success: true,
    payload: {
      id: "Momentum",
      code: "",
      description: null,
      schema: { period: { type: "number", default: 14, min: 1 } },
      params: { period: 21 },
      scriptHash: "abc",
      createdAt: 1,
      updatedAt: 2,
    },
  });
  assert.equal(parsed.payload.schema.period.min, 1);
  assert.equal(parsed.payload.params.period, 21);
});

test("validate response models the backend verdict and source label", () => {
  const parsed = ValidateResponseSchema.parse({
    success: true,
    payload: {
      valid: false,
      checkedSource: "unsaved",
      checkedAt: 123,
      diagnostics: [{ severity: "error", message: "Unexpected token", line: 2, column: 7 }],
      schema: {},
      symbols: ["BTCUSD"],
    },
  });
  assert.equal(parsed.payload.valid, false);
  assert.equal(parsed.payload.diagnostics[0].column, 7);
  assert.equal(parsed.payload.symbols[0], "BTCUSD");
});

test("diagnostics reject a non-positive line and default severity", () => {
  assert.throws(() => DiagnosticsSchema.parse([{ message: "x", line: 0 }]));
  const [diag] = DiagnosticsSchema.parse([{ message: "x" }]);
  assert.equal(diag.severity, "error");
});

test("save response keeps the server revision used for stale checks", () => {
  const parsed = StrategySaveResponseSchema.parse({
    success: true,
    payload: { id: "Momentum", code: "return 2", schema: {}, params: {}, updatedAt: 99 },
  });
  assert.equal(parsed.payload.updatedAt, 99);
});

test("schema-state response carries compile errors without inventing a schema", () => {
  const parsed = StrategySchemaStateResponseSchema.parse({
    success: true,
    payload: { status: "COMPILE_ERROR", schema: {}, error: "boom" },
  });
  assert.equal(parsed.payload.status, "COMPILE_ERROR");
  assert.deepEqual(parsed.payload.schema, {});
});

test("mutation response accepts rename, metadata and partial payloads", () => {
  assert.equal(
    StrategyMutationResponseSchema.parse({ success: true, payload: { id: "Next", updatedAt: 5 } }).payload.updatedAt,
    5,
  );
  assert.equal(
    StrategyMutationResponseSchema.parse({ success: true, payload: { description: "hi" } }).payload.description,
    "hi",
  );
  assert.equal(StrategyMutationResponseSchema.parse({ success: true }).payload, undefined);
});

// ------------------------------------------------------------------- params

test("publicStrategyId strips only the internal scope prefix", () => {
  assert.equal(publicStrategyId("user-1::Momentum"), "Momentum");
  assert.equal(publicStrategyId("Momentum"), "Momentum");
  assert.equal(publicStrategyId(undefined), "");
  assert.equal(publicStrategyId("a::b::c"), "b::c");
});

test("defaults include falsy declared defaults and saved values win", () => {
  const schema = {
    period: { type: "number", default: 14 },
    enabled: { type: "boolean", default: false },
    offset: { type: "number", default: 0 },
    note: { type: "string" },
  };
  assert.deepEqual(defaultParamsFromSchema(schema), { period: 14, enabled: false, offset: 0 });
  assert.deepEqual(paramDraftFromSchema(schema, { period: 21 }), {
    period: 21,
    enabled: false,
    offset: 0,
  });
});

test("paramType maps engine aliases and falls back to string", () => {
  assert.equal(paramType({ type: "int" }), "integer");
  assert.equal(paramType({ type: "float" }), "number");
  assert.equal(paramType({ type: "bool" }), "boolean");
  assert.equal(paramType({ type: "json" }), "object");
  assert.equal(paramType({ type: "array" }), "array");
  assert.equal(paramType({}), "string");
});

test("coerceParamValue enforces declared constraints but leaves final authority to the server", () => {
  assert.deepEqual(coerceParamValue({ type: "boolean" }, "yes"), { ok: true, value: true });
  assert.equal(coerceParamValue({ type: "integer" }, "1.5").ok, false);
  assert.equal(coerceParamValue({ type: "number", min: 5 }, "3").error, "Must be at least 5.");
  assert.equal(coerceParamValue({ type: "number", max: 5 }, "6").error, "Must be at most 5.");
  assert.deepEqual(coerceParamValue({ type: "string", enum: ["a", 2] }, "2"), { ok: true, value: 2 });
  assert.equal(coerceParamValue({ type: "string", enum: ["a"] }, "b").ok, false);
  assert.equal(coerceParamValue({ type: "string", minLength: 3 }, "ab").ok, false);
  assert.equal(coerceParamValue({ type: "string", maxLength: 2 }, "abc").ok, false);
  assert.equal(coerceParamValue({ type: "string", pattern: "[" }, "anything").ok, true);
  assert.deepEqual(coerceParamValue({ type: "array" }, "[1,2]"), { ok: true, value: [1, 2] });
  assert.equal(coerceParamValue({ type: "object" }, "[1]").ok, false);
});

test("validateParamDraft reports only provided invalid values and fills defaults", () => {
  const schema = {
    period: { type: "number", min: 5, default: 14 },
    label: { type: "string" },
  };
  const result = validateParamDraft(schema, { period: "3", label: "" });
  assert.deepEqual(result.values, { label: "" });
  assert.deepEqual(result.errors, { period: "Must be at least 5." });

  const filled = validateParamDraft(schema, {});
  assert.deepEqual(filled.values, { period: 14 });
  assert.deepEqual(filled.errors, {});
});

test("countDiagnostics and formatSourceStats summarise the buffer", () => {
  assert.deepEqual(
    countDiagnostics([
      { severity: "error" },
      { severity: "warning" },
      { severity: "info" },
      { severity: "warning" },
    ]),
    { errors: 1, warnings: 2, total: 4 },
  );
  assert.deepEqual(formatSourceStats("a\nb"), { lines: 2, characters: 3 });
  assert.deepEqual(formatSourceStats(""), { lines: 0, characters: 0 });
});

// ----------------------------------------------------------------- activity

test("eventTitle labels known server events and humanises unknown ones", () => {
  assert.equal(activity.eventTitle("STRATEGY_START"), "Strategy started");
  assert.equal(activity.eventTitle("SOMETHING_NEW"), "something new");
});

test("eventDetail prefers server-provided detail and truncates long objects", () => {
  assert.equal(activity.eventDetail({ type: "X", payload: { message: "done" } }), "done");
  assert.equal(activity.eventDetail({ type: "X", payload: {} }), "Server event received");
  const long = activity.eventDetail({ type: "X", payload: { message: { text: "x".repeat(300) } } });
  assert.ok(long.length <= 160);
  assert.ok(long.endsWith("…"));
});

test("eventMatchesStrategy uses only server-stamped identity", () => {
  const matches = activity.eventMatchesStrategy;
  assert.equal(matches({ type: "X", payload: {}, meta: { strategyId: "Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: {}, meta: { strategyId: "u-1::Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: { strategyName: "Momentum" } }, "Momentum", []), true);
  assert.equal(matches({ type: "X", payload: {}, meta: { runtimeId: "rt-9" } }, "Momentum", ["rt-9"]), true);
  assert.equal(matches({ type: "X", payload: { message: "unrelated" } }, "Momentum", []), false);
  assert.equal(matches({ type: "X", payload: {} }, "", []), false);
});

test("isRuntimeEvent distinguishes instance lifecycle from console noise", () => {
  assert.equal(activity.isRuntimeEvent({ type: "STRATEGY_START", payload: {} }), true);
  assert.equal(activity.isRuntimeEvent({ type: "ORDER_FILLED", payload: {} }), true);
  assert.equal(activity.isRuntimeEvent({ type: "SYSTEM_LOG", payload: {} }), false);
});

// ---------------------------------------------------------------- workspace

test("workspace snapshots are isolated by user and validate their versioned shape", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const snapshotA = {
    version: 1,
    openStrategyIds: ["Momentum", "Breakout"],
    activeStrategyId: "Breakout",
    inspectorTab: "properties",
    dockTab: "runtime",
    dockOpen: false,
    explorerOpen: false,
    inspectorOpen: true,
    editorStates: {
      Momentum: { lineNumber: 42, column: 9, scrollTop: 812, scrollLeft: 0 },
      Breakout: { lineNumber: 7, column: 2, scrollTop: 0, scrollLeft: 0 },
    },
    editorPreferences: { fontSize: 15, minimap: false, wordWrap: "on" },
  };
  const snapshotB = {
    ...snapshotA,
    openStrategyIds: ["MeanReversion"],
    activeStrategyId: "MeanReversion",
  };
  assert.equal(writeWorkspaceSnapshot("user-a", snapshotA, storage), true);
  assert.equal(writeWorkspaceSnapshot("user-b", snapshotB, storage), true);
  assert.equal(workspaceStorageKey("user-a") === workspaceStorageKey("user-b"), false);
  assert.deepEqual(readWorkspaceSnapshot("user-a", storage), snapshotA);
  assert.deepEqual(readWorkspaceSnapshot("user-b", storage), snapshotB);
  values.set(workspaceStorageKey("user-a"), JSON.stringify({ ...snapshotA, version: 99 }));
  assert.equal(readWorkspaceSnapshot("user-a", storage), null);
});

test("workspace: opening an already-open document never clobbers unsaved edits", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().openDoc(makeDoc({ code: "server copy", savedCode: "server copy" }));
  assert.equal(store().docs.Momentum.code, "return 2");
  assert.equal(store().order.length, 1);
  assert.equal(store().activeId, "Momentum");
  assert.equal(isDirty(store().docs.Momentum), true);
});

test("workspace: closing the active tab selects its neighbour", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "A" }));
  store().openDoc(makeDoc({ id: "B" }));
  store().openDoc(makeDoc({ id: "C" }));
  store().closeDoc("B");
  assert.equal(store().activeId, "C");
  store().closeDoc("C");
  assert.equal(store().activeId, "A");
  store().closeDoc("A");
  assert.equal(store().activeId, null);
  assert.deepEqual(store().order, []);
});

test("workspace: saving records the new revision and clears stale/diagnostics", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().setDiagnostics("Momentum", [{ severity: "error", message: "x" }], "unsaved", "invalid");
  store().setStale("Momentum", 50);
  store().setSaved("Momentum", { code: "return 2", updatedAt: 60 });
  const doc = store().docs.Momentum;
  assert.equal(doc.savedCode, "return 2");
  assert.equal(doc.updatedAt, 60);
  assert.equal(doc.staleAt, null);
  assert.deepEqual(doc.diagnostics, []);
  assert.equal(doc.validationStatus, "valid");
  assert.equal(isDirty(doc), false);
});

test("workspace: a validation verdict does not resolve a stale conflict", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().setStale("Momentum", 50);
  store().setDiagnostics("Momentum", [], "unsaved", "valid", {});
  assert.equal(store().docs.Momentum.staleAt, 50);
  store().setSaved("Momentum", { code: "return 1", updatedAt: 60 });
  assert.equal(store().docs.Momentum.staleAt, null);
});

test("workspace: an explicit empty schema replaces the previous one", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ schema: { period: { type: "number" } } }));
  store().setDiagnostics("Momentum", [], "saved", "valid", {}, undefined);
  assert.deepEqual(store().docs.Momentum.schema, {});
  store().setSchema("Momentum", { size: { type: "number" } });
  store().setDiagnostics("Momentum", [], "saved", "valid");
  assert.deepEqual(store().docs.Momentum.schema, { size: { type: "number" } });
});

test("workspace: rename remaps identity, order and active tab", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "Old", name: "Old" }));
  store().openDoc(makeDoc({ id: "Other", name: "Other" }));
  store().updateCode("Old", "return 3");
  store().renameDoc("Old", "New", 77);
  assert.equal(store().docs.Old, undefined);
  assert.equal(store().docs.New.name, "New");
  assert.equal(store().docs.New.code, "return 3");
  assert.equal(store().docs.New.updatedAt, 77);
  assert.deepEqual(store().order, ["New", "Other"]);
  assert.equal(store().activeId, "Other");
  store().setActive("New");
  store().renameDoc("New", "Newer");
  assert.equal(store().activeId, "Newer");
  assert.equal(store().docs.Newer.updatedAt, 77, "rename without a revision keeps the old one");
});

test("workspace: metadata save bumps the revision without dirtying the source", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "return 2");
  store().applyMetadata("Momentum", "updated description", 80);
  const doc = store().docs.Momentum;
  assert.equal(doc.description, "updated description");
  assert.equal(doc.updatedAt, 80);
  assert.equal(doc.savedCode, "return 1");
  assert.equal(isDirty(doc), true);
});

test("workspace: reloading replaces the buffer and forgets unverified state", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc());
  store().updateCode("Momentum", "local edit");
  store().setDiagnostics("Momentum", [{ severity: "error", message: "x" }], "unsaved", "invalid");
  store().setStale("Momentum", 55);
  store().reloadedDoc("Momentum", {
    code: "server edit",
    description: "d",
    schema: {},
    params: {},
    updatedAt: 90,
  });
  const doc = store().docs.Momentum;
  assert.equal(doc.code, "server edit");
  assert.equal(doc.savedCode, "server edit");
  assert.equal(doc.schemaStatus, "OK", "schema status is untouched when not supplied");
  assert.equal(doc.updatedAt, 90);
  assert.equal(doc.staleAt, null);
  assert.equal(doc.validationStatus, "unknown");
  assert.deepEqual(doc.diagnostics, []);
});

test("workspace: inspector visibility toggles independently from the output dock", () => {
  store().clearWorkspace();
  assert.equal(store().inspectorOpen, true);
  store().toggleInspector();
  assert.equal(store().inspectorOpen, false);
  assert.equal(store().dockOpen, true);
  store().toggleInspector();
  assert.equal(store().inspectorOpen, true);
});

test("workspace: dock tabs open the dock and clearing resets all state", () => {
  store().clearWorkspace();
  store().toggleDock();
  assert.equal(store().dockOpen, false);
  store().setDockTab("runtime");
  assert.equal(store().dockOpen, true);
  assert.equal(store().dockTab, "runtime");
  store().openDoc(makeDoc());
  store().clearWorkspace();
  assert.deepEqual(store().docs, {});
  assert.equal(store().activeId, null);
  assert.equal(store().inspectorTab, "parameters");
  assert.deepEqual(store().editorStates, {});
});

test("workspace: editor cursor and scroll state survives tab changes and follows renamed tabs", () => {
  store().clearWorkspace();
  store().openDoc(makeDoc({ id: "Momentum" }));
  const viewState = { lineNumber: 18, column: 6, scrollTop: 420, scrollLeft: 12 };
  store().setEditorViewState("Momentum", viewState);
  assert.deepEqual(store().editorStates.Momentum, viewState);

  store().renameDoc("Momentum", "MomentumV2");
  assert.deepEqual(store().editorStates.MomentumV2, viewState);
  assert.equal(store().editorStates.Momentum, undefined);

  store().closeDoc("MomentumV2");
  assert.equal(store().editorStates.MomentumV2, undefined);
});

test("workspace: editor preferences are per-user workspace state and reset on identity clear", () => {
  store().clearWorkspace();
  store().setEditorPreferences({ fontSize: 16, minimap: false, wordWrap: "on" });
  assert.deepEqual(store().editorPreferences, { fontSize: 16, minimap: false, wordWrap: "on" });

  store().clearWorkspace();
  assert.deepEqual(store().editorPreferences, { fontSize: 13, minimap: true, wordWrap: "off" });
});
````

## File: .env.example
````
VITE_API_URL=
VITE_WS_URL=
COREX_PROXY_TARGET=http://localhost:3000
````

## File: index.html
````html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#10151d" />
    <meta name="description" content="CoreX trading operations console" />
    <link rel="icon" type="image/svg+xml" href="/corex.svg" />
    <title>CoreX Console</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
````

## File: tsconfig.json
````json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "isolatedModules": true,
    "jsx": "react-jsx",
    "verbatimModuleSyntax": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src"]
}
````

## File: vite.config.ts
````typescript
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.COREX_PROXY_TARGET || "http://localhost:3000";

  return {
    plugins: [react()],
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        "/api": {
          target,
          changeOrigin: true,
        },
        "/ws": {
          target: target.replace(/^http/, "ws"),
          ws: true,
        },
      },
    },
    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("/node_modules/@monaco-editor/react/")) return "monaco-react";
            if (id.includes("/node_modules/monaco-editor/")) return "monaco-editor";
            return undefined;
          },
        },
      },
    },
  };
});
````

## File: .gitignore
````
node_modules/
dist/
.env
.env.*
!.env.example
````

## File: README.md
````markdown
# CoreX Console

Clean replacement frontend under active development. The existing `front_end/` remains untouched until replacement acceptance.

## Local development

1. Copy `.env.example` to `.env.local`; set `COREX_PROXY_TARGET` if the engine is not on localhost:3000.
2. Run `npm install`.
3. Run `npm run dev` (Vite uses port `5174`).
4. Run `npm run build` for typecheck + production build.
5. Run `npm test` for realtime transport unit tests.

Authentication is intentionally in-memory only because the server does not expose a refresh/session restoration contract. Browser WebSocket connections exchange the bearer JWT for a short-lived, single-use ticket through `POST /api/auth/ws-ticket`; reusable JWTs are never placed in URLs. The app owns one realtime client at its root and restores subscriptions after reconnect.

The app does not display fabricated account, balance, position, runtime or market data.
````

## File: package.json
````json
{
  "name": "corex-console",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "typecheck": "tsc --noEmit",
    "test": "node --test tests/*.test.mjs",
    "preview": "vite preview"
  },
  "dependencies": {
    "@monaco-editor/react": "^4.7.0",
    "@tanstack/react-query": "^5.90.20",
    "axios": "^1.18.1",
    "lucide-react": "^0.546.0",
    "monaco-editor": "^0.58.0",
    "react": "^19.2.7",
    "react-dom": "^19.2.7",
    "react-router-dom": "^7.9.4",
    "zod": "^4.1.12",
    "zustand": "^5.0.14"
  },
  "devDependencies": {
    "@types/react": "^19.2.17",
    "@types/react-dom": "^19.2.3",
    "@vitejs/plugin-react": "^5.2.0",
    "typescript": "~5.8.3",
    "vite": "^6.4.3"
  }
}
````
