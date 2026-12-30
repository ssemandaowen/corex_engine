import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, Code2, Palette, Save, Settings2, ShieldCheck } from "lucide-react";
import { settingsApi } from "../../../core/api/settings";
import type { EngineSettings } from "../../../core/contracts/settings";
import { toApiError } from "../../../core/api/http";
import { useSession } from "../../../core/auth/session";
import { APP_THEMES, useThemeStore } from "../../../core/theme/theme";
import { DEFAULT_EDITOR_PREFERENCES, useStrategyWorkspace, type EditorPreferences } from "../../strategies/state/workspace";
import { readWorkspaceSnapshot, writeWorkspaceSnapshot } from "../../strategies/state/workspacePersistence";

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
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const editorPreferences = useStrategyWorkspace((state) => state.editorPreferences);
  const setEditorPreferences = useStrategyWorkspace((state) => state.setEditorPreferences);

  const updateEditorPref = (patch: Partial<EditorPreferences>) => {
    setEditorPreferences(patch);
    if (!userId) return;
    const existing = readWorkspaceSnapshot(userId);
    const nextPrefs: EditorPreferences = { ...editorPreferences, ...patch };
    writeWorkspaceSnapshot(userId, existing
      ? { ...existing, editorPreferences: nextPrefs }
      : {
          version: 1,
          openStrategyIds: [],
          activeStrategyId: null,
          inspectorTab: "parameters",
          dockTab: "diagnostics",
          dockOpen: true,
          explorerOpen: true,
          inspectorOpen: true,
          editorStates: {},
          editorPreferences: nextPrefs || DEFAULT_EDITOR_PREFERENCES,
        });
  };

  const settings = useQuery({ queryKey: ["engine-settings", userId], queryFn: settingsApi.getEngine });
  const [draft, setDraft] = useState<EngineSettings>(DEFAULT_SETTINGS);
  const [notificationsText, setNotificationsText] = useState("{}");
  const [formError, setFormError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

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
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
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
    <div className="cx-page-scroll">
      <div className="max-w-[1100px] mx-auto px-6 py-6 grid gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--cx-border)]">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-[var(--cx-text)] m-0">Settings</h1>
            <p className="text-[12.5px] text-[var(--cx-text-muted)] mt-1 mb-0">
              Manage application theme, global engine defaults, and console notifications.
            </p>
          </div>
          <span className="cx-status-badge"><ShieldCheck size={13} /> Server-persisted defaults</span>
        </header>

        {/* Application Theme Switcher (Token-driven across the entire app) */}
        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-4">
          <div className="flex items-center gap-3 pb-3 border-b border-[var(--cx-border)]">
            <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)]">
              <Palette size={16} />
            </span>
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Console Theme</h2>
              <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Updates all surfaces, Monaco code editor, charts, and syntax highlighting.</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {APP_THEMES.map((item) => {
              const active = theme === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTheme(item.id)}
                  className={`p-3.5 rounded-lg border text-left transition-colors ${
                    active
                      ? "border-[var(--cx-accent)] bg-[var(--cx-accent-soft)]"
                      : "border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] hover:border-[var(--cx-border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[13px] font-semibold text-[var(--cx-text)]">{item.label}</strong>
                    {active && <span className="cx-status-badge" data-tone="good">ACTIVE</span>}
                  </div>
                  <p className="text-[11.5px] text-[var(--cx-text-muted)] m-0 mt-1">{item.description}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Per-user Code Editor Preferences (FV-008) */}
        <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-4">
          <div className="flex items-center gap-3 pb-3 border-b border-[var(--cx-border)]">
            <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)]">
              <Code2 size={16} />
            </span>
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Code Editor Preferences</h2>
              <p className="text-[12px] text-[var(--cx-text-muted)] m-0">
                Per-user Monaco editor layout saved locally without changing strategy code or server execution defaults.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Editor font size</span>
              <select
                className="cx-select"
                value={editorPreferences.fontSize}
                onChange={(event) => updateEditorPref({ fontSize: Number(event.target.value) })}
              >
                {[11, 12, 13, 14, 15, 16, 18].map((size) => (
                  <option key={size} value={size}>{size}px</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
              <span>Word wrap</span>
              <select
                className="cx-select"
                value={editorPreferences.wordWrap}
                onChange={(event) => updateEditorPref({ wordWrap: event.target.value as "off" | "on" })}
              >
                <option value="off">Off</option>
                <option value="on">On</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] text-[12px] font-medium text-[var(--cx-text-secondary)] cursor-pointer self-end">
              <span>Show minimap</span>
              <input
                type="checkbox"
                checked={editorPreferences.minimap}
                onChange={(event) => updateEditorPref({ minimap: event.target.checked })}
              />
            </label>
          </div>
        </section>

        {settings.isError && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <AlertTriangle size={17} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Could not load settings</strong>
              <p className="text-[12px] m-0 mt-0.5">{toApiError(settings.error).message}</p>
            </div>
          </div>
        )}

        {save.isError && (
          <div className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--cx-bad)]/40 bg-[var(--cx-bad-soft)] text-[var(--cx-bad)]" role="alert">
            <AlertTriangle size={17} className="shrink-0 mt-0.5" />
            <div>
              <strong className="block text-[12.5px]">Settings were not saved</strong>
              <p className="text-[12px] m-0 mt-0.5">{toApiError(save.error).message}</p>
            </div>
          </div>
        )}

        {settings.isLoading && (
          <div className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-6 grid gap-3">
            <div className="h-4 w-36 rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
            <div className="h-4 w-80 max-w-full rounded bg-[var(--cx-bg-elevated)] cx-shimmer-bar" />
          </div>
        )}

        {settings.isSuccess && (
          <form className="grid gap-4" onSubmit={submit}>
            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-4">
              <div className="flex items-center gap-3 pb-3 border-b border-[var(--cx-border)]">
                <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)]">
                  <Settings2 size={16} />
                </span>
                <div>
                  <h2 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Execution Defaults</h2>
                  <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Starting values for new strategy and simulation runs.</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Default operating mode</span>
                  <select className="cx-select" value={draft.defaultMode} onChange={(event) => update("defaultMode", event.target.value)}>
                    <option value="PAPER">PAPER</option>
                    <option value="BACKTEST">BACKTEST</option>
                    <option value="LIVE" disabled>LIVE · unavailable</option>
                  </select>
                </label>
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Default timeframe</span>
                  <input className="cx-input" value={draft.defaultTimeframe} onChange={(event) => update("defaultTimeframe", event.target.value.trim())} placeholder="1m" required />
                </label>
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Max concurrent strategies</span>
                  <input className="cx-input" type="number" min={1} max={100} step={1} value={draft.maxConcurrentStrategies} onChange={(event) => update("maxConcurrentStrategies", Number(event.target.value))} required />
                </label>
              </div>
            </section>

            <section className="rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-surface)] p-5 grid gap-4">
              <div className="flex items-center gap-3 pb-3 border-b border-[var(--cx-border)]">
                <span className="w-8 h-8 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] flex items-center justify-center text-[var(--cx-accent)]">
                  <Bell size={16} />
                </span>
                <div>
                  <h2 className="text-[14px] font-semibold text-[var(--cx-text)] m-0">Notification Preferences</h2>
                  <p className="text-[12px] text-[var(--cx-text-muted)] m-0">JSON payload persisted by the engine.</p>
                </div>
              </div>
              <textarea
                className="cx-textarea font-mono text-[12px]"
                rows={6}
                spellCheck={false}
                value={notificationsText}
                onChange={(event) => setNotificationsText(event.target.value)}
              />
            </section>

            {formError && <p className="text-[12px] text-[var(--cx-bad)] m-0" role="alert">{formError}</p>}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11.5px] text-[var(--cx-text-muted)]">
                {savedNotice ? "Engine settings saved." : "Account balances and risk limits belong to Accounts."}
              </span>
              <button className="cx-btn-primary" type="submit" disabled={save.isPending}>
                <Save size={14} /> {save.isPending ? "Saving…" : "Save settings"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
