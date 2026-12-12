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
