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
