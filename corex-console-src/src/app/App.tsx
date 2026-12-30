import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  Activity,
  Bell,
  BookOpen,
  Boxes,
  ChartNoAxesCombined,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  Server,
  ServerOff,
  Settings,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi } from "../core/api/auth";
import { realtimeApi } from "../core/api/realtime";
import { overviewApi } from "../core/api/overview";
import { clearManifestCache } from "../core/api/strategies";
import { useSession } from "../core/auth/session";
import {
  clearRememberedSession,
  readRememberMePreference,
  restorePersistedSession,
} from "../core/auth/persistence";
import { useAccountSelection } from "../core/account/selection";
import { useStrategyWorkspace } from "../features/strategies/state/workspace";
import { SignInPage } from "../features/auth/SignInPage";
import { StartupScreen } from "../features/auth/StartupScreen";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { PageLoading } from "../core/ui/PageLoading";
import { NetworkSignal } from "../core/ui/NetworkSignal";
import { CoreXRealtimeClient, type RealtimeMessage } from "../core/realtime/client";
import { useRealtimeState } from "../core/realtime/state";
import { getWebSocketUrl } from "../core/config/runtime";
import { FeedMetricsSchema, SystemHeartbeatSchema } from "../core/contracts/overview";

const ACTIVITY_TYPES = new Set([
  "SYSTEM_LOG",
  "SYSTEM_ERROR",
  "MARKET_LOST",
  "WORKER_STATE",
  "STRATEGY_LOADED",
  "STRATEGY_UNLOADED",
  "STRATEGY_START",
  "STRATEGY_STOP",
  "STRATEGY_STATE",
  "STRATEGY_PARAMS_UPDATED",
  "STRATEGY_SIGNAL",
  "STRATEGY_SIGNAL_EXECUTED",
  "RUNTIME_STOPPED",
  "RUNTIME_FAILED",
  "RUNTIME_MEMORY_WARNING",
  "BROKER_DISCONNECTED",
  "BROKER_CONNECTION_LOST",
  "RISK_BREACH",
  "RISK_ALERT",
  "ORDER_CREATED",
  "ORDER_FILLED",
  "ORDER_REJECTED",
  "ORDER_CANCELLED",
  "ORDER_UPDATED",
  "POSITION_UPDATED",
  "PORTFOLIO_UPDATED",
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
      <div className="cx-page-stack">
        {workspacePages.filter((page) => visited.includes(page.path)).map((page) => (
          <div className="cx-page-slot" key={page.path} hidden={page.path !== pagePath}>
            <PageErrorBoundary pageName={page.name}>{page.element}</PageErrorBoundary>
          </div>
        ))}
      </div>
    </Suspense>
  );
}

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem("corex.ui.sidebarCollapsed") === "true";
  } catch {
    return false;
  }
}

function ConsoleShell() {
  const location = useLocation();
  const user = useSession((state) => state.user);
  const clear = useSession((state) => state.clear);

  const engineHealth = useQuery({
    queryKey: ["overview", "heartbeat", user?.id ?? null],
    queryFn: overviewApi.heartbeat,
    staleTime: 15_000,
    retry: false,
  });
  const engineOnline = !engineHealth.isError
    && engineHealth.data?.status === "OPERATIONAL"
    && engineHealth.data.db === "CONNECTED"
    && engineHealth.data.worker === "CONNECTED";

  const activity = useRealtimeState((state) => state.activity);
  const realtimeStatus = useRealtimeState((state) => state.status);
  const clearActivity = useRealtimeState((state) => state.clearActivity);
  const queryClient = useQueryClient();

  const [collapsed, setCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [activityOpen, setActivityOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem("corex.ui.sidebarCollapsed", String(collapsed));
    } catch {
      // Storage unavailable
    }
  }, [collapsed]);

  const signOut = useMutation({
    mutationFn: async () => {
      await clearRememberedSession();
      try {
        await authApi.signOut();
      } catch {
        // Proceed with local session teardown if server sign-out is unreachable
      }
    },
    onSettled: () => {
      queryClient.clear();
      clearManifestCache();
      useAccountSelection.getState().selectAccount(null);
      clear();
    },
  });

  const current = destinations.find((item) => item.to === location.pathname);

  return (
    <div className="cx-shell" data-sidebar-collapsed={String(collapsed)}>
      <aside className="cx-sidebar">
        <div className="flex items-center gap-2.5 px-3 py-3.5 border-b border-[var(--cx-border)] shrink-0">
          {collapsed ? (
            <button
              className="w-10 h-10 rounded-lg bg-[var(--cx-accent-soft)] border border-[var(--cx-accent)]/30 p-1.5 flex items-center justify-center mx-auto"
              type="button"
              aria-label="Open sidebar"
              title="Expand sidebar"
              onClick={() => setCollapsed(false)}
            >
              <img src="/corex.svg" alt="CoreX" className="w-full h-full object-contain" />
            </button>
          ) : (
            <>
              <div className="w-8 h-8 rounded-lg bg-[var(--cx-accent-soft)] border border-[var(--cx-accent)]/30 p-1 flex items-center justify-center shrink-0">
                <img src="/corex.svg" alt="CoreX" className="w-full h-full object-contain" />
              </div>
              <div className="min-w-0 flex-1 leading-tight">
                <strong className="block text-[13px] font-bold tracking-[0.16em] text-[var(--cx-text)]">COREX</strong>
                <span className="block text-[9.5px] tracking-[0.12em] text-[var(--cx-text-muted)]">TRADING CONSOLE</span>
              </div>
              <button
                className="cx-icon-btn"
                type="button"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                onClick={() => setCollapsed(true)}
              >
                <PanelLeftClose size={16} />
              </button>
            </>
          )}
        </div>

        <div className="px-3.5 pt-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--cx-text-muted)]">
          {!collapsed && "Workspace"}
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 grid gap-1 content-start" aria-label="Primary navigation">
          {destinations.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 h-9 px-3 rounded-lg text-[12.5px] font-medium no-underline transition-colors ${
                  collapsed ? "justify-center px-0" : ""
                } ${
                  isActive
                    ? "bg-[var(--cx-bg-active)] text-[var(--cx-accent)] font-semibold border border-[var(--cx-accent)]/25"
                    : "text-[var(--cx-text-secondary)] hover:bg-[var(--cx-bg-hover)] hover:text-[var(--cx-text)] border border-transparent"
                }`
              }
            >
              <Icon size={16} strokeWidth={1.85} className="shrink-0" />
              {!collapsed && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[var(--cx-border)] shrink-0">
          {!collapsed && (
            <div className="flex items-center gap-2.5 p-2.5 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-[11px] text-[var(--cx-text-muted)]">
              <ShieldCheck size={15} className="text-[var(--cx-accent)] shrink-0" />
              <span className="leading-snug">Server-authoritative operations</span>
            </div>
          )}
        </div>
      </aside>

      <div className="cx-main">
        <header className="cx-topbar">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--cx-text-muted)] min-w-0">
            <span className="hidden sm:inline">Console</span>
            <span className="hidden sm:inline opacity-40">/</span>
            <strong className="text-[13.5px] font-semibold text-[var(--cx-text)] truncate">
              {current?.label ?? "CoreX"}
            </strong>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`cx-icon-btn ${engineOnline ? "text-[var(--cx-good)]" : "text-[var(--cx-bad)]"}`}
              title={engineHealth.isLoading ? "Checking CoreX engine health" : engineOnline ? "CoreX engine operational" : "CoreX engine offline or degraded"}
              aria-label={engineHealth.isLoading ? "Checking CoreX engine health" : engineOnline ? "CoreX engine operational" : "CoreX engine offline or degraded"}
            >
              {engineOnline ? <Server size={16} /> : <ServerOff size={16} />}
            </span>

            <NetworkSignal />

            <div className="relative">
              <button
                type="button"
                className="cx-icon-btn relative"
                aria-label="Open activity"
                aria-expanded={activityOpen}
                title="Recent server activity"
                onClick={() => setActivityOpen((open) => !open)}
              >
                <Bell size={16} />
                {activity.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[var(--cx-warn)] text-[var(--cx-accent-contrast)] text-[9px] font-bold flex items-center justify-center">
                    {Math.min(activity.length, 99)}
                  </span>
                )}
              </button>

              {activityOpen && (
                <section
                  className="absolute right-0 top-10 w-[min(360px,calc(100vw-24px))] max-h-[min(460px,70vh)] flex flex-col rounded-xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)] shadow-[var(--cx-shadow-popover)] overflow-hidden z-50"
                  role="dialog"
                  aria-label="Recent server activity"
                >
                  <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)]">
                    <strong className="text-[12.5px] font-semibold text-[var(--cx-text)]">Recent activity</strong>
                    <button type="button" className="cx-btn-ghost py-0.5 px-2 text-[11px]" onClick={clearActivity}>
                      Clear
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto p-2">
                    {activity.length ? (
                      <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)]/70">
                        {activity.slice(0, 30).map((event, index) => (
                          <li key={event.meta?.eventId || `${event.type}-${index}`} className="px-2 py-2.5">
                            <div className="flex items-center justify-between gap-2 text-[11.5px]">
                              <strong className="text-[var(--cx-text)] font-medium">{activityTitle(event.type)}</strong>
                              <time className="text-[10.5px] font-mono text-[var(--cx-text-muted)] shrink-0">
                                {activityTime(event)}
                              </time>
                            </div>
                            <p className="m-0 mt-1 text-[11.5px] text-[var(--cx-text-muted)] break-words">
                              {activityDetail(event)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[12px] text-[var(--cx-text-muted)] text-center py-6 m-0">
                        No recent server events.
                      </p>
                    )}
                  </div>
                </section>
              )}
            </div>

            <div className="flex items-center gap-2.5 pl-2.5 border-l border-[var(--cx-border)]">
              <div className="w-7 h-7 rounded-full bg-[var(--cx-accent-soft)] text-[var(--cx-accent)] flex items-center justify-center font-bold text-[11px] shrink-0">
                {user?.name?.slice(0, 1).toUpperCase() ?? "U"}
              </div>
              <div className="hidden sm:grid leading-tight">
                <strong className="text-[11.5px] font-semibold text-[var(--cx-text)]">{user?.name}</strong>
                <span className="text-[10px] text-[var(--cx-text-muted)] capitalize">{user?.role}</span>
              </div>
            </div>

            <button
              type="button"
              className="cx-icon-btn"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => signOut.mutate()}
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>

        <main className="cx-content">
          <Routes>
            <Route path="/backtests" element={<Navigate to="/analysis" replace />} />
            <Route path="*" element={<PersistentPages path={location.pathname} />} />
          </Routes>
        </main>

        <footer className="cx-statusbar">
          <span className="flex items-center gap-2">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                realtimeStatus === "connected"
                  ? engineOnline
                    ? "bg-[var(--cx-good)]"
                    : "bg-[var(--cx-warn)]"
                  : realtimeStatus === "connecting" || realtimeStatus === "reconnecting"
                    ? "bg-[var(--cx-warn)]"
                    : "bg-[var(--cx-bad)]"
              }`}
            />
            {realtimeStatus === "connected"
              ? engineOnline
                ? "Live WebSocket connected · Engine operational"
                : "WebSocket connected · Engine status degraded"
              : realtimeStatus === "connecting"
                ? "Connecting live WebSocket stream…"
                : realtimeStatus === "reconnecting"
                  ? "Reconnecting live WebSocket stream…"
                  : "Live WebSocket disconnected · Snapshot fallback only"}
          </span>
          <span className="hidden sm:inline font-mono text-[10.5px]">
            CoreX Console
          </span>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  const authenticated = useSession((state) => state.authenticated);
  const userId = useSession((state) => state.user?.id ?? null);
  const establish = useSession((state) => state.establish);
  const clear = useSession((state) => state.clear);
  const queryClient = useQueryClient();

  const [booting, setBooting] = useState(true);
  const [startupNotice, setStartupNotice] = useState<string | null>(null);

  const setRealtimeStatus = useRealtimeState((state) => state.setStatus);
  const recordMessageArrival = useRealtimeState((state) => state.recordMessageArrival);
  const recordLatency = useRealtimeState((state) => state.recordLatency);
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
      if (status === "connected") void queryClient.invalidateQueries();
    });

    const unsubscribeMessages = realtime.onMessage((message) => {
      const { type, payload } = message;
      const normalized = type.toUpperCase();
      recordMessageArrival();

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
        if (parsed.success) {
          queryClient.setQueryData(["overview", "heartbeat", userId], parsed.data);
          if (typeof parsed.data.connectivity.latency === "number") {
            recordLatency(parsed.data.connectivity.latency);
          }
        } else {
          invalidate(["overview", "heartbeat"]);
        }
      } else if (normalized === "FEED_METRICS") {
        const parsed = FeedMetricsSchema.safeParse(payload);
        if (parsed.success) {
          queryClient.setQueryData(["overview", "feed", userId], parsed.data);
          if (typeof parsed.data.broker.lastLatency === "number") {
            recordLatency(parsed.data.broker.lastLatency);
          }
        } else {
          invalidate(["overview", "feed"]);
        }
      } else if (normalized === "MARKET_LOST") {
        invalidate(["overview", "heartbeat"]);
        invalidate(["overview", "feed"]);
      } else if ([
        "STRATEGY_LOADED",
        "STRATEGY_UNLOADED",
        "STRATEGY_START",
        "STRATEGY_STOP",
        "STRATEGY_STATE",
        "STRATEGY_PARAMS_UPDATED",
        "RUNTIME_STOPPED",
        "RUNTIME_FAILED",
        "RUNTIME_MEMORY_WARNING",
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
        "BACKTEST_UPLOAD_CREATED",
        "BACKTEST_UPLOAD_DELETED",
        "BACKTEST_UPLOAD_ARCHIVED",
      ].includes(normalized)) {
        invalidate(["backtests", "uploads"]);
      } else if ([
        "ORDER_CREATED",
        "ORDER_FILLED",
        "ORDER_CANCELLED",
        "ORDER_UPDATED",
        "POSITION_UPDATED",
        "PORTFOLIO_UPDATED",
      ].includes(normalized)) {
        invalidate(["accounts"]);
        invalidate(["orders"]);
        invalidate(["positions"]);
        invalidate(["portfolio"]);
        invalidate(["runtimes", "telemetry"]);
      } else if (normalized === "DATA_TICK") {
        const symbol = String(record.symbol || "").toUpperCase();
        if (symbol) queryClient.setQueryData(["market", "ticks", symbol], record);
      } else if (normalized === "DATA_CANDLE") {
        const symbol = String(record.symbol || "").toUpperCase();
        if (symbol) queryClient.setQueryData(["market", "candles", symbol], record);
      }
    });

    void realtime.connect();

    return () => {
      unsubscribeMessages();
      unsubscribeStatus();
      realtime.disconnect();
      setRealtimeStatus("offline");
    };
  }, [
    authenticated,
    userId,
    clearUserRealtimeState,
    pushActivity,
    pushRuntimeTelemetry,
    pushMarketCandle,
    recordLatency,
    recordMessageArrival,
    queryClient,
    setRealtimeStatus,
  ]);

  useEffect(() => {
    useAccountSelection.getState().selectAccount(null);
    useStrategyWorkspace.getState().clearWorkspace();
    clearManifestCache();
    clearUserRealtimeState();
    setRealtimeStatus("offline");
  }, [userId, clearUserRealtimeState, setRealtimeStatus]);

  useEffect(() => {
    let cancelled = false;
    let splashTimer: ReturnType<typeof setTimeout> | null = null;

    const prefersReducedMotion =
      typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const minSplashMs = prefersReducedMotion ? 0 : 700;

    const minDelay = minSplashMs > 0
      ? new Promise<void>((resolve) => {
          splashTimer = setTimeout(resolve, minSplashMs);
        })
      : Promise.resolve();

    void Promise.all([minDelay, restorePersistedSession()]).then(([, restored]) => {
      if (cancelled) return;
      if (restored.restored) {
        establish(restored.token, restored.user);
        setStartupNotice(null);
      } else if (restored.reason === "unavailable" && readRememberMePreference()) {
        setStartupNotice("Saved session could not be verified while the CoreX backend is unreachable.");
      }
      setBooting(false);
    });

    return () => {
      cancelled = true;
      if (splashTimer) clearTimeout(splashTimer);
    };
  }, [establish]);

  useEffect(() => {
    const handleUnauthorized = () => {
      void clearRememberedSession();
      queryClient.clear();
      clearManifestCache();
      useAccountSelection.getState().selectAccount(null);
      useStrategyWorkspace.getState().clearWorkspace();
      clearUserRealtimeState();
      clear();
    };
    window.addEventListener("corex:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("corex:unauthorized", handleUnauthorized);
  }, [clear, clearUserRealtimeState, queryClient]);

  if (booting) {
    return <StartupScreen />;
  }

  return authenticated ? (
    <ConsoleShell key={userId || "authenticated"} />
  ) : (
    <SignInPage startupNotice={startupNotice} />
  );
}
