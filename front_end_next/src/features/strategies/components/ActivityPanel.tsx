import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { useRealtimeState } from "../../../core/realtime/state";
import type { OpenStrategyDoc } from "../state/workspace";
import {
  eventDetail,
  eventMatchesStrategy,
  eventTime,
  eventTitle,
  matchesActivityCategory,
  type ActivityCategory,
} from "../lib/activity";

type Scope = "strategy" | "all";

interface ActivityPanelProps {
  doc: OpenStrategyDoc;
  runtimeIds: string[];
}

export function ActivityPanel({ doc, runtimeIds }: ActivityPanelProps) {
  const activity = useRealtimeState((state) => state.activity);
  const status = useRealtimeState((state) => state.status);
  const [scope, setScope] = useState<Scope>("strategy");
  const [category, setCategory] = useState<ActivityCategory>("all");

  const visible = useMemo(() => {
    return activity
      .filter((event) => {
        if (scope === "strategy" && !eventMatchesStrategy(event, doc.id, runtimeIds)) return false;
        return matchesActivityCategory(event, category);
      })
      .slice(0, 60);
  }, [activity, scope, category, doc.id, runtimeIds]);

  return (
    <div className="h-full min-h-0 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] shrink-0">
        <div className="flex items-center gap-2">
          <History size={14} className="text-[var(--cx-accent)]" />
          <strong className="text-[12px] font-semibold text-[var(--cx-text)]">Activity</strong>
          <span className="cx-status-badge">{visible.length} event{visible.length === 1 ? "" : "s"}</span>
          <span
            className="cx-status-badge"
            data-tone={status === "connected" ? "good" : status === "reconnecting" || status === "connecting" ? "warn" : "bad"}
          >
            {status === "connected" ? "Live" : status === "reconnecting" ? "Reconnecting" : "Offline"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Activity category"
            className="bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] rounded px-2 py-1 text-[11px] text-[var(--cx-text-secondary)] outline-none"
            value={category}
            onChange={(event) => setCategory(event.target.value as ActivityCategory)}
          >
            <option value="all">All categories</option>
            <option value="lifecycle">Lifecycle &amp; state</option>
            <option value="orders">Orders &amp; signals</option>
            <option value="errors">Warnings &amp; errors</option>
          </select>
          <select
            aria-label="Activity scope"
            className="bg-[var(--cx-bg-sunken)] border border-[var(--cx-border)] rounded px-2 py-1 text-[11px] text-[var(--cx-text-secondary)] outline-none"
            value={scope}
            onChange={(event) => setScope(event.target.value as Scope)}
          >
            <option value="strategy">This strategy</option>
            <option value="all">All console activity</option>
          </select>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {visible.length ? (
          <ul className="m-0 p-0 list-none divide-y divide-[var(--cx-border)]">
            {visible.map((event, index) => (
              <li key={event.meta?.eventId || `${event.type}-${index}`} className="py-2 first:pt-0 last:pb-0 flex items-start gap-3">
                <time className="font-mono text-[10.5px] text-[var(--cx-text-muted)] shrink-0 mt-0.5">{eventTime(event)}</time>
                <span className="cx-status-badge shrink-0">{eventTitle(event.type)}</span>
                <p className="m-0 text-[12px] text-[var(--cx-text-secondary)] min-w-0 flex-1 break-words">{eventDetail(event)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="h-full min-h-[100px] flex flex-col items-center justify-center gap-2 text-center text-[var(--cx-text-muted)]">
            <History size={18} />
            <p className="text-[12px] m-0">
              {status !== "connected"
                ? "Realtime stream is not connected. Events will resume automatically once connected."
                : scope === "strategy"
                  ? `Listening for ${doc.name} lifecycle and execution events…`
                  : "Listening for console events…"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
